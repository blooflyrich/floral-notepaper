//! Tauri 集成层：把同步三层架构接入应用层。
//!
//! 本文件是唯一同时依赖 tauri 与 sync/transport 的胶水层，
//! sync/transport/data 三层保持零 tauri 依赖，可独立单测。
//!
//! 触发策略（需求 2.1「同一 WiFi 下自动点对点同步」）：
//! - 两端启动后常驻 UDP 发现 + TCP 监听，自动发现唯一对端并自动建立信任（无需配对码）；
//! - 后台每 12s 一轮同步、本地笔记变更后去抖同步（桌面与手机一致）；
//! - 不引入账号/云服务，设备 ID 即本机身份，凭据全部落在各自私有目录。

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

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

/// 同步设置持久化结构（写入 config/sync 目录下的 sync-settings.json）。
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
    // Android 端 MainActivity 会在启动时把 Build.MANUFACTURER + Build.MODEL 写入此文件。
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

/// 同步运行时：持有引擎、设置、诊断日志与 acceptor，管理后台任务。
pub struct SyncRuntime {
    engine: Arc<Engine>,
    settings: Arc<RwLock<SyncSettings>>,
    pairings: PairingStore,
    transport: Arc<LanTransport>,
    diag: DiagLog,
    settings_path: std::path::PathBuf,
    sync_dir: std::path::PathBuf,
    /// 用户自定义的本机设备名（None 表示跟随系统自动探测名）。
    custom_device_name: Arc<RwLock<Option<String>>>,
    /// 被动 accept 任务句柄。abort 它会 drop TcpAcceptor、立即关闭监听端口。
    accept_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    /// 上次因本地变更触发同步的时间，用于去抖（避免连续保存触发多轮）。
    last_change: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    /// 去抖待触发任务句柄（新变更会 abort 上一个，重新计时）。
    debounce_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    /// 后台「周期同步」任务句柄，关闭总开关时一并中止。
    background_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    /// 首次配对临时 6 位配对码窗口（3 分钟有效，配对成功即消耗）。
    pending_pair: Arc<std::sync::Mutex<Option<(String, std::time::Instant)>>>,
    app: AppHandle,
}

