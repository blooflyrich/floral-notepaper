//! M5 端到端双引擎联调（需求 6 验收标准）。
//!
//! 用一对内存全双工字节通道把两个【真实的】SyncEngine 连接起来：
//! 一台作为主动端跑 run_round()，另一台作为被动端跑 serve_incoming()。
//! 两端各有独立的内存数据源（模拟各自磁盘），完全走真实协议状态机、
//! 真实三方合并、真实写保护与墓碑逻辑——只是把 TCP 换成了内存管道。
//!
//! 覆盖验收标准：
//! - 双向自动同步收敛（两端各自新增 → 最终一致）
//! - 重复同步幂等（再跑一轮不产生额外写入/冲突）
//! - 删除不复活（一端删 → 另一端删，且不再回来）
//! - 同笔记不同段落自动合并 / 同段落冲突保留双方
//! - 同步总开关关闭 → Disabled，完全不联网

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, RwLock};

use async_trait::async_trait;
use tokio::sync::mpsc;

use floral_notepaper_lib::data::hash::content_hash;
use floral_notepaper_lib::data::model::{DocState, SyncState};
use floral_notepaper_lib::data::state::{apply_local_change, mark_deleted};
use floral_notepaper_lib::sync::diag::DiagLog;
use floral_notepaper_lib::sync::engine::SyncEngine;
use floral_notepaper_lib::sync::error::SyncError;
use floral_notepaper_lib::sync::model::{SyncResult, SyncSettings};
use floral_notepaper_lib::sync::store::SyncDataStore;
use floral_notepaper_lib::transport::channel::Channel;
use floral_notepaper_lib::transport::discovery::{Connector, Discovery};
use floral_notepaper_lib::transport::error::TransportError;
use floral_notepaper_lib::transport::pairing::{derive_psk, PairingStore};
use floral_notepaper_lib::transport::peer::Peer;

// ==================== 内存全双工通道 ====================

/// 一条内存全双工字节通道，实现传输层的 Channel trait（只搬字节，不解析语义）。
struct MemChannel {
    tx: mpsc::UnboundedSender<Vec<u8>>,
    rx: mpsc::UnboundedReceiver<Vec<u8>>,
}

#[async_trait]
impl Channel for MemChannel {
    async fn send(&mut self, bytes: &[u8]) -> Result<(), TransportError> {
        self.tx
            .send(bytes.to_vec())
            .map_err(|_| TransportError::new("mempipe", "对端已关闭"))
    }
    async fn recv(&mut self) -> Result<Vec<u8>, TransportError> {
        self.rx
            .recv()
            .await
            .ok_or_else(|| TransportError::new("mempipe", "通道已关闭"))
    }
}

fn mem_channel_pair() -> (MemChannel, MemChannel) {
    let (tx_ab, rx_ab) = mpsc::unbounded_channel();
    let (tx_ba, rx_ba) = mpsc::unbounded_channel();
    (
        MemChannel { tx: tx_ab, rx: rx_ba }, // A 端：发往 B，收自 B
        MemChannel { tx: tx_ba, rx: rx_ab }, // B 端：发往 A，收自 A
    )
}

// ==================== 内存数据源 ====================

struct MemInner {
    state: SyncState,
    notes: BTreeMap<String, String>,
    bases: BTreeMap<String, String>,
    conflicts: Vec<(String, String)>, // (doc_id, content)
}

/// 每台设备独立的内存数据源，实现编排层依赖的 SyncDataStore。
struct MemStore {
    inner: Arc<StdMutex<MemInner>>,
    clock: AtomicI64,
}

impl MemStore {
    fn new(device_id: &str) -> Self {
        Self {
            inner: Arc::new(StdMutex::new(MemInner {
                state: SyncState::new(device_id.into()),
                notes: BTreeMap::new(),
                bases: BTreeMap::new(),
                conflicts: Vec::new(),
            })),
            clock: AtomicI64::new(1_000),
        }
    }

    /// 模拟一次本地笔记新增/修改（走真实 apply_local_change 语义）。
    fn local_write(&self, doc_id: &str, content: &str) {
        let mut g = self.inner.lock().unwrap();
        let h = content_hash(content);
        apply_local_change(&mut g.state, doc_id, &h, self.clock.load(Ordering::SeqCst));
        g.notes.insert(doc_id.into(), content.into());
        if !g.bases.contains_key(doc_id) {
            g.bases.insert(doc_id.into(), content.into());
        }
        self.clock.fetch_add(1, Ordering::SeqCst);
    }

