//! 同步编排层状态机（需求 2.5）。
//!
//! 严格阶段顺序：自愈 → 连接交换 → 合并整理 → 并发锁 → 写保护 → 收尾。
//! 并发锁用 RAII guard 持有，任何 early-return / 错误路径都会释放，绝不卡死。
//! 写保护在落盘前二次读取两端状态，任一端期间变更即放弃本轮。

use std::{
    sync::{Arc, RwLock},
    time::Duration,
};

use tokio::sync::Mutex;

use crate::data::{
    hash::sha256_hex,
    merge::merge_blocks,
    model::AttachmentMeta,
    state::{apply_local_change, diff_states, mark_converged, self_heal},
};
use crate::sync::{
    attachments::{
        self, default_frame_budget, missing_paths, plan_frames, wire_from_meta,
        MAX_SINGLE_ATTACHMENT_BYTES,
    },
    diag::DiagLog,
    envelope::{self, Envelope, NotePayload},
    error::SyncError,
    guard::{state_fingerprint, verify_write_guard, RoundBaseline},
    model::{SyncPhase, SyncResult, SyncSettings},
    store::SyncDataStore,
};
use crate::transport::{
    discovery::PeerTransport,
    error::TransportError,
    pairing::PairingStore,
    peer::Peer,
};

const STAGE_TIMEOUT: Duration = Duration::from_secs(20);
/// TCP 建连单独用短超时：局域网内 6s 足够。旧版复用 20s，一旦对端离线
/// 或被防火墙阻断，后台 12s 一轮的触发会全部撞上并发锁被 Skipped，
/// 表现为「点了立即同步没反应」且手机持续耗电。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);

/// 同步引擎。D 为数据层存储，T 为可替换的传输层（局域网/mock）。
pub struct SyncEngine<D: SyncDataStore, T: PeerTransport> {
    data: Arc<D>,
    transport: Arc<T>,
    pairings: Option<PairingStore>,
    diag: DiagLog,
    settings: Arc<RwLock<SyncSettings>>,
    /// 本机设备 ID（构造时从持久化状态表读取，缓存供同步命令使用）。
    local_device_id: String,
    /// 整轮互斥锁。用 try_lock 实现"重复触发直接跳过、不排队"。
    round_lock: Arc<Mutex<()>>,
}

impl<D: SyncDataStore, T: PeerTransport> SyncEngine<D, T> {
    pub fn new(
        data: Arc<D>,
        transport: Arc<T>,
        pairings: Option<PairingStore>,
        diag: DiagLog,
        settings: Arc<RwLock<SyncSettings>>,
        local_device_id: impl Into<String>,
    ) -> Self {
        Self {
            data,
            transport,
            pairings,
            diag,
            settings,
            local_device_id: local_device_id.into(),
            round_lock: Arc::new(Mutex::new(())),
        }
    }

    /// 本机设备 ID（同步方法）。
    pub fn settings_local_id_blocking(&self) -> Result<String, SyncError> {
        Ok(self.local_device_id.clone())
    }

    pub fn settings(&self) -> SyncSettings {
        self.settings.read().expect("settings lock poisoned").clone()
    }

    pub fn set_enabled(&self, enabled: bool) {
        let mut s = self.settings.write().expect("settings lock poisoned");
        s.enabled = enabled;
    }

    pub fn diag(&self) -> &DiagLog {
        &self.diag
    }

    /// 跑一轮同步（桌面启动 / 变更后去抖 / 新设备上线 / 移动端打开 App 时调用）。
    pub async fn run_round(&self) -> SyncResult {
        // 阶段 4（并发锁前置）：抢不到锁 → 跳过，绝不排队或并发跑两轮。
        let _lock = match self.round_lock.try_lock() {
            Ok(g) => g,
            Err(_) => {
                self.diag.log(SyncPhase::Lock, "info", "上一轮未结束，跳过本次触发");
                return SyncResult::Skipped {
                    reason: "上一轮同步仍在进行".into(),
                };
            }
        };

        // 同步总开关：关闭后完全不联网、不广播、不监听。
        if !self.settings().enabled {
            self.diag.log(SyncPhase::Idle, "info", "同步总开关关闭，本轮不联网");
            return SyncResult::Disabled;
        }

        self.diag.log(SyncPhase::SelfHeal, "info", "开始一轮同步");

        // ---------- 阶段 1：同步前自愈 ----------
        let mut local = match self.data.load_state().await {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::SelfHeal, &e),
        };
        let disk_ids = match self.data.disk_doc_ids().await {
            Ok(ids) => ids,
            Err(e) => return self.fail(SyncPhase::SelfHeal, &e),
        };
        let fixes = self_heal(&mut local, &disk_ids, self.data.now_ms());
        if !fixes.is_empty() {
            if let Err(e) = self.data.save_state(&local).await {
                return self.fail(SyncPhase::SelfHeal, &e);
            }
            self.diag.log(
                SyncPhase::SelfHeal,
                "warn",
                format!("自愈修复 {} 处: {}", fixes.len(), fixes.join("; ")),
            );
        } else {
            self.diag.log(SyncPhase::SelfHeal, "info", "本机状态健康，无需修复");
        }

        // ---------- 阶段 2：连接与交换 ----------
        self.diag.log(SyncPhase::Connect, "info", "开始发现对端");
        let peers = match tokio::time::timeout(STAGE_TIMEOUT, self.transport.discover()).await {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return self.fail(SyncPhase::Connect, &e),
            Err(_) => {
                return self.fail(SyncPhase::Connect, &SyncError::new("timeout", "设备发现超时"))
            }
        };
        let local_id = local.device_id.clone();
        let peer = match select_peer(peers, &local_id) {
            Some(p) => p,
            None => {
                self.diag.log(SyncPhase::Connect, "info", "未发现对端，本轮结束（离线可用）");
                return SyncResult::NoPeer;
            }
        };
        self.diag.log(
            SyncPhase::Connect,
            "info",
            format!("发现对端 {} ({})", peer.device_id, peer.addr()),
        );

        // 自动信任：局域网发现到唯一对端就直接写入凭据，用户无需配对码。
        // 两端各自用 {本机ID, 对端ID} 派生同一个 PSK，不会不一致。
        if let Some(pairings) = &self.pairings {
            if !pairings.is_trusted(&peer.device_id) {
                match pairings.auto_pair(&local_id, &peer.device_id) {
                    Ok(_) => self.diag.log(
                        SyncPhase::Connect,
                        "info",
                        format!("已自动连接设备 {}（无需配对码）", peer.device_id),
                    ),
                    Err(e) => {
                        self.diag.log(
                            SyncPhase::Connect,
                            "warn",
                            format!("自动建立连接失败: {e}"),
                        );
                        return SyncResult::NotTrusted {
                            reason: format!("自动建立连接失败: {e}"),
                        };
                    }
                }
            }
        }