impl SyncRuntime {
    pub fn new(app: AppHandle) -> Result<Self, String> {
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

        // TCP 监听端口固定（同一 WiFi 内直连），UDP 广播用它声明地址。
        const TCP_PORT: u16 = 17321;
        let transport = Arc::new(
            LanTransport::new(device_id.clone(), TCP_PORT, Some(pairings.clone()))
                .with_peer_hints(sync_dir.join("peer_hints.json")),
        );

        let diag = DiagLog::new(Some(sync_dir.join("diagnostics.log")));

        // v1.2.5 及更早版本要求两端手填同一个 6 位配对码，实测两端各填各的
        // （057620 / 420827）导致 PSK 不一致、每轮「密钥不匹配」。升级到自动
        // 配对时清掉这类旧凭据，由后台发现对端后自动重建，用户无需任何操作。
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

        // v1.2.7：同步正文直接读写 UI 使用的 notes/ + metadata.json，
        // 并持有 AppHandle 以便合并结果落盘后刷新笔记列表。
        let data_store = Arc::new(
            FsSyncStore::new(data_dir.clone(), store.config_dir().to_path_buf())
                .with_app(app.clone()),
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
            app,
        })
    }

    /// App 启动时调用。总开关开启则启动发现循环、被动 accept 循环、自动信任与周期同步。
    pub fn start(&self) {
        let enabled = self.settings.read().map(|s| s.enabled).unwrap_or(true);
        if enabled {
            self.start_runtime();
        }
    }

    /// 在 Tokio 运行时中启动局域网收发。
    ///
    /// 关键：UdpDiscovery::start_loops() 虽然是同步签名，内部却调用
    /// tokio::net::UdpSocket::from_std() 与 tokio::spawn()，必须在 reactor
    /// 上下文中执行。Tauri 的 setup 回调是同步上下文，直接调用会 panic
    /// ("there is no reactor running")，Android 上表现为启动即闪退。
    /// 用 oneshot 保证 UDP 发现就绪后才启动 TCP 监听与首轮同步。
    fn start_runtime(&self) {
        let transport = self.transport.clone();
        let diag = self.diag.clone();
        let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
        tauri::async_runtime::spawn(async move {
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
        let accept_app = self.app.clone();
        let app = self.app.clone();
        let bg_engine = self.engine.clone();
        let bg_settings = self.settings.clone();
        let bg_app = self.app.clone();
        let bg_task = self.background_task.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ready_rx.await;
            spawn_accept_loop(
                engine,
                accept_transport,
                pairings,
                pending_pair,
                diag,
                accept_app,
                accept_task,
            );
            spawn_background_sync(
                bg_engine.clone(),
                bg_settings,
                bg_app.clone(),
                bg_task,
            );
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            spawn_round(bg_engine, app);
        });
    }

    /// 手动触发一轮同步并**返回真实结果**（前端据此显示成功/失败，不再是空转）。
    pub async fn trigger(&self) -> crate::sync::model::SyncResult {
        let _ = self.app.emit("sync-started", ());
        let result = self.engine.run_round().await;
        if self.engine.take_peer_names_dirty() {
            let _ = self.app.emit("sync-peers-changed", ());
        }
        let _ = self
            .app
            .emit("sync-progress", serde_json::to_string(&result).unwrap_or_default());
        result
    }

    /// 本地笔记发生变更时调用：总开关开启则去抖后自动触发一轮同步。
    /// 连续保存会取消上一个待触发任务并重新计时，避免频繁同步。桌面与手机一致。
    pub fn notify_local_change(&self) {
        let enabled = self.settings.read().map(|s| s.enabled).unwrap_or(false);
        if !enabled {
            return;
        }
        let debounce_ms = self.settings.read().map(|s| s.debounce_ms).unwrap_or(1500);
        // 取消上一个待触发的去抖任务。
        if let Ok(mut guard) = self.debounce_task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
        if let Ok(mut guard) = self.last_change.lock() {
            *guard = Some(std::time::Instant::now());
        }
        let engine = self.engine.clone();
        let app = self.app.clone();
        let handle = tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(debounce_ms)).await;
            spawn_round(engine, app);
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
        // 中止 accept 任务 → drop TcpAcceptor → 监听端口立即关闭，不再接受任何连接。
        self.abort_accept_task();
        let transport = self.transport.clone();
        tauri::async_runtime::spawn(async move {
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
            // 关闭后完全不广播、不监听、不连接：取消去抖与后台周期任务 + 停循环。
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
            self.diag.log(SyncPhase::Idle, "info", "同步总开关已关闭，停止所有局域网收发");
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

    /// 生成一次性 6 位配对码（3 分钟内有效），供另一台新设备输入完成首次配对。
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

    /// 使用另一台设备生成的 6 位配对码完成首次认证配对：
    /// 逐一尝试当前局域网内发现的设备，只有持有相同 6 位配对码的设备才能通过
    /// ChaCha20-Poly1305 认证并将彼此永久写入信任列表；之后自动无缝同步，无需再输码。
    pub async fn pair(&self, code: &str, _peer_id: Option<&str>) -> Result<String, String> {
        let trimmed = code.trim();
        if !is_valid_pair_code(trimmed) {
            return Err("请输入另一台设备生成的 6 位数字配对码".into());
        }
        let local_id = self
            .engine
            .settings_local_id_blocking()
            .map_err(|e| e.to_string())?;

        // 发现局域网内所有非本机候选设备（支持办公室同时存在多台陌生设备，靠 6 位码精准匹配）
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
                            let _ = self.app.emit("sync-peers-changed", ());
                            let _ = self.app.emit(
                                "sync-progress",
                                serde_json::to_string(&res).unwrap_or_default(),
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

    /// 移出指定已配对设备（之后不再自动与其同步）。
    pub fn untrust_device(&self, peer_id: &str) -> Result<(), String> {
        self.pairings
            .untrust_device(peer_id)
            .map_err(|e| e.to_string())?;
        self.diag.log(
            SyncPhase::Connect,
            "info",
            format!("已移出信任设备 {peer_id}"),
        );
        let _ = self.app.emit("sync-peers-changed", ());
        Ok(())
    }

    pub fn is_paired(&self) -> bool {
        !self.pairings.trusted_devices().is_empty()
    }

    /// 已信任设备 ID（诊断报告用）。
    pub fn trusted_devices(&self) -> Vec<String> {
        self.pairings.trusted_devices()
    }

    /// 已信任设备摘要（含自动上报设备名与自定义备注名）。
    pub fn trusted_device_infos(&self) -> Vec<TrustedDeviceInfo> {
        self.pairings.trusted_device_infos()
    }

    /// 为指定已配对设备设置本地备注名（传空字符串则清除备注，恢复显示对端上报设备名）。
    pub fn rename_peer(&self, peer_id: &str, alias: &str) -> Result<(), String> {
        self.pairings
            .set_peer_alias(peer_id, alias)
            .map_err(|e| e.to_string())?;
        let _ = self.app.emit("sync-peers-changed", ());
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

    /// 更新本机设备显示名（传空串恢复系统自动探测机型/主机名）；下次同步握手自动通知对端。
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
        let _ = self.app.emit("sync-peers-changed", ());
        Ok(resolved)
    }
}

/// 在 Tokio 运行时中跑一轮主动同步（所有触发入口共用）。
fn spawn_round(engine: Arc<Engine>, app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let _ = app.emit("sync-started", ());
        let result = engine.run_round().await;
        if engine.take_peer_names_dirty() {
            let _ = app.emit("sync-peers-changed", ());
        }
        let _ = app.emit("sync-progress", serde_json::to_string(&result).unwrap_or_default());
    });
}

/// 后台周期同步循环：每 12s 与「已配对信任列表」中的在线设备自动同步。
/// 不再自动信任陌生设备，首次添加新设备需通过 6 位配对码认证一次。
fn spawn_background_sync(
    engine: Arc<Engine>,
    settings: Arc<RwLock<SyncSettings>>,
    app: AppHandle,
    task_slot: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
) {
    if let Ok(mut slot) = task_slot.lock() {
        if let Some(handle) = slot.take() {
            handle.abort();
        }
    }
    let handle = tauri::async_runtime::spawn(async move {
        loop {
            let enabled = settings.read().map(|s| s.enabled).unwrap_or(false);
            if !enabled {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            spawn_round(engine.clone(), app.clone());
            tokio::time::sleep(std::time::Duration::from_secs(12)).await;
        }
    });
    if let Ok(mut slot) = task_slot.lock() {
        *slot = Some(handle);
    }
}

/// 启动被动 TCP 监听循环。与 self 解耦，便于在 runtime 就绪后统一调度。
fn spawn_accept_loop(
    engine: Arc<Engine>,
    transport: Arc<LanTransport>,
    pairings: PairingStore,
    pending_pair: Arc<std::sync::Mutex<Option<(String, std::time::Instant)>>>,
    diag: DiagLog,
    app: AppHandle,
    accept_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
) {
    // 若已有 accept 任务，先中止（重开总开关时避免重复监听）。
    if let Ok(mut slot) = accept_task.lock() {
        if let Some(handle) = slot.take() {
            handle.abort();
        }
    }
    let handle = tauri::async_runtime::spawn(async move {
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

            // 1) 仅从「已信任设备」收集常规同步密钥
            let mut tagged_keys: Vec<(InboundKeyKind, [u8; 32])> = pairings
                .trusted_candidate_psks(&local_id, hinted_peer.as_deref())
                .into_iter()
                .map(|k| (InboundKeyKind::Trusted, k))
                .collect();

            // 2) 若当前处于「等待新设备输入 6 位配对码」有效窗口，附带一次性配对密钥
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
            let mut secure =
                MultiKeySecureChannel::wrap_tagged(channel, tagged_keys, Some(paired_slot.clone()));
            let _ = app.emit("sync-started", ());
            let result = engine
                .serve_incoming_checked(&mut secure, &expected_peer, Some(paired_slot.clone()))
                .await;
            let _ = app.emit(
                "sync-progress",
                serde_json::to_string(&result).unwrap_or_default(),
            );

            // 若本轮通过 6 位配对码成功信任了新设备，立即消费该配对码并通知前端刷新
            let paired_new = paired_slot.lock().ok().and_then(|g| g.clone()).is_some();
            if paired_new {
                if let Ok(mut guard) = pending_pair.lock() {
                    *guard = None;
                }
            }
            if paired_new || engine.take_peer_names_dirty() {
                let _ = app.emit("sync-peers-changed", ());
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