    /// 模拟一次本地删除（物理文件移除 + 状态表置墓碑）。
    fn local_delete(&self, doc_id: &str) {
        let mut g = self.inner.lock().unwrap();
        let h = g
            .state
            .docs
            .get(doc_id)
            .map(|d| d.content_hash.clone())
            .unwrap_or_default();
        let clock = g.state.watermarks.get(&g.state.device_id.clone()).copied().unwrap_or(0) + 1;
        mark_deleted(&mut g.state, doc_id, self.clock.load(Ordering::SeqCst), clock, &h);
        g.notes.remove(doc_id);
        self.clock.fetch_add(1, Ordering::SeqCst);
    }

    fn note(&self, doc_id: &str) -> Option<String> {
        self.inner.lock().unwrap().notes.get(doc_id).cloned()
    }

    fn conflict_count(&self) -> usize {
        self.inner.lock().unwrap().conflicts.len()
    }

    fn conflicts(&self) -> Vec<(String, String)> {
        self.inner.lock().unwrap().conflicts.clone()
    }

    fn doc(&self, doc_id: &str) -> Option<DocState> {
        self.inner.lock().unwrap().state.docs.get(doc_id).cloned()
    }
}

#[async_trait]
impl SyncDataStore for MemStore {
    async fn load_state(&self) -> Result<SyncState, SyncError> {
        Ok(self.inner.lock().unwrap().state.clone())
    }
    async fn save_state(&self, state: &SyncState) -> Result<(), SyncError> {
        self.inner.lock().unwrap().state = state.clone();
        Ok(())
    }
    async fn disk_doc_ids(&self) -> Result<BTreeSet<String>, SyncError> {
        Ok(self.inner.lock().unwrap().notes.keys().cloned().collect())
    }
    async fn load_note(&self, doc_id: &str) -> Result<Option<String>, SyncError> {
        Ok(self.note(doc_id))
    }
    async fn save_note(&self, doc_id: &str, content: &str) -> Result<(), SyncError> {
        self.inner.lock().unwrap().notes.insert(doc_id.into(), content.into());
        Ok(())
    }
    async fn delete_note(&self, doc_id: &str) -> Result<(), SyncError> {
        self.inner.lock().unwrap().notes.remove(doc_id);
        Ok(())
    }
    async fn save_conflict_copy(
        &self,
        doc_id: &str,
        content: &str,
        _peer_id: &str,
    ) -> Result<(), SyncError> {
        self.inner
            .lock()
            .unwrap()
            .conflicts
            .push((doc_id.into(), content.into()));
        Ok(())
    }
    async fn load_base(&self, doc_id: &str) -> Result<Option<String>, SyncError> {
        Ok(self.inner.lock().unwrap().bases.get(doc_id).cloned())
    }
    async fn save_base(&self, doc_id: &str, content: &str) -> Result<(), SyncError> {
        self.inner.lock().unwrap().bases.insert(doc_id.into(), content.into());
        Ok(())
    }
    fn now_ms(&self) -> i64 {
        self.clock.fetch_add(1, Ordering::SeqCst)
    }
}

// ==================== 内存传输层 ====================

/// 主动端 connect() 时把被动端通道压入这里，测试取出交给被动引擎 serve_incoming。
struct LoopbackHub {
    incoming: StdMutex<Vec<MemChannel>>,
    connect_calls: std::sync::atomic::AtomicUsize,
}

impl LoopbackHub {
    fn new() -> Self {
        Self {
            incoming: StdMutex::new(Vec::new()),
            connect_calls: std::sync::atomic::AtomicUsize::new(0),
        }
    }
}

struct MemTransport {
    device_id: String,
    peer: Peer,
    hub: Arc<LoopbackHub>,
}

#[async_trait]
impl Discovery for MemTransport {
    async fn discover(&self) -> Result<Vec<Peer>, TransportError> {
        Ok(vec![self.peer.clone()])
    }
}

#[async_trait]
impl Connector for MemTransport {
    async fn connect(&self, _peer: &Peer) -> Result<Box<dyn Channel>, TransportError> {
        self.hub.connect_calls.fetch_add(1, Ordering::SeqCst);
        let (a, b) = mem_channel_pair();
        self.hub.incoming.lock().unwrap().push(b);
        Ok(Box::new(a))
    }
    fn local_device_id(&self) -> &str {
        &self.device_id
    }
}