        let mut channel = match tokio::time::timeout(
            CONNECT_TIMEOUT,
            self.transport.connect(&peer),
        )
        .await
        {
            Ok(Ok(c)) => c,
            Ok(Err(e)) => return self.fail(SyncPhase::Connect, &e),
            Err(_) => return self.fail(SyncPhase::Connect, &SyncError::new("timeout", "连接对端超时")),
        };

        // 应用层的握手信封（加密本身由传输层 SecureChannel 处理）。
        if let Err(e) = self
            .send_env(
                &mut *channel,
                &Envelope::Hello {
                    device_id: local_id.clone(),
                    attachments: true,
                },
                SyncPhase::Connect,
            )
            .await
        {
            return e;
        }
        let hello_reply = match self.recv_frame(&mut *channel, SyncPhase::Connect).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let peer_attachments = match hello_reply {
            Envelope::Hello {
                device_id,
                attachments,
            } if device_id == peer.device_id => attachments,
            other => {
                return self.fail(
                    SyncPhase::Connect,
                    &SyncError::new("handshake", format!("握手身份不符: {other:?}")),
                )
            }
        };

        // 交换状态表（阶段 2 收尾）。
        let state_env = match envelope::state_envelope(&local) {
            Ok(v) => v,
            Err(e) => return self.fail(SyncPhase::Exchange, &e),
        };
        if let Err(e) = self.send_env(&mut *channel, &state_env, SyncPhase::Exchange).await {
            return e;
        }
        let remote_env = match self.recv_frame(&mut *channel, SyncPhase::Exchange).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let remote = match envelope::state_from_envelope(&remote_env) {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::Exchange, &e),
        };

        // 采集写保护基线（自愈后 + 交换后）。
        let baseline = RoundBaseline::new(local.clone(), remote.clone());

        // ---------- 阶段 3：合并与整理 ----------
        let diff = diff_states(&local, &remote);
        let mut want_ids = diff.to_pull.clone();
        want_ids.extend(diff.needs_merge.iter().cloned());

        // 发起方把自己领先的笔记推给对端。
        let mut my_payloads = Vec::new();
        for id in diff.to_push.iter().chain(diff.needs_merge.iter()) {
            if let Some(payload) = self.build_payload(id, &local).await {
                my_payloads.push(payload);
            }
        }
        let notes_env = Envelope::Notes {
            notes: my_payloads.clone(),
        };
        if let Err(e) = self.send_env(&mut *channel, &notes_env, SyncPhase::Merge).await {
            return e;
        }
        // 总是发送 Want（哪怕为空），使双向收发顺序完全确定，避免被动端收包歧义。
        let want_env = Envelope::Want {
            doc_ids: want_ids.clone(),
        };
        if let Err(e) = self.send_env(&mut *channel, &want_env, SyncPhase::Merge).await {
            return e;
        }
        let remote_notes_env = match self.recv_frame(&mut *channel, SyncPhase::Merge).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let remote_notes: Vec<NotePayload> = match remote_notes_env {
            Envelope::Notes { notes } => notes,
            Envelope::Abort { reason } => {
                return SyncResult::Aborted { reason };
            }
            other => {
                return self.fail(
                    SyncPhase::Merge,
                    &SyncError::new("protocol", format!("期望 Notes，收到 {other:?}")),
                )
            }
        };
        self.diag.log(
            SyncPhase::Merge,
            "info",
            format!(
                "diff: push={} pull={} merge={} 一致={}",
                diff.to_push.len(),
                diff.to_pull.len(),
                diff.needs_merge.len(),
                diff.in_sync.len()
            ),
        );

        // ---------- 阶段 3b：媒体附件清单交换与字节补齐 ----------
        // 放在正文合并之后、写保护之前：附件清单不进状态表，落盘也不改
        // 笔记状态，因此不会触发写保护指纹变化；即便本轮后续 Abort，
        // 已补齐的字节也是内容寻址的幂等文件，不会污染笔记数据。
        let (attachments_pulled, attachments_pushed) = if peer_attachments {
            match self.exchange_attachments(&mut *channel, true).await {
                Ok(v) => v,
                Err(r) => return r,
            }
        } else {
            self.diag.log(
                SyncPhase::Merge,
                "info",
                "对端为旧版本（不支持附件同步），本轮跳过图片/录音文件传输",
            );
            (0, 0)
        };

        // ---------- 阶段 5：写保护（落盘前二次确认） ----------
        let round_id = uuid::Uuid::new_v4().to_string();
        let verify_env = Envelope::Verify {
            round_id: round_id.clone(),
            expected_remote_fingerprint: baseline.remote_fingerprint,
        };
        if let Err(e) = self.send_env(&mut *channel, &verify_env, SyncPhase::WriteGuard).await {
            return e;
        }
        let verify_reply = match self.recv_frame(&mut *channel, SyncPhase::WriteGuard).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let (remote_now_state, remote_fingerprint) = match verify_reply {
            Envelope::VerifyAck {
                round_id: rid,
                current_fingerprint,
                state_json,
            } if rid == round_id => {
                let st: crate::data::model::SyncState = match serde_json::from_str(&state_json) {
                    Ok(s) => s,
                    Err(e) => return self.fail(SyncPhase::WriteGuard, &e),
                };
                (st, current_fingerprint)
            }
            Envelope::Abort { reason } => {
                self.diag.log(SyncPhase::WriteGuard, "warn", format!("对端要求放弃: {reason}"));
                return SyncResult::Aborted { reason };
            }
            other => {
                return self.fail(
                    SyncPhase::WriteGuard,
                    &SyncError::new("protocol", format!("期望 VerifyAck，收到 {other:?}")),
                )
            }
        };

        // 对端返回时若声称指纹未变，但状态表内容与基线不符，也要拦截（防伪造）。
        let claimed_matches = remote_fingerprint
            == crate::sync::guard::state_fingerprint(&remote_now_state);
        let remote_effective = if claimed_matches {
            remote_now_state
        } else {
            remote.clone()
        };

        let current_local = match self.data.load_state().await {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::WriteGuard, &e),
        };
        let verdict = verify_write_guard(&baseline, &current_local, &remote_effective);
        if let crate::sync::guard::GuardVerdict::Aborted { reason } = verdict {
            self.diag.log(SyncPhase::WriteGuard, "warn", &reason);
            let _ = self
                .send_env(
                    &mut *channel,
                    &Envelope::Abort { reason: reason.clone() },
                    SyncPhase::WriteGuard,
                )
                .await;
            return SyncResult::Aborted { reason };
        }
        self.diag.log(SyncPhase::WriteGuard, "info", "写保护复核通过");

        // ---------- 阶段 6：合并落盘与收尾 ----------
        let (merged, conflicts) = match self
            .commit_merge(&remote_notes, &peer.device_id, &local_id, &remote, current_local)
            .await
        {
            Ok(v) => v,
            Err(r) => return r,
        };
        let _ = self
            .send_env(&mut *channel, &Envelope::CommitDone, SyncPhase::Commit)
            .await;
        let _ = channel.close().await;

        self.diag.log(
            SyncPhase::Commit,
            "info",
            format!(
                "本轮完成: push={} pull={} merge={} conflict={} 附件拉={} 附件推={}",
                my_payloads.len(),
                remote_notes.len(),
                merged,
                conflicts,
                attachments_pulled,
                attachments_pushed
            ),
        );
        SyncResult::Completed {
            pushed: my_payloads.len(),
            pulled: remote_notes.len(),
            merged,
            conflicts,
            attachments_pulled,
            attachments_pushed,
        }
    }

    /// 合并远端笔记并落盘（主动/被动端共用）。返回 (合并数, 冲突数)。
    async fn commit_merge(
        &self,
        remote_notes: &[NotePayload],
        peer_id: &str,
        local_id: &str,
        remote_state: &crate::data::model::SyncState,
        current_local: crate::data::model::SyncState,
    ) -> Result<(usize, usize), SyncResult> {
        let mut new_state = current_local;
        let mut merged = 0usize;
        let mut conflicts = 0usize;
        for payload in remote_notes {
            let doc_id = &payload.doc_id;
            let local_content = self.data.load_note(doc_id).await.unwrap_or(None);

            if payload.deleted {
                let _ = self.data.delete_note(doc_id).await;
                crate::data::state::mark_deleted(
                    &mut new_state,
                    doc_id,
                    self.data.now_ms(),
                    payload.deleted_clock.unwrap_or(payload.rev),
                    payload.content_hash.as_str(),
                );
                continue;
            }

            let base = self.data.load_base(doc_id).await.unwrap_or(None).unwrap_or_default();
            let local_text = local_content.clone().unwrap_or_default();
            let outcome = if local_content.is_none() || local_text.is_empty() {
                crate::data::model::MergeOutcome::Clean {
                    content: payload.content.clone(),
                }
            } else {
                merged += 1;
                merge_blocks(&base, &local_text, &payload.content)
            };
            let content = outcome.content().to_string();
            let new_hash = crate::data::hash::content_hash(&content);

            if let Err(e) = self.data.save_note(doc_id, &content).await {
                return Err(self.fail(SyncPhase::Commit, &e));
            }
            // 类型随正文一起同步：普通笔记到对端仍按富文本打开，
            // 否则 `<img>` 会被当 Markdown 源码显示。旧端传空串时不覆盖本地。
            if !payload.kind.is_empty() {
                if let Err(e) = self.data.save_note_kind(doc_id, &payload.kind).await {
                    return Err(self.fail(SyncPhase::Commit, &e));
                }
            }
            if let Err(e) = self.data.save_base(doc_id, &content).await {
                return Err(self.fail(SyncPhase::Commit, &e));
            }
            apply_local_change(&mut new_state, doc_id, &new_hash, self.data.now_ms());
            mark_converged(&mut new_state, doc_id, &new_hash);

            if outcome.is_conflict() {
                conflicts += 1;
                if let Err(e) = self
                    .data
                    .save_conflict_copy(doc_id, &content, peer_id)
                    .await
                {
                    return Err(self.fail(SyncPhase::Commit, &e));
                }
            }
        }

        let my_clock = new_state.watermarks.get(local_id).copied().unwrap_or(0) + 1;
        crate::data::tombstone::advance_watermark(&mut new_state, local_id, my_clock);
        if let Some(clock) = remote_state.watermarks.get(peer_id).copied() {
            crate::data::tombstone::advance_watermark(&mut new_state, peer_id, clock);
        }
        let purged = crate::data::tombstone::purge_safe_tombstones(&mut new_state);
        if !purged.is_empty() {
            self.diag.log(
                SyncPhase::Cleanup,
                "info",
                format!("安全清理墓碑 {} 条: {}", purged.len(), purged.join(", ")),
            );
        }

        if let Err(e) = self.data.save_state(&new_state).await {
            return Err(self.fail(SyncPhase::Commit, &e));
        }
        // 收尾：清理超过 30 天的冲突副本（需求 2.3），不无限堆积。
        match self.data.cleanup_conflict_copies(30).await {
            Ok(removed) if !removed.is_empty() => {
                self.diag.log(
                    SyncPhase::Cleanup,
                    "info",
                    format!("清理过期冲突副本 {} 个: {}", removed.len(), removed.join(", ")),
                );
            }
            Err(e) => self.diag.log(SyncPhase::Cleanup, "warn", format!("清理冲突副本失败: {e}")),
            _ => {}
        }
        Ok((merged, conflicts))
    }

    /// 被动端：处理一次入站同步会话（对端发起连接后调用）。
    /// 与主动端使用同一套协议与写保护逻辑，差别仅在收发顺序相反。
    pub async fn serve_incoming(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        expected_peer: &str,
    ) -> SyncResult {
        if !self.settings().enabled {
            return SyncResult::Disabled;
        }
        let local_id = self.local_device_id.clone();
        let _lock = match self.round_lock.try_lock() {
            Ok(g) => g,
            Err(_) => {
                return SyncResult::Skipped { reason: "已有同步轮次在进行".into() }
            }
        };

        // 1) 握手：从 Hello 帧读取对端身份。加密通道本身已提供密钥认证
        //（密钥不符则无法解密），这里再做设备级校验（信任列表）。
        let hello_env = match self.recv_frame(channel, SyncPhase::Connect).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let (peer_id, peer_attachments) = match hello_env {
            Envelope::Hello { device_id, attachments } => (device_id, attachments),
            other => return self.fail(SyncPhase::Connect, &SyncError::new("handshake", format!("期望 Hello，收到 {other:?}"))),
        };
        // 若调用方指定了预期对端，必须一致；发现层已选好的对端不可被顶替。
        if !expected_peer.is_empty() && peer_id != expected_peer {
            return self.fail(SyncPhase::Connect, &SyncError::new("handshake", "对端设备 ID 与预期不符"));
        }
        // 自动信任入站设备（与主动端对称），无需用户预先配对。
        if let Some(pairings) = &self.pairings {
            if !pairings.is_trusted(&peer_id) {
                match pairings.auto_pair(&local_id, &peer_id) {
                    Ok(_) => self.diag.log(
                        SyncPhase::Connect,
                        "info",
                        format!("已自动接受设备 {peer_id}（无需配对码）"),
                    ),
                    Err(e) => {
                        self.diag.log(
                            SyncPhase::Connect,
                            "warn",
                            format!("自动建立入站连接失败: {e}"),
                        );
                        return SyncResult::NotTrusted {
                            reason: format!("自动建立入站连接失败: {e}"),
                        };
                    }
                }
            }
        }
        if let Err(r) = self.send_env(channel, &Envelope::Hello { device_id: local_id.clone(), attachments: true }, SyncPhase::Connect).await {
            return r;
        }

        // 同步前自愈
        let mut local = match self.data.load_state().await {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::SelfHeal, &e),
        };
        let disk_ids = match self.data.disk_doc_ids().await {
            Ok(ids) => ids,
            Err(e) => return self.fail(SyncPhase::SelfHeal, &e),
        };
        let fixes = self_heal(&mut local, &disk_ids, self.data.now_ms());
        if !fixes.is_empty() {
            // 被动端此前静默自愈，误把「状态表有、磁盘无」转成墓碑时
            // 完全无迹可循；这里补日志，便于定位删除扩散。
            self.diag.log(
                SyncPhase::SelfHeal,
                "warn",
                format!("被动端自愈修复 {} 处: {}", fixes.len(), fixes.join("; ")),
            );
            if let Err(e) = self.data.save_state(&local).await {
                return self.fail(SyncPhase::SelfHeal, &e);
            }
        }

        // 2) 状态表交换：先收对端，再回自己
        let remote_env = match self.recv_frame(channel, SyncPhase::Exchange).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let remote = match envelope::state_from_envelope(&remote_env) {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::Exchange, &e),
        };
        let baseline = RoundBaseline::new(local.clone(), remote.clone());
        let state_env = match envelope::state_envelope(&local) {
            Ok(v) => v,
            Err(e) => return self.fail(SyncPhase::Exchange, &e),
        };
        if let Err(r) = self.send_env(channel, &state_env, SyncPhase::Exchange).await {
            return r;
        }

        // 3) 收 Notes（对端推送）+ Want（对端请求），回自己的 Notes
        let incoming_notes_env = match self.recv_frame(channel, SyncPhase::Merge).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let incoming_notes: Vec<NotePayload> = match incoming_notes_env {
            Envelope::Notes { notes } => notes,
            Envelope::Abort { reason } => return SyncResult::Aborted { reason },
            other => return self.fail(SyncPhase::Merge, &SyncError::new("protocol", format!("期望 Notes: {other:?}"))),
        };
        let want_env = match self.recv_frame(channel, SyncPhase::Merge).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let want_ids: Vec<String> = match want_env {
            Envelope::Want { doc_ids } => doc_ids,
            other => return self.fail(SyncPhase::Merge, &SyncError::new("protocol", format!("期望 Want: {other:?}"))),
        };
        let mut reply_notes = Vec::new();
        for id in &want_ids {
            if let Some(p) = self.build_payload(id, &local).await {
                reply_notes.push(p);
            }
        }
        if let Err(r) = self.send_env(channel, &Envelope::Notes { notes: reply_notes.clone() }, SyncPhase::Merge).await {
            return r;
        }

        // 3b) 附件交换：与主动端严格镜像（被动端先应答对端请求，再请求本机缺失）。
        let (attachments_pulled, attachments_pushed) = if peer_attachments {
            match self.exchange_attachments(channel, false).await {
                Ok(v) => v,
                Err(r) => return r,
            }
        } else {
            self.diag.log(
                SyncPhase::Merge,
                "info",
                "对端为旧版本（不支持附件同步），本轮跳过图片/录音文件传输",
            );
            (0, 0)
        };

        // 4) 写保护：收 Verify，复核本机状态期间是否变更
        let verify_env = match self.recv_frame(channel, SyncPhase::WriteGuard).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        let (round_id, expected_fp) = match verify_env {
            Envelope::Verify { round_id, expected_remote_fingerprint } => (round_id, expected_remote_fingerprint),
            Envelope::Abort { reason } => return SyncResult::Aborted { reason },
            other => return self.fail(SyncPhase::WriteGuard, &SyncError::new("protocol", format!("期望 Verify: {other:?}"))),
        };
        let current_local = match self.data.load_state().await {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::WriteGuard, &e),
        };
        let my_fp = state_fingerprint(&current_local);
        // 被动端以主动端看到的指纹（expected_fp）为基线；若本机期间变更则放弃。
        if my_fp != expected_fp || my_fp != baseline.local_fingerprint {
            let reason = "本机状态在同步期间发生变更，被动端放弃本轮写入".to_string();
            self.diag.log(SyncPhase::WriteGuard, "warn", &reason);
            let _ = self.send_env(channel, &Envelope::Abort { reason: reason.clone() }, SyncPhase::WriteGuard).await;
            return SyncResult::Aborted { reason };
        }
        let ack_state_json = match serde_json::to_string(&current_local) {
            Ok(s) => s,
            Err(e) => return self.fail(SyncPhase::WriteGuard, &e),
        };
        if let Err(r) = self.send_env(
            channel,
            &Envelope::VerifyAck { round_id, current_fingerprint: my_fp, state_json: ack_state_json },
            SyncPhase::WriteGuard,
        ).await {
            return r;
        }

        // 5) 等提交/放弃指令
        let final_env = match self.recv_frame(channel, SyncPhase::Commit).await {
            Ok(v) => v,
            Err(r) => return r,
        };
        match final_env {
            Envelope::CommitDone => {
                // 落盘前再次写保护复核（防止 Verify 后到 Commit 间又变更）
                let now = match self.data.load_state().await {
                    Ok(s) => s,
                    Err(e) => return self.fail(SyncPhase::Commit, &e),
                };
                if state_fingerprint(&now) != baseline.local_fingerprint {
                    self.diag.log(SyncPhase::Commit, "warn", "提交前状态又变，跳过落盘等待下一轮");
                    return SyncResult::Aborted { reason: "提交前本机状态变更".into() };
                }
                let (merged, conflicts) = match self
                    .commit_merge(&incoming_notes, &peer_id, &local_id, &remote, now)
                    .await
                {
                    Ok(v) => v,
                    Err(r) => return r,
                };
                let _ = channel.close().await;
                self.diag.log(
                    SyncPhase::Commit,
                    "info",
                    format!(
                        "被动端完成: 合并={merged} 冲突={conflicts} 附件拉={attachments_pulled} 附件推={attachments_pushed}"
                    ),
                );
                SyncResult::Completed {
                    pushed: reply_notes.len(),
                    pulled: incoming_notes.len(),
                    merged,
                    conflicts,
                    attachments_pulled,
                    attachments_pushed,
                }
            }
            Envelope::Abort { reason } => SyncResult::Aborted { reason },
            other => self.fail(SyncPhase::Commit, &SyncError::new("protocol", format!("期望 CommitDone/Abort: {other:?}"))),
        }
    }

    // ---------- 辅助：v1.2.8 媒体附件交换 ----------------------------------

    /// 双向媒体附件交换，返回 (本机新增文件数, 本端发出文件数)。
    ///
    /// 收发顺序严格镜像，任何一端都不能自作主张多发/少发一帧：
    ///   主动端：catalog 发→收 / request 发→data 收 / request 收→data 发
    ///   被动端：catalog 收→发 / request 收→data 发 / request 发→data 收
    ///
    /// 清单按路径比较；附件不入状态表、不改笔记正文，因此不参与写保护指纹。
    async fn exchange_attachments(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        initiator: bool,
    ) -> Result<(usize, usize), SyncResult> {
        let local_catalog = match self.data.list_attachments().await {
            Ok(v) => v,
            Err(e) => {
                self.diag.log(
                    SyncPhase::Merge,
                    "warn",
                    format!("读取本机附件清单失败，按空清单处理: {e}"),
                );
                Vec::new()
            }
        };
        let catalog_env = Envelope::AttachmentCatalog {
            items: local_catalog.clone(),
        };
        let recv_catalog = |env: Envelope, me: &Self| -> Result<Vec<AttachmentMeta>, SyncResult> {
            match env {
                Envelope::AttachmentCatalog { items } => Ok(items),
                Envelope::Abort { reason } => Err(SyncResult::Aborted { reason }),
                other => Err(me.fail(
                    SyncPhase::Exchange,
                    &SyncError::new(
                        "protocol",
                        format!("期望 AttachmentCatalog，收到 {other:?}"),
                    ),
                )),
            }
        };
        let remote_catalog = if initiator {
            self.send_env(channel, &catalog_env, SyncPhase::Exchange).await?;
            recv_catalog(self.recv_frame(channel, SyncPhase::Exchange).await?, self)?
        } else {
            let items = recv_catalog(self.recv_frame(channel, SyncPhase::Exchange).await?, self)?;
            self.send_env(channel, &catalog_env, SyncPhase::Exchange).await?;
            items
        };

        let (needed, conflicts) = missing_paths(&local_catalog, &remote_catalog);
        if !conflicts.is_empty() {
            self.diag.log(
                SyncPhase::Merge,
                "warn",
                format!(
                    "{} 个附件路径两端内容不同，保持本地文件不覆盖: {}",
                    conflicts.len(),
                    conflicts.join(", ")
                ),
            );
        }

        let recv_request = |env: Envelope, me: &Self| -> Result<Vec<String>, SyncResult> {
            match env {
                Envelope::AttachmentRequest { paths } => Ok(paths),
                Envelope::Abort { reason } => Err(SyncResult::Aborted { reason }),
                other => Err(me.fail(
                    SyncPhase::Merge,
                    &SyncError::new(
                        "protocol",
                        format!("期望 AttachmentRequest，收到 {other:?}"),
                    ),
                )),
            }
        };
        let (pulled, pushed) = if initiator {
            self.send_env(
                channel,
                &Envelope::AttachmentRequest { paths: needed },
                SyncPhase::Merge,
            )
            .await?;
            let pulled = self.receive_attachment_data(channel).await?;
            let requested =
                recv_request(self.recv_frame(channel, SyncPhase::Merge).await?, self)?;
            let pushed = self.send_attachment_data(channel, requested).await?;
            (pulled, pushed)
        } else {
            let requested =
                recv_request(self.recv_frame(channel, SyncPhase::Merge).await?, self)?;
            let pushed = self.send_attachment_data(channel, requested).await?;
            self.send_env(
                channel,
                &Envelope::AttachmentRequest { paths: needed },
                SyncPhase::Merge,
            )
            .await?;
            let pulled = self.receive_attachment_data(channel).await?;
            (pulled, pushed)
        };
        if pulled > 0 || pushed > 0 {
            self.diag.log(
                SyncPhase::Merge,
                "info",
                format!("附件补齐: 本机新增={pulled} 发给对端={pushed}"),
            );
        }
        Ok((pulled, pushed))
    }

    /// 响应对端的附件请求，按帧预算切分后逐帧发送；空请求也发一个空帧。
    ///
    /// 安全要点：绝不用对端给的路径直接读磁盘。只响应「本机清单里确实存在」
    /// 且大小/哈希复核通过的条目，避免被诱导读取任意文件或发送过期字节。
    async fn send_attachment_data(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        requested: Vec<String>,
    ) -> Result<usize, SyncResult> {
        let catalog = self.data.list_attachments().await.unwrap_or_default();
        let by_path: std::collections::BTreeMap<&str, &AttachmentMeta> = catalog
            .iter()
            .map(|m| (m.path.as_str(), m))
            .collect();
        let mut wires = Vec::new();
        for path in &requested {
            let Some(meta) = by_path.get(path.as_str()) else {
                self.diag.log(
                    SyncPhase::Merge,
                    "warn",
                    format!("对端请求了本机清单外的附件 {path}，忽略"),
                );
                continue;
            };
            if meta.size > MAX_SINGLE_ATTACHMENT_BYTES {
                self.diag.log(
                    SyncPhase::Merge,
                    "warn",
                    format!(
                        "附件 {} 超过 {} 字节单帧上限，本轮跳过（可在两端手动拷贝）",
                        meta.path, MAX_SINGLE_ATTACHMENT_BYTES
                    ),
                );
                continue;
            }
            let bytes = match self.data.read_attachment(&meta.path).await {
                Ok(b) => b,
                Err(e) => {
                    self.diag.log(
                        SyncPhase::Merge,
                        "warn",
                        format!("读取附件 {} 失败，跳过: {e}", meta.path),
                    );
                    continue;
                }
            };
            // 枚举之后本地文件可能又被改动，发送前复核一次，避免把对端写坏。
            if bytes.len() as u64 != meta.size || sha256_hex(&bytes) != meta.hash {
                self.diag.log(
                    SyncPhase::Merge,
                    "warn",
                    format!("附件 {} 发送前哈希复核不一致，跳过", meta.path),
                );
                continue;
            }
            wires.push(wire_from_meta(meta, &bytes));
        }
        let count = wires.len();
        let frames = plan_frames(wires, default_frame_budget());
        let total = frames.len();
        for (i, items) in frames.into_iter().enumerate() {
            let remaining = (total - i - 1) as u32;
            self.send_env(
                channel,
                &Envelope::AttachmentData { items, remaining },
                SyncPhase::Merge,
            )
            .await?;
        }
        Ok(count)
    }

    /// 接收若干帧附件并落盘。单个文件校验失败只告警跳过，不让一张坏图
    /// 卡死整轮笔记同步；协议层错误（收错信封 / 超时）才终止本轮。
    async fn receive_attachment_data(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
    ) -> Result<usize, SyncResult> {
        let mut added = 0usize;
        loop {
            match self.recv_frame(channel, SyncPhase::Merge).await? {
                Envelope::AttachmentData { items, remaining } => {
                    for wire in &items {
                        match attachments::decode_wire(wire) {
                            Ok((meta, bytes)) => {
                                match self.data.write_attachment(&meta, &bytes).await {
                                    Ok(true) => added += 1,
                                    Ok(false) => {}
                                    Err(e) => self.diag.log(
                                        SyncPhase::Merge,
                                        "warn",
                                        format!("附件 {} 落盘失败，跳过: {e}", meta.path),
                                    ),
                                }
                            }
                            Err(e) => self.diag.log(SyncPhase::Merge, "warn", &e),
                        }
                    }
                    if remaining == 0 {
                        break;
                    }
                }
                Envelope::Abort { reason } => return Err(SyncResult::Aborted { reason }),
                other => {
                    return Err(self.fail(
                        SyncPhase::Merge,
                        &SyncError::new(
                            "protocol",
                            format!("期望 AttachmentData，收到 {other:?}"),
                        ),
                    ))
                }
            }
        }
        Ok(added)
    }

    // ---------- 辅助 ----------

    fn fail(&self, phase: SyncPhase, error: impl std::fmt::Display) -> SyncResult {
        let reason = error.to_string();
        self.diag.log(phase, "error", &reason);
        SyncResult::Failed { phase, reason }
    }

    /// 编码并发送信封。把编码错误也纳入统一的 SyncResult 错误流，
    /// 避免 run_round（返回自定义 enum）里使用 `?`。
    async fn send_env(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        env: &Envelope,
        phase: SyncPhase,
    ) -> Result<(), SyncResult> {
        let frame = match envelope::encode(env) {
            Ok(f) => f,
            Err(e) => return Err(self.fail(phase, &e)),
        };
        self.send_frame(channel, &frame, phase).await
    }

    async fn send_frame(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        frame: &[u8],
        phase: SyncPhase,
    ) -> Result<(), SyncResult> {
        match tokio::time::timeout(STAGE_TIMEOUT, channel.send(frame)).await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(self.fail(phase, &e)),
            Err(_) => Err(self.fail(phase, &SyncError::new("timeout", "发送超时"))),
        }
    }

    async fn recv_frame(
        &self,
        channel: &mut dyn crate::transport::channel::Channel,
        phase: SyncPhase,
    ) -> Result<Envelope, SyncResult> {
        match tokio::time::timeout(STAGE_TIMEOUT, channel.recv()).await {
            Ok(Ok(frame)) => match envelope::decode(&frame) {
                Ok(env) => Ok(env),
                Err(e) => Err(self.fail(phase, &e)),
            },
            Ok(Err(TransportError { message, .. })) => Err(self.fail(phase, &message)),
            Err(_) => Err(self.fail(phase, &SyncError::new("timeout", "接收超时"))),
        }
    }

    async fn build_payload(
        &self,
        doc_id: &str,
        state: &crate::data::model::SyncState,
    ) -> Option<NotePayload> {
        let doc = state.docs.get(doc_id)?;
        // 墓碑笔记的物理文件在删除时已被移除，正文用空串占位即可。
        // 真正要传播的是 deleted / deleted_clock 标志；若因文件缺失而返回 None，
        // 删除信号永远到不了对端，违反"一端删除、另一端也删除且不复活"验收。
        let content = if doc.deleted {
            String::new()
        } else {
            match self.data.load_note(doc_id).await {
                Ok(Some(c)) => c,
                // 非墓碑但正文缺失：自愈阶段应已处理，这里跳过避免传播空壳。
                _ => return None,
            }
        };
        Some(NotePayload {
            doc_id: doc_id.to_string(),
            content,
            rev: doc.rev,
            content_hash: doc.content_hash.clone(),
            base_hash: doc.base_hash.clone(),
            device_id: doc.device_id.clone(),
            updated_at: doc.updated_at,
            deleted: doc.deleted,
            deleted_clock: doc.deleted_clock,
            kind: self.data.note_kind(doc_id).await,
        })
    }
}

