//! Tauri 集成层：把同步三层架构接入应用层。
//!
//! 本文件是唯一同时依赖 tauri 与 sync/transport 的胶水层，
//! sync/transport/data 三层保持零 tauri 依赖，可独立单测。
//!
//! 触发策略（需求 2.1）：
//! - 桌面端：启动后、新设备上线、本地笔记变更后去抖、网络变化时触发；
//! - 移动端：仅打开 App 时同步一次（不常驻后台、不请求常驻权限）。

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
        let transport = Arc::new(LanTransport::new(
            device_id.clone(),
            TCP_PORT,
            Some(pairings.clone()),
        ));

        let diag = DiagLog::new(Some(sync_dir.join("diagnostics.log")));

        // v1.2.3 及更早版本要求手填「对方设备 ID」，实测会被填成 6 位配对码，
        // 使信任列表与 PSK 全部配错、每轮同步都「未通过配对校验」。升级后自动
        // 清掉这类坏记录，让界面回到「未配对」，引导两端用同一个新码重新配对。
        if pairings.has_legacy_invalid_trust() {
            let bad = pairings.trusted_devices().join(", ");
            match pairings.reset() {
                Ok(()) => diag.log(
                    SyncPhase::Connect,
                    "warn",
                    format!(
                        "检测到旧版错误配对记录（{bad}），已自动清除；请在两端用同一个配对码重新配对"
                    ),
                ),
                Err(e) => diag.log(
                    SyncPhase::Connect,
                    "warn",
                    format!("清除旧配对记录失败: {e}"),
                ),
            }
        }

        let data_store = Arc::new(FsSyncStore::new(data_dir.clone()));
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
            app,
        })
    }

    /// App 启动时调用。总开关开启则启动发现循环与被动 accept 循环，并触发首轮同步。
    pub fn start(&self) {
        let enabled = self.settings.read().map(|s| s.enabled).unwrap_or(true);
        if enabled {
            self.start_runtime();
        }
        // 移动端策略：仅打开 App 时同步一次，不常驻后台（此处 start 只在 App 打开时调用一次）。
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
        let pairings = self.pairings.clone();
        let diag = self.diag.clone();
        let accept_task = self.accept_task.clone();
        let round_engine = self.engine.clone();
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ready_rx.await;
            spawn_accept_loop(engine, pairings, diag, accept_task);
            spawn_round(round_engine, app);
        });
    }

    /// 触发一轮主动同步（去抖由前端调用节奏控制，引擎并发锁负责防重）。
    pub fn trigger(&self) {
        spawn_round(self.engine.clone(), self.app.clone());
    }

    /// 本地笔记发生变更时调用：总开关开启则去抖后自动触发一轮同步。
    /// 连续保存会取消上一个待触发任务并重新计时，避免频繁同步。
    /// 移动端策略：仅打开 App 时同步一次，故移动端忽略变更通知（由前端不调用或关闭开关控制）。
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
        {
            let mut s = self.settings.write().map_err(|e| e.to_string())?;
            s.enabled = enabled;
        }
        save_settings(&self.settings_path, &self.settings)?;
        if enabled {
            self.start_runtime();
        } else {
            // 关闭后完全不广播、不监听、不连接：取消待触发的去抖任务 + 停循环。
            if let Ok(mut guard) = self.debounce_task.lock() {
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

    /// 用 6 位配对码建立配对。
    ///
    /// 关键：PSK 由「配对码 + 两端真实 device_id」派生，信任列表也按真实 ID 校验。
    /// 旧版要求用户手抄 36 位对方 UUID，实测会被填成配对码本身，导致两端 PSK
    /// 不同、信任列表里存的是 6 位数字，每轮同步都「未通过配对校验」。现在改为
    /// 自动从局域网发现取对端真实 ID，用户只需在两端输入同一个码。
    ///
    /// `peer_id` 仅保留作高级/兼容用途；若为空、等于本机 ID 或看起来是 6 位配对码，
    /// 一律忽略并走自动发现，避免错误值再次污染配对凭据。
    pub async fn pair(&self, code: &str, peer_id: Option<&str>) -> Result<String, String> {
        if !is_valid_pair_code(code) {
            return Err("配对码必须是 6 位数字".into());
        }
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

        // 显式重新配对：先清掉可能配错的旧凭据。否则旧 PSK 会让 PairingStore::pair
        // 以「配对码与已配对网络不一致」拒绝，用户无法从错误状态恢复。
        self.pairings.reset().map_err(|e| e.to_string())?;
        self.pairings
            .pair(code, &local_id, &peer)
            .map_err(|e| e.to_string())?;

        {
            let mut s = self.settings.write().map_err(|e| e.to_string())?;
            s.pair_code = Some(code.to_string());
        }
        save_settings(&self.settings_path, &self.settings)?;
        self.diag.log(
            SyncPhase::Connect,
            "info",
            format!(
                "配对完成：配对码 {code}，对端真实设备 {}（两端需使用同一个码）",
                peer.device_id
            ),
        );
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

/// 启动被动 TCP 监听循环。与 self 解耦，便于在 runtime 就绪后统一调度。
fn spawn_accept_loop(
    engine: Arc<Engine>,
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
            // 用已配对的 PSK 包装为加密通道（未配对时保持明文）。
            // 加密本身提供密钥认证；设备身份由 Envelope Hello + 信任列表校验。
            let expected_peer = String::new(); // 被动端从 Hello 帧读取对端真实 ID
            let result = if let Some(psk) = pairings.psk() {
                let mut secure =
                    crate::transport::pairing::SecureChannel::wrap(channel, psk, expected_peer.clone());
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