type Engine = SyncEngine<MemStore, MemTransport>;

/// 带真实 PairingStore 的引擎：用于验证「无任何用户输入也能自动建立信任」。
fn make_engine_with_pairings(
    device_id: &str,
    peer_id: &str,
    store: Arc<MemStore>,
    hub: Arc<LoopbackHub>,
    pairings: PairingStore,
) -> Arc<Engine> {
    let peer = Peer::new(peer_id, "127.0.0.1", 17321);
    let transport = Arc::new(MemTransport {
        device_id: device_id.into(),
        peer,
        hub,
    });
    let settings = Arc::new(RwLock::new(SyncSettings::default()));
    Arc::new(SyncEngine::new(
        store,
        transport,
        Some(pairings),
        DiagLog::new(None),
        settings,
        device_id,
    ))
}

fn make_engine(
    device_id: &str,
    peer_id: &str,
    store: Arc<MemStore>,
    hub: Arc<LoopbackHub>,
) -> Arc<Engine> {
    let peer = Peer::new(peer_id, "127.0.0.1", 17321);
    let transport = Arc::new(MemTransport {
        device_id: device_id.into(),
        peer,
        hub,
    });
    let settings = Arc::new(RwLock::new(SyncSettings::default()));
    Arc::new(SyncEngine::new(
        store,
        transport,
        None,
        DiagLog::new(None),
        settings,
        device_id,
    ))
}

/// 跑一整轮：主动端 run_round（后台任务）+ 被动端 serve_incoming（当前任务）。
async fn run_round(a: Arc<Engine>, b: Arc<Engine>, hub: &LoopbackHub) -> (SyncResult, SyncResult) {
    let a2 = a.clone();
    let a_task = tokio::spawn(async move { a2.run_round().await });
    // 等主动端 connect 产生的被动端通道就绪。
    let passive = loop {
        if let Some(ch) = hub.incoming.lock().unwrap().pop() {
            break ch;
        }
        tokio::task::yield_now().await;
    };
    let mut passive = passive;
    let b_result = b.serve_incoming(&mut passive, "dev-a").await;
    let a_result = a_task.await.unwrap();
    (a_result, b_result)
}

// ==================== 端到端场景 ====================

#[tokio::test]
async fn e2e_bidirectional_convergence() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));

    // 两端各自新增不同笔记。
    a_store.local_write("note-a", "来自 A 的内容\n\n第二段落");
    b_store.local_write("note-b", "来自 B 的内容");

    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());

    let (ra, rb) = run_round(a, b, &hub).await;
    assert!(
        matches!(ra, SyncResult::Completed { .. }),
        "主动端应完成一轮: {ra:?}"
    );
    assert!(
        matches!(rb, SyncResult::Completed { .. }),
        "被动端应完成一轮: {rb:?}"
    );

    // 双向收敛：两端都拥有对方的笔记，内容一致。
    assert_eq!(
        a_store.note("note-a"),
        b_store.note("note-a"),
        "note-a 两端内容应一致"
    );
    assert_eq!(
        a_store.note("note-b"),
        b_store.note("note-b"),
        "note-b 两端内容应一致"
    );
    assert!(a_store.note("note-b").is_some(), "A 应收到 B 的笔记");
    assert!(b_store.note("note-a").is_some(), "B 应收到 A 的笔记");
}

#[tokio::test]
async fn e2e_repeat_sync_is_idempotent() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    a_store.local_write("n1", "段落一\n\n段落二");
    b_store.local_write("n2", "另一个笔记");

    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());
    let _ = run_round(a.clone(), b.clone(), &hub).await;

    let snapshot_a = (a_store.note("n1"), a_store.note("n2"));
    let conflict_before = a_store.conflict_count() + b_store.conflict_count();

    // 再跑一轮：无新改动 → 不应产生额外写入或冲突。
    let (ra, rb) = run_round(a, b, &hub).await;
    assert!(
        matches!(ra, SyncResult::Completed { .. }) || matches!(ra, SyncResult::UpToDate),
        "第二轮应正常完成: {ra:?}"
    );
    let _ = rb;
    assert_eq!(snapshot_a, (a_store.note("n1"), a_store.note("n2")), "内容不应变化");
    assert_eq!(
        a_store.conflict_count() + b_store.conflict_count(),
        conflict_before,
        "幂等：不应产生新冲突副本"
    );
}

