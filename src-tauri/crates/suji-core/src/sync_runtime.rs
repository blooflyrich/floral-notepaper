//! 跨端同步运行时：把同步三层架构（data / sync / transport）以零 UI 框架依赖的方式
//! 统一提供给 Windows Tauri 桌面端与 Android 纯原生客户端。

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use tokio::runtime::Handle as TokioHandle;
use tokio::task::JoinHandle;

use crate::sync::{
    diag::DiagLog,
    engine::SyncEngine,
    fs_store::FsSyncStore,
    model::{SyncPhase, SyncSettings},
};
use crate::transport::{
    discovery::{Connector, Discovery},
    lan::LanTransport,
    pairing::{
        derive_pair_psk, generate_pair_code, is_valid_pair_code, InboundKeyKind,
        MultiKeySecureChannel, PairingStore, SecureChannel, TrustedDeviceInfo,
    },
    peer::Peer,
    tcp::{TcpAcceptor, TcpConnector},
};

type Engine = SyncEngine<FsSyncStore, LanTransport>;

/// 跨端事件回调接口：Tauri 端转成 `app.emit(...)`，Android JNI 端直接回调 Kotlin `SharedFlow`。
pub trait SyncEventSink: Send + Sync + 'static {
    fn emit(&self, event: &str, payload: &str);
}

/// 空白事件回调（供测试或无需 UI 通知的场景使用）。
pub struct NoopEventSink;
impl SyncEventSink for NoopEventSink {
    fn emit(&self, _event: &str, _payload: &str) {}
}

/// 同步设置持久化结构（写入 sync/sync-settings.json）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedSyncSettings {
    pub enabled: bool,
    pub debounce_ms: u64,
    #[serde(default)]
    pub trusted_pair_code_set: bool,
    /// 用户自定义的本机设备显示名（为空时自动读取系统主机名或 Android 机型名）。
    #[serde(default)]
    pub device_name: Option<String>,
}

fn detect_default_device_name(sync_dir: &std::path::Path) -> String {
    if let Ok(raw) = std::fs::read_to_string(sync_dir.join("local-device-model.txt")) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return trimmed.chars().take(48).collect();
        }
    }
    for key in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.chars().take(48).collect();
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        "Android 手机".to_string()
    }
    #[cfg(target_os = "windows")]
    {
        "Windows 电脑".to_string()
    }
    #[cfg(target_os = "macos")]
    {
        "Mac 电脑".to_string()
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        "素记设备".to_string()
    }
}

/// 跨端同步运行时：持有引擎、设置、诊断日志与 acceptor，管理后台任务。
pub struct SyncRuntime {
    engine: Arc<Engine>,
    settings: Arc<RwLock<SyncSettings>>,
    pairings: PairingStore,
    transport: Arc<LanTransport>,
    diag: DiagLog,
    settings_path: std::path::PathBuf,
    sync_dir: std::path::PathBuf,
    custom_device_name: Arc<RwLock<Option<String>>>,
    accept_task: Arc<std::sync::Mutex<Option<JoinHandle<()>>>>,
    last_change: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    debounce_task: Arc<std::sync::Mutex<Option<JoinHandle<()>>>>,
    background_task: Arc<std::sync::Mutex<Option<JoinHandle<()>>>>,
    pending_pair: Arc<std::sync::Mutex<Option<(String, std::time::Instant)>>>,
    sink: Arc<dyn SyncEventSink>,
    rt: TokioHandle,
}

impl SyncRuntime {
    pub fn new(sink: Arc<dyn SyncEventSink>, rt: TokioHandle) -> Result<Self, String> {
        let store = crate::services::notes::default_store()
            .map_err(|e| format!("无法获取笔记存储: {e}"))?;
        let data_dir = store.data_dir().to_path_buf();
        let sync_dir = data_dir.join("sync");
        std::fs::create_dir_all(&sync_dir).map_err(|e| e.to_string())?;

        let state_store = crate::data::state::SyncStateStore::new(sync_dir.join("state.json"));
        let device_id = state_store.device_id().map_err(|e| e.to_string())?;

        let pairings = PairingStore::new(sync_dir.join("pairing.json"));
        let settings_path = sync_dir.join("sync-settings.json");
        let (settings, custom_name) = load_settings(&settings_path);
        let effective_device_name = custom_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| detect_default_device_name(&sync_dir));
        let custom_device_name = Arc::new(RwLock::new(custom_name));

