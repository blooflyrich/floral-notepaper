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
    discovery::{select_unique_peer, Discovery},
    lan::LanTransport,
    pairing::{generate_pair_code, is_valid_pair_code, PairingStore},
    peer::Peer,
    tcp::TcpAcceptor,
};

type Engine = SyncEngine<FsSyncStore, LanTransport>;

/// 同步设置持久化结构（写入 config 目录下的 sync-settings.json）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedSyncSettings {
    pub enabled: bool,
    pub debounce_ms: u64,
    #[serde(default)]
    pub trusted_pair_code_set: bool,
}

/// 同步运行时：持有引擎、设置、诊断日志与 acceptor，管理后台任务。
pub struct SyncRuntime {
    engine: Arc<Engine>,
    settings: Arc<RwLock<SyncSettings>>,
    pairings: PairingStore,
    transport: Arc<LanTransport>,
    diag: DiagLog,
    settings_path: std::path::PathBuf,
    /// 被动 accept 任务句柄。abort 它会 drop TcpAcceptor、立即关闭监听端口。
    accept_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    /// 上次因本地变更触发同步的时间，用于去抖（避免连续保存触发多轮）。
    last_change: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    /// 去抖待触发任务句柄（新变更会 abort 上一个，重新计时）。
    debounce_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    /// 后台「自动信任 + 周期同步」任务句柄，关闭总开关时一并中止。
    background_task: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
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
        let settings = load_settings(&settings_path);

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
        let engine = Arc::new(SyncEngine::new(
            data_store,
            transport.clone(),
            Some(pairings.clone()),
            diag.clone(),
            settings.clone(),
            device_id.clone(),
        ));

        Ok(Self {
            engine,
            settings,
            pairings,
            transport,
            diag,
            settings_path,
            accept_task: Arc::new(std::sync::Mutex::new(None)),
            last_change: Arc::new(std::sync::Mutex::new(None)),
            debounce_task: Arc::new(std::sync::Mutex::new(None)),
            background_task: Arc::new(std::sync::Mutex::new(None)),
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
        let app = self.app.clone();
        let bg_engine = self.engine.clone();
        let bg_transport = self.transport.clone();
        let bg_pairings = self.pairings.clone();
        let bg_settings = self.settings.clone();
        let bg_diag = self.diag.clone();
        let bg_app = self.app.clone();
        let bg_task = self.background_task.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ready_rx.await;
            spawn_accept_loop(engine, accept_transport, pairings, diag, accept_task);
            spawn_background_sync(
                bg_engine.clone(),
                bg_transport,
                bg_pairings,
                bg_settings,
                bg_diag,
                bg_app.clone(),
                bg_task,
            );
            // 首轮稍等：两端需要几秒互相发现并写入自动信任凭据，避免第一帧
            // 出现「一端已加密、另一端仍明文」的窗口期。周期轮次会持续重跑。
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            spawn_round(bg_engine, app);
        });
    }

    /// 手动触发一轮同步并**返回真实结果**（前端据此显示成功/失败，不再是空转）。
    pub async fn trigger(&self) -> crate::sync::model::SyncResult {
        self.engine.run_round().await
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
        save_settings(&self.settings_path, &self.settings)?;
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
        save_settings(&self.settings_path, &self.settings)
    }

    /// 生成一次性配对码（6 位），前端展示给用户在另一台设备输入。
    pub fn generate_code(&self) -> String {
        generate_pair_code()
    }

    /// 兼容旧版「配对」命令：忽略配对码，立即发现唯一对端并自动建立信任。
    ///
    /// 正常流程下后台任务每轮都会自动完成这一步；此命令只在用户手动点
    /// 「立即连接」时用，返回实际连上的对端真实 ID。
    pub async fn pair(&self, _code: &str, peer_id: Option<&str>) -> Result<String, String> {
        let local_id = self
            .engine
            .settings_local_id_blocking()
            .map_err(|e| e.to_string())?;

        let manual = peer_id
            .map(str::trim)
            .filter(|v| !v.is_empty() && *v != local_id && !is_valid_pair_code(v));
        let peer = match manual {
            Some(id) => Peer::new(id, "0.0.0.0", 0),
            None => self.discover_pair_peer(&local_id).await?,
        };

        self.pairings
            .auto_pair(&local_id, &peer.device_id)
            .map_err(|e| e.to_string())?;
        self.diag.log(
            SyncPhase::Connect,
            "info",
            format!("已自动连接设备 {}（无需配对码）", peer.device_id),
        );
        let _ = self.app.emit("sync-peers-changed", ());
        Ok(peer.device_id)
    }

    /// 局域网发现取唯一对端。UDP 广播间隔 2s，给几次短重试，避免刚打开 App 就点配对。
    async fn discover_pair_peer(&self, local_id: &str) -> Result<Peer, String> {
        for attempt in 0..3 {
            let peers = self.transport.discover().await.map_err(|e| e.to_string())?;
            match select_unique_peer(peers, local_id) {
                Ok(peer) => return Ok(peer),
                Err(reason) if attempt == 2 || reason.contains("台设备") => return Err(reason),
                Err(_) => {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                }
            }
        }
        Err("未发现对端".into())
    }

    pub fn is_paired(&self) -> bool {
        self.pairings.psk().is_some()
    }

    /// 已信任设备 ID（诊断报告用）。
    pub fn trusted_devices(&self) -> Vec<String> {
        self.pairings.trusted_devices()
    }

    pub fn recent_logs(&self, n: usize) -> Vec<crate::sync::diag::DiagEntry> {
        self.diag.recent(n)
    }

    pub fn device_id(&self) -> String {
        self.engine.settings_local_id_blocking().unwrap_or_default()
    }
}