#[tokio::test]
async fn e2e_deletion_does_not_resurrect() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    // 先让两端都有同一篇笔记。
    a_store.local_write("shared", "共享内容");
    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());
    let _ = run_round(a.clone(), b.clone(), &hub).await;
    assert!(b_store.note("shared").is_some(), "首轮后 B 应有该笔记");

    // A 删除该笔记（物理文件移除 + 墓碑）。
    a_store.local_delete("shared");
    assert!(a_store.note("shared").is_none(), "A 本地已删");

    // 第二轮同步删除信号。
    let _ = run_round(a.clone(), b.clone(), &hub).await;
    assert!(b_store.note("shared").is_none(), "B 应同步删除（墓碑传播）");
    // 删除记录要么以墓碑形式留存，要么已被 purge_safe_tombstones 安全清理（doc 不存在）。
    // 两者都代表删除已正确传播；验收关注的是文件不复活，而非墓碑是否仍驻留。
    let doc_state = b_store.doc("shared");
    assert!(
        doc_state.is_none() || doc_state.map(|d| d.deleted).unwrap_or(false),
        "B 的 shared 记录应为墓碑或已被安全清理，不应是存活笔记"
    );

    // 第三轮：删除不应复活（关键验收点）。
    let _ = run_round(a, b, &hub).await;
    assert!(b_store.note("shared").is_none(), "删除不能被复活");
    // A 本地同样保持删除。
    assert!(a_store.note("shared").is_none(), "A 本地删除应保持");
}

#[tokio::test]
async fn e2e_auto_merge_different_paragraphs() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    // 共同祖先。
    a_store.local_write("doc", "第一段\n\n第二段\n\n第三段");
    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());
    let _ = run_round(a.clone(), b.clone(), &hub).await;

    // 两端各改不同段落（rev 相同、哈希分叉 → needs_merge → 三方合并）。
    a_store.local_write("doc", "第一段（A改）\n\n第二段\n\n第三段");
    b_store.local_write("doc", "第一段\n\n第二段\n\n第三段（B改）");

    let _ = run_round(a.clone(), b.clone(), &hub).await;
    let merged_a = a_store.note("doc").unwrap();
    let merged_b = b_store.note("doc").unwrap();
    assert_eq!(merged_a, merged_b, "合并结果两端应一致");
    assert!(merged_a.contains("第一段（A改）"), "应保留 A 的改动");
    assert!(merged_a.contains("第三段（B改）"), "应保留 B 的改动");
    // 不同段落改动不应产生冲突副本。
    assert_eq!(a_store.conflict_count() + b_store.conflict_count(), 0);
}

#[tokio::test]
async fn e2e_offline_changes_backfill_after_reconnect() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    // 首轮：建立共同基准。
    a_store.local_write("base-note", "初始内容");
    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());
    let _ = run_round(a.clone(), b.clone(), &hub).await;

    // —— 断网：不跑同步，两端各自离线操作 ——
    a_store.local_write("offline-from-a", "A 离线时新建");
    b_store.local_write("offline-from-b", "B 离线时新建");
    a_store.local_write("base-note", "A 离线修改了基准笔记");

    // 断言离线期间互不感知（各自本地独立可用）。
    assert!(b_store.note("offline-from-a").is_none());
    assert!(a_store.note("offline-from-b").is_none());

    // —— 重连：跑一轮，离线改动应全部补齐 ——
    let (ra, rb) = run_round(a.clone(), b.clone(), &hub).await;
    assert!(matches!(ra, SyncResult::Completed { .. }), "重连轮主动端应完成: {ra:?}");
    let _ = rb;

    assert_eq!(a_store.note("offline-from-a"), b_store.note("offline-from-a"));
    assert_eq!(a_store.note("offline-from-b"), b_store.note("offline-from-b"));
    assert_eq!(a_store.note("offline-from-a").as_deref(), Some("A 离线时新建"));
    assert_eq!(b_store.note("offline-from-b").as_deref(), Some("B 离线时新建"));
    // 基准笔记的离线修改也应收敛到一致。
    assert_eq!(a_store.note("base-note"), b_store.note("base-note"));
}