        const TCP_PORT: u16 = 17321;
        let transport = Arc::new(
            LanTransport::new(device_id.clone(), TCP_PORT, Some(pairings.clone()))
                .with_peer_hints(sync_dir.join("peer_hints.json")),
        );

        let diag = DiagLog::new(Some(sync_dir.join("diagnostics.log")));

        if pairings.psk().is_some()
            && (pairings.has_legacy_invalid_trust() || !pairings.is_auto_paired())
        {
            match pairings.reset() {
                Ok(()) => diag.log(
                    SyncPhase::Connect,
                    "info",
                    "检测到旧版配对码凭据，已自动切换到局域网自动连接（无需配对码）",
                ),
                Err(e) => diag.log(
                    SyncPhase::Connect,
                    "warn",
                    format!("清除旧配对记录失败: {e}"),
                ),
            }
        }

        let sink_for_store = sink.clone();
        let data_store = Arc::new(
            FsSyncStore::new(data_dir.clone(), store.config_dir().to_path_buf()).with_on_change(
                Arc::new(move || {
                    sink_for_store.emit("notes-changed", "");
                }),
            ),
        );
        let engine = Arc::new(
            SyncEngine::new(
                data_store,
                transport.clone(),
                Some(pairings.clone()),
                diag.clone(),
                settings.clone(),
                device_id.clone(),
            )
            .with_device_name(effective_device_name),
        );