/// 在 Tokio 运行时中跑一轮主动同步（所有触发入口共用）。
fn spawn_round(engine: Arc<Engine>, app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let result = engine.run_round().await;
        let _ = app.emit("sync-progress", serde_json::to_string(&result).unwrap_or_default());
    });
}

/// 后台「自动信任 + 周期同步」循环：两端打开 App 即互相发现、自动写入凭据，
/// 之后每 12s 主动同步一轮。总开关关闭时循环自行退出。
///
/// 这就是「无感同步」的全部用户可见流程——没有任何账号、配对码或手动步骤。
/// 两台设备各自执行 `auto_pair(本机ID, 对端ID)`，ID 排序后派生出同一个 PSK。
fn spawn_background_sync(
    engine: Arc<Engine>,
    transport: Arc<LanTransport>,
    pairings: PairingStore,
    settings: Arc<RwLock<SyncSettings>>,
    diag: DiagLog,
    app: AppHandle,
    task_slot: Arc<std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
) {
    if let Ok(mut slot) = task_slot.lock() {
        if let Some(handle) = slot.take() {
            handle.abort();
        }
    }
    let handle = tauri::async_runtime::spawn(async move {
        let local_id = engine.settings_local_id_blocking().unwrap_or_default();
        loop {
            let enabled = settings.read().map(|s| s.enabled).unwrap_or(false);
            if !enabled {
                break;
            }
            // UDP 广播间隔 2s，给两端互相发现与写盘留出时间，避免首帧
            // 「一端已加密、另一端仍明文」的窗口期。
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            match transport.discover().await {
                Ok(peers) => {
                    if let Ok(peer) = select_unique_peer(peers, &local_id) {
                        if !pairings.is_auto_paired() || !pairings.is_trusted(&peer.device_id) {
                            match pairings.auto_pair(&local_id, &peer.device_id) {
                                Ok(_) => {
                                    diag.log(
                                        SyncPhase::Connect,
                                        "info",
                                        format!("已自动连接设备 {}（无需配对码）", peer.device_id),
                                    );
                                    let _ = app.emit("sync-peers-changed", ());
                                }
                                Err(e) => diag.log(
                                    SyncPhase::Connect,
                                    "warn",
                                    format!("自动建立连接失败: {e}"),
                                ),
                            }
                        }
                    }
                    // 0 台或多台设备时静默等待下一轮，不打扰用户。
                }
                Err(e) => diag.log(
                    SyncPhase::Connect,
                    "warn",
                    format!("发现对端失败: {e}"),
                ),
            }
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
    diag: DiagLog,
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
            let (mut channel, addr) = match acceptor.accept().await {
                Ok(v) => v,
                Err(_) => break,
            };
            // 按来源 IP 命中的对端 ID + 全部已信任设备推导候选 PSK：
            // 既支持新装办公室 PC 首次直连，也支持手机从办公室回到家后立刻响应家里 PC 入站，
            // 无需等待本机下一轮 UDP 刷新即可首帧通过 AEAD 认证。
            let expected_peer = String::new(); // 被动端从 Hello 帧读取对端真实 ID
            let hinted_peer = transport.peer_id_by_ip(addr.ip());
            let candidates = pairings.candidate_psks(&local_id, hinted_peer.as_deref());
            let result = if !candidates.is_empty() {
                let mut secure =
                    crate::transport::pairing::MultiKeySecureChannel::wrap(channel, candidates);
                engine.serve_incoming(&mut secure, &expected_peer).await
            } else {
                engine.serve_incoming(&mut channel, &expected_peer).await
            };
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

fn load_settings(path: &std::path::Path) -> Arc<RwLock<SyncSettings>> {
    let loaded = std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<PersistedSyncSettings>(&b).ok());
    let settings = match loaded {
        Some(p) => SyncSettings {
            enabled: p.enabled,
            debounce_ms: p.debounce_ms,
            pair_code: None,
        },
        None => SyncSettings::default(),
    };
    Arc::new(RwLock::new(settings))
}

fn save_settings(
    path: &std::path::Path,
    settings: &Arc<RwLock<SyncSettings>>,
) -> Result<(), String> {
    let s = settings.read().map_err(|e| e.to_string())?;
    let persisted = PersistedSyncSettings {
        enabled: s.enabled,
        debounce_ms: s.debounce_ms,
        trusted_pair_code_set: s.pair_code.is_some(),
    };
    let bytes = serde_json::to_vec_pretty(&persisted).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}