#[tokio::test]
async fn e2e_conflict_keeps_both_sides() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    a_store.local_write("doc", "原始数据");
    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());
    let _ = run_round(a.clone(), b.clone(), &hub).await;

    // 两端改同一段落为不同内容 → 冲突。
    a_store.local_write("doc", "A 的修改");
    b_store.local_write("doc", "B 的修改");
    let (ra, rb) = run_round(a.clone(), b.clone(), &hub).await;
    let _ = (ra, rb);

    assert!(a_store.conflict_count() > 0, "A 应生成冲突副本");
    assert!(b_store.conflict_count() > 0, "B 应生成冲突副本");
    let content = a_store.note("doc").unwrap();
    assert!(content.contains("A 的修改"), "正文保留 A 原改动");
    assert!(content.contains("B 的修改"), "正文保留 B 原改动");
    let all_conflicts = a_store.conflicts();
    assert!(all_conflicts
        .iter()
        .any(|(id, c)| id == "doc" && c.contains("A 的修改") && c.contains("B 的修改")));
}

#[tokio::test]
async fn e2e_master_switch_off_prevents_any_connection() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    a_store.local_write("n1", "内容");
    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());

    // 关闭总开关后主动触发一轮：应直接 Disabled，不发起任何连接。
    a.set_enabled(false);
    let result = a.run_round().await;
    assert_eq!(result, SyncResult::Disabled, "总开关关闭应返回 Disabled");
    assert_eq!(
        hub.connect_calls.load(Ordering::SeqCst),
        0,
        "总开关关闭时不得发起任何连接"
    );
    assert!(b_store.note("n1").is_none(), "对端不应收到任何数据");

    // 被动端同样拒绝入站会话。
    a.set_enabled(true);
    let passive_result = {
        let (_, mut b_side) = mem_channel_pair();
        b.set_enabled(false);
        b.serve_incoming(&mut b_side, "dev-a").await
    };
    assert_eq!(passive_result, SyncResult::Disabled, "被动端总开关关闭也应拒绝");
}

/// v1.2.6 回归：去掉配对码后，两台「从未配对」的设备跑一轮同步，
/// 主动端与被动端都应自动写入信任并派生出完全相同的 PSK，最终内容收敛。
/// 该测试完全在内存通道上跑，不依赖 UDP/TCP，因此可绕开 Windows 防火墙
/// 验证自动信任协议本身是否正确。
#[tokio::test]
async fn e2e_auto_trusts_unknown_peer_without_pair_code() {
    let hub = Arc::new(LoopbackHub::new());
    let a_store = Arc::new(MemStore::new("dev-a"));
    let b_store = Arc::new(MemStore::new("dev-b"));
    a_store.local_write("note-a", "来自 A 的内容");
    b_store.local_write("note-b", "来自 B 的内容");

    let dir = std::env::temp_dir().join(format!(
        "floral-auto-pair-e2e-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let pa = PairingStore::new(dir.join("a-pairing.json"));
    let pb = PairingStore::new(dir.join("b-pairing.json"));
    assert!(pa.psk().is_none() && pb.psk().is_none(), "两端起始都没有凭据");
    assert!(!pa.is_trusted("dev-b") && !pb.is_trusted("dev-a"), "两端起始都未互信");

    // 设备 ID 顺序无关，两端各自派生必须得到同一个 PSK。
    assert_eq!(derive_psk("dev-a", "dev-b"), derive_psk("dev-b", "dev-a"));

    let a = make_engine_with_pairings("dev-a", "dev-b", a_store.clone(), hub.clone(), pa.clone());
    let b = make_engine_with_pairings("dev-b", "dev-a", b_store.clone(), hub.clone(), pb.clone());

    let (ra, rb) = run_round(a, b, &hub).await;
    assert!(matches!(ra, SyncResult::Completed { .. }), "主动端应完成: {ra:?}");
    assert!(matches!(rb, SyncResult::Completed { .. }), "被动端应完成: {rb:?}");

    assert!(pa.is_trusted("dev-b"), "主动端应自动信任对端");
    assert!(pb.is_trusted("dev-a"), "被动端应自动信任对端");
    assert_eq!(pa.psk(), pb.psk(), "两端 PSK 必须一致");
    assert_eq!(
        pa.psk(),
        Some(derive_psk("dev-a", "dev-b")),
        "PSK 必须只由两端设备 ID 派生"
    );

    // 双向收敛，且没有因为自动信任产生多余冲突副本。
    assert_eq!(a_store.note("note-b"), b_store.note("note-b"));
    assert_eq!(a_store.note("note-a"), b_store.note("note-a"));
    assert_eq!(a_store.conflict_count(), 0, "不应产生冲突副本");
    assert_eq!(b_store.conflict_count(), 0, "不应产生冲突副本");

    let _ = std::fs::remove_dir_all(&dir);
}