        Ok(Self {
            engine,
            settings,
            pairings,
            transport,
            diag,
            settings_path,
            sync_dir,
            custom_device_name,
            accept_task: Arc::new(std::sync::Mutex::new(None)),
            last_change: Arc::new(std::sync::Mutex::new(None)),
            debounce_task: Arc::new(std::sync::Mutex::new(None)),
            background_task: Arc::new(std::sync::Mutex::new(None)),
            pending_pair: Arc::new(std::sync::Mutex::new(None)),
            sink,
            rt,
        })
    }

    pub fn start(&self) {
        let enabled = self.settings.read().map(|s| s.enabled).unwrap_or(true);
        if enabled {
            self.start_runtime();
        }
    }

    fn start_runtime(&self) {
        let transport = self.transport.clone();
        let diag = self.diag.clone();
        let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
        self.rt.spawn(async move {
            if let Err(e) = transport.start() {
                diag.log(SyncPhase::Connect, "error", format!("启动发现失败: {e}"));
            }
            let _ = ready_tx.send(());
        });

        let engine = self.engine.clone();
        let accept_transport = self.transport.clone();
        let pairings = self.pairings.clone();
        let diag = self.diag.clone();
        let accept_task = self.accept_task.clone();
        let pending_pair = self.pending_pair.clone();
        let accept_sink = self.sink.clone();
        let sink = self.sink.clone();
        let bg_engine = self.engine.clone();
        let bg_settings = self.settings.clone();
        let bg_sink = self.sink.clone();
        let bg_task = self.background_task.clone();
        let rt_clone = self.rt.clone();
        self.rt.spawn(async move {
            let _ = ready_rx.await;
            spawn_accept_loop(
                engine,
                accept_transport,
                pairings,
                pending_pair,
                diag,
                accept_sink,
                accept_task,
                &rt_clone,
            );
            spawn_background_sync(
                bg_engine.clone(),
                bg_settings,
                bg_sink,
                bg_task,
                &rt_clone,
            );
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            spawn_round(bg_engine, sink, &rt_clone);
        });
    }

    pub async fn trigger(&self) -> crate::sync::model::SyncResult {
        self.sink.emit("sync-started", "");
        let result = self.engine.run_round().await;
        if self.engine.take_peer_names_dirty() {
            self.sink.emit("sync-peers-changed", "");
        }
        self.sink.emit(
            "sync-progress",
            &serde_json::to_string(&result).unwrap_or_default(),
        );
        result
    }

    pub fn notify_local_change(&self) {
        let enabled = self.settings.read().map(|s| s.enabled).unwrap_or(false);
        if !enabled {
            return;
        }
        let debounce_ms = self.settings.read().map(|s| s.debounce_ms).unwrap_or(1500);
        if let Ok(mut guard) = self.debounce_task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
        if let Ok(mut guard) = self.last_change.lock() {
            *guard = Some(std::time::Instant::now());
        }
        let engine = self.engine.clone();
        let sink = self.sink.clone();
        let rt_clone = self.rt.clone();
        let handle = self.rt.spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(debounce_ms)).await;
            spawn_round(engine, sink, &rt_clone);
        });
        if let Ok(mut guard) = self.debounce_task.lock() {
            *guard = Some(handle);
        }
    }

    fn abort_accept_task(&self) {
        if let Ok(mut slot) = self.accept_task.lock() {
            if let Some(handle) = slot.take() {
                handle.abort();
            }
        }
    }

    fn stop_loops(&self) {
        self.abort_accept_task();
        let transport = self.transport.clone();
        self.rt.spawn(async move {
            transport.stop().await;
        });
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        let was_enabled = {
            let mut s = self.settings.write().map_err(|e| e.to_string())?;
            let prev = s.enabled;
            s.enabled = enabled;
            prev
        };
        save_settings(&self.settings_path, &self.settings, &self.custom_device_name)?;
        if enabled && !was_enabled {
            self.start_runtime();
        } else if !enabled && was_enabled {
            if let Ok(mut guard) = self.debounce_task.lock() {
                if let Some(handle) = guard.take() {
                    handle.abort();
                }
            }
            if let Ok(mut guard) = self.background_task.lock() {
                if let Some(handle) = guard.take() {
                    handle.abort();
                }
            }
            self.stop_loops();
            self.diag
                .log(SyncPhase::Idle, "info", "同步总开关已关闭，停止所有局域网收发");
        }
        Ok(())
    }

    pub fn get_settings(&self) -> SyncSettings {
        self.settings.read().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn update_debounce(&self, ms: u64) -> Result<(), String> {
        {
            let mut s = self.settings.write().map_err(|e| e.to_string())?;
            s.debounce_ms = ms;
        }
        save_settings(&self.settings_path, &self.settings, &self.custom_device_name)
    }

    pub fn generate_code(&self) -> String {
        let code = generate_pair_code();
        if let Ok(mut slot) = self.pending_pair.lock() {
            *slot = Some((
                code.clone(),
                std::time::Instant::now() + std::time::Duration::from_secs(180),
            ));
        }
        self.diag.log(
            SyncPhase::Connect,
            "info",
            "已生成 6 位配对码（3 分钟内有效），等待另一台设备输入配对",
        );
        code
    }

    pub async fn pair(&self, code: &str, _peer_id: Option<&str>) -> Result<String, String> {
        let trimmed = code.trim();
        if !is_valid_pair_code(trimmed) {
            return Err("请输入另一台设备生成的 6 位数字配对码".into());
        }
        let local_id = self
            .engine
            .settings_local_id_blocking()
            .map_err(|e| e.to_string())?;

        let mut last_err = String::from(
            "未发现对端设备：请确认两台设备都在同一 WiFi、已开启同步，且另一台设备已点击「生成配对码」",
        );
        for attempt in 0..3 {
            let peers = self.transport.discover().await.map_err(|e| e.to_string())?;
            let candidates: Vec<Peer> = peers
                .into_iter()
                .filter(|p| p.device_id != local_id && !p.device_id.is_empty())
                .collect();

            if !candidates.is_empty() {
                for peer in candidates {
                    let tcp = TcpConnector {
                        local_device_id: local_id.clone(),
                    };
                    let raw = match tokio::time::timeout(
                        std::time::Duration::from_secs(5),
                        Connector::connect(&tcp, &peer),
                    )
                    .await
                    {
                        Ok(Ok(ch)) => ch,
                        _ => continue,
                    };
                    let pair_psk = derive_pair_psk(trimmed, &local_id, &peer.device_id);
                    let mut secure = SecureChannel::wrap(raw, pair_psk, peer.device_id.clone());
                    let res = self.engine.run_round_on_channel(&mut secure, &peer).await;
                    match res {
                        crate::sync::model::SyncResult::Completed { .. }
                        | crate::sync::model::SyncResult::UpToDate => {
                            self.pairings
                                .auto_pair(&local_id, &peer.device_id)
                                .map_err(|e| e.to_string())?;
                            if let Some((pid, pname)) = self.engine.take_last_hello_peer_name() {
                                if pid == peer.device_id {
                                    let _ = self.pairings.record_peer_name(&pid, &pname);
                                }
                            }
                            self.diag.log(
                                SyncPhase::Connect,
                                "info",
                                format!("配对成功：已永久信任设备 {}，并完成首轮同步", peer.device_id),
                            );
                            self.sink.emit("sync-peers-changed", "");
                            self.sink.emit(
                                "sync-progress",
                                &serde_json::to_string(&res).unwrap_or_default(),
                            );
                            return Ok(peer.device_id);
                        }
                        _ => {
                            last_err =
                                "配对码不匹配或对方未开启配对：请核对另一台设备上的 6 位配对码（3 分钟有效）"
                                    .into();
                        }
                    }
                }
            }
            if attempt < 2 {
                tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
            }
        }
        Err(last_err)
    }

    pub fn untrust_device(&self, peer_id: &str) -> Result<(), String> {
        self.pairings
            .untrust_device(peer_id)
            .map_err(|e| e.to_string())?;
        self.diag.log(
            SyncPhase::Connect,
            "info",
            format!("已移出信任设备 {peer_id}"),
        );
        self.sink.emit("sync-peers-changed", "");
        Ok(())
    }

    pub fn is_paired(&self) -> bool {
        !self.pairings.trusted_devices().is_empty()
    }

    pub fn trusted_devices(&self) -> Vec<String> {
        self.pairings.trusted_devices()
    }

    pub fn trusted_device_infos(&self) -> Vec<TrustedDeviceInfo> {
        self.pairings.trusted_device_infos()
    }

    pub fn rename_peer(&self, peer_id: &str, alias: &str) -> Result<(), String> {
        self.pairings
            .set_peer_alias(peer_id, alias)
            .map_err(|e| e.to_string())?;
        self.sink.emit("sync-peers-changed", "");
        Ok(())
    }

    pub fn recent_logs(&self, n: usize) -> Vec<crate::sync::diag::DiagEntry> {
        self.diag.recent(n)
    }

    pub fn device_id(&self) -> String {
        self.engine.settings_local_id_blocking().unwrap_or_default()
    }

    pub fn device_name(&self) -> String {
        self.engine.local_device_name()
    }

    pub fn set_device_name(&self, name: &str) -> Result<String, String> {
        let trimmed: String = name.trim().chars().take(48).collect();
        let next_custom = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        };
        let resolved = next_custom
            .clone()
            .unwrap_or_else(|| detect_default_device_name(&self.sync_dir));
        if let Ok(mut guard) = self.custom_device_name.write() {
            *guard = next_custom;
        }
        self.engine.set_local_device_name(resolved.clone());
        save_settings(&self.settings_path, &self.settings, &self.custom_device_name)?;
        self.sink.emit("sync-peers-changed", "");
        Ok(resolved)
    }
}