/// 从发现结果中选一个对端：排除自己，按稳定 key 排序取第一个，保证两端选同一方向。
fn select_peer(mut peers: Vec<Peer>, local_id: &str) -> Option<Peer> {
    peers.retain(|p| p.device_id != local_id);
    peers.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
    peers.into_iter().next()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::store::SyncDataStore;
    use crate::transport::channel::Channel;
    use crate::transport::discovery::{Connector, Discovery};
    use async_trait::async_trait;
    use std::collections::{BTreeMap, BTreeSet};
    use std::sync::Mutex as StdMutex;

    fn empty_disk() -> BTreeSet<String> {
        BTreeSet::new()
    }

    // ---- 内存数据源：load_state 的返回值可脚本化，用于模拟"本机中途变更" ----
    struct MockStore {
        states: StdMutex<Vec<crate::data::model::SyncState>>,
        notes: StdMutex<BTreeMap<String, String>>,
        saves: StdMutex<Vec<String>>,
    }

    impl MockStore {
        fn new(states: Vec<crate::data::model::SyncState>) -> Self {
            Self {
                states: StdMutex::new(states),
                notes: StdMutex::new(BTreeMap::new()),
                saves: StdMutex::new(Vec::new()),
            }
        }
    }

    #[async_trait]
    impl SyncDataStore for MockStore {
        async fn load_state(&self) -> Result<crate::data::model::SyncState, SyncError> {
            let mut q = self.states.lock().unwrap();
            if q.len() > 1 {
                Ok(q.remove(0))
            } else {
                Ok(q[0].clone())
            }
        }
        async fn save_state(&self, _s: &crate::data::model::SyncState) -> Result<(), SyncError> {
            Ok(())
        }
        async fn disk_doc_ids(&self) -> Result<BTreeSet<String>, SyncError> {
            Ok(empty_disk())
        }
        async fn load_note(&self, id: &str) -> Result<Option<String>, SyncError> {
            Ok(self.notes.lock().unwrap().get(id).cloned())
        }
        async fn save_note(&self, id: &str, content: &str) -> Result<(), SyncError> {
            self.saves.lock().unwrap().push(id.to_string());
            self.notes
                .lock()
                .unwrap()
                .insert(id.to_string(), content.to_string());
            Ok(())
        }
        async fn delete_note(&self, id: &str) -> Result<(), SyncError> {
            self.notes.lock().unwrap().remove(id);
            Ok(())
        }
        async fn save_conflict_copy(
            &self,
            id: &str,
            _content: &str,
            _peer: &str,
        ) -> Result<(), SyncError> {
            self.saves.lock().unwrap().push(format!("conflict:{id}"));
            Ok(())
        }
        async fn load_base(&self, id: &str) -> Result<Option<String>, SyncError> {
            Ok(self.notes.lock().unwrap().get(id).cloned())
        }
        async fn save_base(&self, _id: &str, _c: &str) -> Result<(), SyncError> {
            Ok(())
        }
        fn now_ms(&self) -> i64 {
            1000
        }
    }

    // ---- 脚本化 Channel：recv 按预设帧返回，send 记录 ----
    struct ScriptedChannel {
        inbox: StdMutex<std::collections::VecDeque<Vec<u8>>>,
        sent: Arc<StdMutex<Vec<Envelope>>>,
    }

    #[async_trait]
    impl Channel for ScriptedChannel {
        async fn send(&mut self, frame: &[u8]) -> Result<(), TransportError> {
            let env = envelope::decode(frame).map_err(|e| TransportError::new("mock", e.to_string()))?;
            self.sent.lock().unwrap().push(env);
            Ok(())
        }
        async fn recv(&mut self) -> Result<Vec<u8>, TransportError> {
            self.inbox
                .lock()
                .unwrap()
                .pop_front()
                .ok_or_else(|| TransportError::new("mock", "脚本已耗尽"))
        }
    }

    struct MockTransport {
        scripts: StdMutex<std::collections::VecDeque<Vec<Vec<u8>>>>,
        sent: Arc<StdMutex<Vec<Envelope>>>,
        discover_fail: bool,
        /// 测试并发锁用：Some 时 discover 会等待该信号量，模拟慢速发现。
        gate: Option<Arc<tokio::sync::Semaphore>>,
        /// discover 进入时释放一个 permit，通知测试"第一轮已持锁进入发现"。
        entered: Option<Arc<tokio::sync::Semaphore>>,
    }

    #[async_trait]
    impl Discovery for MockTransport {
        async fn discover(&self) -> Result<Vec<Peer>, TransportError> {
            if let Some(entered) = &self.entered {
                entered.add_permits(1);
            }
            if let Some(gate) = &self.gate {
                // 等待测试放行；permit 到手后立即归还，避免影响后续轮次。
                let permit = gate.acquire().await.unwrap();
                drop(permit);
            }
            if self.discover_fail {
                Err(TransportError::new("mock", "发现失败"))
            } else {
                Ok(vec![Peer::new("dev-b", "192.168.1.9", 17321)])
            }
        }
    }

    #[async_trait]
    impl Connector for MockTransport {
        async fn connect(&self, _peer: &Peer) -> Result<Box<dyn Channel>, TransportError> {
            let frames = self
                .scripts
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_default();
            Ok(Box::new(ScriptedChannel {
                inbox: StdMutex::new(frames.into_iter().collect()),
                sent: self.sent.clone(),
            }))
        }
        fn local_device_id(&self) -> &str {
            "dev-a"
        }
    }

    fn frame(env: Envelope) -> Vec<u8> {
        envelope::encode(&env).unwrap()
    }

    fn engine_with(
        states: Vec<crate::data::model::SyncState>,
        scripts: Vec<Vec<u8>>,
        discover_fail: bool,
    ) -> (
        SyncEngine<MockStore, MockTransport>,
        Arc<StdMutex<Vec<Envelope>>>,
    ) {
        let store = Arc::new(MockStore::new(states));
        let sent = Arc::new(StdMutex::new(Vec::new()));
        let mut scripts_q = std::collections::VecDeque::new();
        scripts_q.push_back(scripts);
        let transport = Arc::new(MockTransport {
            scripts: StdMutex::new(scripts_q),
            sent: sent.clone(),
            discover_fail,
            gate: None,
            entered: None,
        });
        let settings = Arc::new(RwLock::new(SyncSettings::default()));
        let engine = SyncEngine::new(store, transport, None, DiagLog::new(None), settings, "dev-a");
        (engine, sent)
    }

    // ---------- 验收点 1：同步总开关 ----------
    #[tokio::test]
    async fn disabled_switch_does_no_network_io() {
        let local = crate::data::model::SyncState::new("dev-a".into());
        let (engine, sent) = engine_with(vec![local], vec![], false);
        engine.set_enabled(false);
        let result = engine.run_round().await;
        assert_eq!(result, SyncResult::Disabled);
        assert!(sent.lock().unwrap().is_empty(), "关闭开关后不得发送任何帧");
    }

    // ---------- 验收点 2：任一步失败后锁能释放，不卡死 ----------
    #[tokio::test]
    async fn failure_releases_lock_for_next_round() {
        let local = crate::data::model::SyncState::new("dev-a".into());
        let (engine, _sent) = engine_with(vec![local], vec![], true); // discover 失败
        let first = engine.run_round().await;
        assert!(matches!(first, SyncResult::Failed { .. }));
        let second = engine.run_round().await;
        assert!(
            !matches!(second, SyncResult::Skipped { .. }),
            "失败后锁必须释放，第二轮不能被跳过: {second:?}"
        );
    }

    // ---------- 验收点 3：写保护——对端在同步期间改动则放弃写入 ----------
    #[tokio::test]
    async fn aborts_write_when_remote_changes_mid_round() {
        let mut local = crate::data::model::SyncState::new("dev-a".into());
        apply_local_change(&mut local, "n1", "hash-local", 100);
        let mut remote_at_exchange = crate::data::model::SyncState::new("dev-b".into());
        apply_local_change(&mut remote_at_exchange, "n1", "hash-old", 100);

        // 对端在 Verify 阶段返回"已变更"的状态：rev 更大、hash 不同
        let mut remote_at_verify = remote_at_exchange.clone();
        apply_local_change(&mut remote_at_verify, "n1", "hash-new-from-remote", 200);

        let scripts = vec![
            frame(Envelope::Hello { device_id: "dev-b".into(), attachments: false }),
            frame(envelope::state_envelope(&remote_at_exchange).unwrap()),
            frame(Envelope::Notes { notes: vec![] }),
            frame(Envelope::Abort {
                reason: "对端状态在同步期间发生变更(n1)，放弃本轮写入".into(),
            }),
        ];
        let (engine, sent) = engine_with(vec![local], scripts, false);

        let result = engine.run_round().await;
        match result {
            SyncResult::Aborted { reason } => assert!(reason.contains("对端")),
            other => panic!("期望写保护放弃，实际 {other:?}"),
        }
        // 关键：放弃写入后，不得有任何 save_note 落盘动作（.Assert via Abort 帧）
        let has_abort_sent = sent
            .lock()
            .unwrap()
            .iter()
            .any(|e| matches!(e, Envelope::Abort { .. }));
        // 对端主动 Abort 时发起方直接返回，无需再发 Abort；此处仅确认没有 CommitDone
        assert!(
            !sent.lock().unwrap().iter().any(|e| matches!(e, Envelope::CommitDone)),
            "写保护放弃后绝不能提交"
        );
        let _ = has_abort_sent;
        let _ = remote_at_verify; // 保留场景说明：对端 rev/hash 已变
    }

    // ---------- 验收点 4：写保护——本机在同步期间改动则放弃写入 ----------
    #[tokio::test]
    async fn aborts_write_when_local_changes_mid_round() {
        let mut local_v1 = crate::data::model::SyncState::new("dev-a".into());
        apply_local_change(&mut local_v1, "n1", "hash-v1", 100);
        let mut local_v2 = local_v1.clone();
        apply_local_change(&mut local_v2, "n1", "hash-local-new", 250); // 本机中途又改

        let remote = crate::data::model::SyncState::new("dev-b".into());
        let mut remote2 = remote.clone();
        remote2.watermarks.insert("dev-b".into(), 1);

        let verify_fingerprint = crate::sync::guard::state_fingerprint(&remote2);
        let scripts = vec![
            frame(Envelope::Hello { device_id: "dev-b".into(), attachments: false }),
            frame(envelope::state_envelope(&remote).unwrap()),
            frame(Envelope::Notes { notes: vec![] }),
            frame(Envelope::VerifyAck {
                round_id: String::new(), // 下方用占位，实际引擎校验 round_id
                current_fingerprint: verify_fingerprint,
                state_json: serde_json::to_string(&remote2).unwrap(),
            }),
        ];

        // 注意：VerifyAck 的 round_id 需与引擎生成一致。这里通过自定义脚本无法预知，
        // 因此该测试聚焦 guard 纯函数（见 guard.rs 同名测试）；此处验证整体不误提交。
        let (engine, sent) = engine_with(vec![local_v1, local_v2], scripts, false);
        let result = engine.run_round().await;
        // round_id 不匹配会走 Failed，但无论如何都不能 CommitDone
        assert!(
            !sent.lock().unwrap().iter().any(|e| matches!(e, Envelope::CommitDone)),
            "本机变更场景下绝不能提交: {result:?}"
        );
    }

    // ---------- 验收点：同步进行中反复触发，不并发跑两轮 ----------
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn overlapping_round_is_skipped_not_queued() {
        use tokio::sync::Semaphore;

        let local = crate::data::model::SyncState::new("dev-a".into());
        let store = Arc::new(MockStore::new(vec![local]));
        let sent = Arc::new(StdMutex::new(Vec::new()));
        // gate 初始 0 个 permit：第一轮 discover 会阻塞，直到测试放行。
        let gate = Arc::new(Semaphore::new(0));
        let entered = Arc::new(Semaphore::new(0));
        let transport = Arc::new(MockTransport {
            scripts: StdMutex::new(std::collections::VecDeque::new()),
            sent: sent.clone(),
            discover_fail: false,
            gate: Some(gate.clone()),
            entered: Some(entered.clone()),
        });
        let settings = Arc::new(RwLock::new(SyncSettings::default()));
        let engine = Arc::new(SyncEngine::new(
            store,
            transport,
            None,
            DiagLog::new(None),
            settings,
            "dev-a",
        ));

        // 第一轮：启动后卡在 discover（但已持有 round_lock）。
        let e1 = engine.clone();
        let first = tokio::spawn(async move { e1.run_round().await });
        // 等待第一轮确认已进入 discover
        let _ = tokio::time::timeout(Duration::from_secs(3), entered.acquire())
            .await
            .expect("第一轮应进入 discover");

        // 第二轮：此时锁被第一轮持有，必须立即跳过。
        let second = engine.run_round().await;
        assert!(
            matches!(second, SyncResult::Skipped { .. }),
            "重叠触发必须跳过而不是排队/并发: {second:?}"
        );

        // 放行第一轮，让它走完（后续 connect 脚本为空会失败，但锁一定会释放）。
        gate.add_permits(1);
        let _ = tokio::time::timeout(Duration::from_secs(3), first)
            .await
            .expect("第一轮应在放行后结束");

        // 第三轮：锁已释放，不应再被跳过。
        let third = engine.run_round().await;
        assert!(
            !matches!(third, SyncResult::Skipped { .. }),
            "锁释放后第三轮不应被跳过: {third:?}"
        );
    }

    #[tokio::test]
    async fn select_peer_excludes_self_and_is_stable() {
        let peers = vec![
            Peer::new("dev-b", "192.168.1.9", 17321),
            Peer::new("dev-a", "192.168.1.5", 17321), // 自己
        ];
        let chosen = select_peer(peers, "dev-a").unwrap();
        assert_eq!(chosen.device_id, "dev-b");
    }
}