fn spawn_round(engine: Arc<Engine>, sink: Arc<dyn SyncEventSink>, rt: &TokioHandle) {
    rt.spawn(async move {
        sink.emit("sync-started", "");
        let result = engine.run_round().await;
        if engine.take_peer_names_dirty() {
            sink.emit("sync-peers-changed", "");
        }
        sink.emit(
            "sync-progress",
            &serde_json::to_string(&result).unwrap_or_default(),
        );
    });
}

fn spawn_background_sync(
    engine: Arc<Engine>,
    settings: Arc<RwLock<SyncSettings>>,
    sink: Arc<dyn SyncEventSink>,
    task_slot: Arc<std::sync::Mutex<Option<JoinHandle<()>>>>,
    rt: &TokioHandle,
) {
    if let Ok(mut slot) = task_slot.lock() {
        if let Some(handle) = slot.take() {
            handle.abort();
        }
    }
    let rt_inner = rt.clone();
    let handle = rt.spawn(async move {
        loop {
            let enabled = settings.read().map(|s| s.enabled).unwrap_or(false);
            if !enabled {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            spawn_round(engine.clone(), sink.clone(), &rt_inner);
            tokio::time::sleep(std::time::Duration::from_secs(12)).await;
        }
    });
    if let Ok(mut slot) = task_slot.lock() {
        *slot = Some(handle);
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_accept_loop(
    engine: Arc<Engine>,
    transport: Arc<LanTransport>,
    pairings: PairingStore,
    pending_pair: Arc<std::sync::Mutex<Option<(String, std::time::Instant)>>>,
    diag: DiagLog,
    sink: Arc<dyn SyncEventSink>,
    accept_task: Arc<std::sync::Mutex<Option<JoinHandle<()>>>>,
    rt: &TokioHandle,
) {
    if let Ok(mut slot) = accept_task.lock() {
        if let Some(handle) = slot.take() {
            handle.abort();
        }
    }
    let handle = rt.spawn(async move {
        let local_id = engine.settings_local_id_blocking().unwrap_or_default();
        let acceptor = match TcpAcceptor::bind(17321).await {
            Ok(a) => a,
            Err(e) => {
                diag.log(SyncPhase::Connect, "error", format!("TCP 监听失败: {e}"));
                return;
            }
        };
        loop {
            let (channel, addr) = match acceptor.accept().await {
                Ok(v) => v,
                Err(_) => break,
            };
            let expected_peer = String::new();
            let hinted_peer = transport.peer_id_by_ip(addr.ip());

            let mut tagged_keys: Vec<(InboundKeyKind, [u8; 32])> = pairings
                .trusted_candidate_psks(&local_id, hinted_peer.as_deref())
                .into_iter()
                .map(|k| (InboundKeyKind::Trusted, k))
                .collect();

            let active_code: Option<String> = pending_pair.lock().ok().and_then(|mut guard| {
                if let Some((code, exp)) = guard.as_ref() {
                    if std::time::Instant::now() <= *exp {
                        return Some(code.clone());
                    }
                    *guard = None;
                }
                None
            });
            if let Some(code) = active_code {
                let mut pair_peer_ids = Vec::new();
                if let Some(id) = hinted_peer.as_ref() {
                    if id != &local_id {
                        pair_peer_ids.push(id.clone());
                    }
                }
                if let Ok(peers) = transport.discover().await {
                    for p in peers {
                        if p.device_id != local_id
                            && !p.device_id.is_empty()
                            && !pair_peer_ids.contains(&p.device_id)
                        {
                            pair_peer_ids.push(p.device_id);
                        }
                    }
                }
                for cand_id in pair_peer_ids {
                    let pair_psk = derive_pair_psk(&code, &local_id, &cand_id);
                    tagged_keys.push((InboundKeyKind::PairCode(cand_id), pair_psk));
                }
            }

            if tagged_keys.is_empty() {
                diag.log(
                    SyncPhase::Connect,
                    "warn",
                    format!("拒绝来自 {addr} 的未配对入站连接（本机无已配对设备且未开启配对码）"),
                );
                continue;
            }

            let paired_slot = Arc::new(std::sync::Mutex::new(None));
            let mut secure = MultiKeySecureChannel::wrap_tagged(
                channel,
                tagged_keys,
                Some(paired_slot.clone()),
            );
            sink.emit("sync-started", "");
            let result = engine
                .serve_incoming_checked(&mut secure, &expected_peer, Some(paired_slot.clone()))
                .await;
            sink.emit(
                "sync-progress",
                &serde_json::to_string(&result).unwrap_or_default(),
            );

            let paired_new = paired_slot.lock().ok().and_then(|g| g.clone()).is_some();
            if paired_new {
                if let Ok(mut guard) = pending_pair.lock() {
                    *guard = None;
                }
            }
            if paired_new || engine.take_peer_names_dirty() {
                sink.emit("sync-peers-changed", "");
            }
            diag.log(
                SyncPhase::Cleanup,
                "info",
                format!("入站会话({addr})结束: {result:?}"),
            );
        }
    });
    if let Ok(mut slot) = accept_task.lock() {
        *slot = Some(handle);
    }
}

fn load_settings(path: &std::path::Path) -> (Arc<RwLock<SyncSettings>>, Option<String>) {
    let loaded = std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<PersistedSyncSettings>(&b).ok());
    let (settings, custom_name) = match loaded {
        Some(p) => (
            SyncSettings {
                enabled: p.enabled,
                debounce_ms: p.debounce_ms,
                pair_code: None,
            },
            p.device_name
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
        ),
        None => (SyncSettings::default(), None),
    };
    (Arc::new(RwLock::new(settings)), custom_name)
}

fn save_settings(
    path: &std::path::Path,
    settings: &Arc<RwLock<SyncSettings>>,
    custom_device_name: &Arc<RwLock<Option<String>>>,
) -> Result<(), String> {
    let s = settings.read().map_err(|e| e.to_string())?;
    let device_name = custom_device_name.read().ok().and_then(|g| g.clone());
    let persisted = PersistedSyncSettings {
        enabled: s.enabled,
        debounce_ms: s.debounce_ms,
        trusted_pair_code_set: s.pair_code.is_some(),
        device_name,
    };
    let bytes = serde_json::to_vec_pretty(&persisted).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}
