//! v1.2.8 独立验证程序（**不是** test harness）：用真实 FsSyncStore 驱动两台
//! SyncEngine 经内存全双工通道跑完整一轮，验证图片/录音字节真的跨端补齐。
//!
//! 存在的理由：本机 `cargo test` 的测试运行器会报 STATUS_ENTRYPOINT_NOT_FOUND，
//! 但普通 exe 能正常运行。这个 probe 编译成普通二进制，因此可以在本机直接跑：
//!   cargo run --example sync_attachment_probe
//!
//! 它同时是对「内存 mock 掩盖主存储断链」的防回归：两端都用磁盘上的
//! `notes/ + metadata.json + images/ + audio/`，与 UI 完全同一份数据。

use std::sync::{Arc, Mutex as StdMutex, RwLock};

use async_trait::async_trait;
use tokio::sync::mpsc;

use floral_notepaper_lib::data::hash::sha256_hex;
use floral_notepaper_lib::data::model::AttachmentMeta;
use floral_notepaper_lib::sync::diag::DiagLog;
use floral_notepaper_lib::sync::engine::SyncEngine;
use floral_notepaper_lib::sync::error::SyncError;
use floral_notepaper_lib::sync::fs_store::FsSyncStore;
use floral_notepaper_lib::sync::model::{SyncResult, SyncSettings};
use floral_notepaper_lib::sync::store::SyncDataStore;
use floral_notepaper_lib::transport::channel::Channel;
use floral_notepaper_lib::transport::discovery::{Connector, Discovery};
use floral_notepaper_lib::transport::error::TransportError;
use floral_notepaper_lib::transport::peer::Peer;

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

fn channel_pair() -> (MemChannel, MemChannel) {
    let (tx_ab, rx_ab) = mpsc::unbounded_channel();
    let (tx_ba, rx_ba) = mpsc::unbounded_channel();
    (
        MemChannel { tx: tx_ab, rx: rx_ba },
        MemChannel { tx: tx_ba, rx: rx_ab },
    )
}

struct Hub {
    incoming: StdMutex<Vec<MemChannel>>,
}

struct MemTransport {
    device_id: String,
    peer: Peer,
    hub: Arc<Hub>,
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
        let (a, b) = channel_pair();
        self.hub.incoming.lock().unwrap().push(b);
        Ok(Box::new(a))
    }
    fn local_device_id(&self) -> &str {
        &self.device_id
    }
}

type Engine = SyncEngine<FsSyncStore, MemTransport>;

fn make_engine(
    device_id: &str,
    peer_id: &str,
    store: Arc<FsSyncStore>,
    hub: Arc<Hub>,
) -> Arc<Engine> {
    let transport = Arc::new(MemTransport {
        device_id: device_id.into(),
        peer: Peer::new(peer_id, "127.0.0.1", 17321),
        hub,
    });
    Arc::new(SyncEngine::new(
        store,
        transport,
        None,
        DiagLog::new(None),
        Arc::new(RwLock::new(SyncSettings::default())),
        device_id,
    ))
}

async fn one_round(a: Arc<Engine>, b: Arc<Engine>, hub: &Hub) -> (SyncResult, SyncResult) {
    let a2 = a.clone();
    let task = tokio::spawn(async move { a2.run_round().await });
    let passive = loop {
        if let Some(ch) = hub.incoming.lock().unwrap().pop() {
            break ch;
        }
        tokio::task::yield_now().await;
    };
    let mut passive = passive;
    let rb = b.serve_incoming(&mut passive, "dev-a").await;
    let ra = task.await.unwrap();
    (ra, rb)
}

fn check(ok: bool, label: &str) {
    println!("  {}: {}", if ok { "PASS" } else { "FAIL" }, label);
    if !ok {
        std::process::exit(1);
    }
}

#[tokio::main]
async fn main() -> Result<(), SyncError> {
    let dir = std::env::temp_dir().join(format!(
        "floral-attach-probe-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    let dir_a = dir.join("a");
    let dir_b = dir.join("b");
    std::fs::create_dir_all(&dir_a).unwrap();
    std::fs::create_dir_all(&dir_b).unwrap();

    let hub = Arc::new(Hub {
        incoming: StdMutex::new(Vec::new()),
    });
    let a_store = Arc::new(FsSyncStore::new(dir_a.clone(), dir_a.clone()));
    let b_store = Arc::new(FsSyncStore::new(dir_b.clone(), dir_b.clone()));

    let image = b"PNGDATA-\x00\x01\x02-fake-image".to_vec();
    let audio = b"WEBMDATA-\x00\x03\x04-fake-audio".to_vec();
    let image_meta = AttachmentMeta {
        path: "images/_shared/pic.png".into(),
        hash: sha256_hex(&image),
        size: image.len() as u64,
        ext: "png".into(),
    };
    let audio_meta = AttachmentMeta {
        path: "audio/note-a/rec.webm".into(),
        hash: sha256_hex(&audio),
        size: audio.len() as u64,
        ext: "webm".into(),
    };
    let content = "![图片](images/_shared/pic.png)\n\n<audio controls src=\"audio/note-a/rec.webm\"></audio>";

    a_store.save_note("note-a", content).await?;
    a_store.write_attachment(&image_meta, &image).await?;
    a_store.write_attachment(&audio_meta, &audio).await?;
    println!("A 端准备完毕: 1 篇含图/录音笔记, {} 个附件", a_store.list_attachments().await?.len());
    check(b_store.list_attachments().await?.is_empty(), "B 端起始没有任何附件");

    let a = make_engine("dev-a", "dev-b", a_store.clone(), hub.clone());
    let b = make_engine("dev-b", "dev-a", b_store.clone(), hub.clone());

    println!("--- 第 1 轮 ---");
    let (ra, rb) = one_round(a.clone(), b.clone(), &hub).await;
    println!("  主动端: {ra:?}");
    println!("  被动端: {rb:?}");
    check(matches!(ra, SyncResult::Completed { .. }), "主动端 Completed");
    check(matches!(rb, SyncResult::Completed { .. }), "被动端 Completed");
    check(
        matches!(ra, SyncResult::Completed { attachments_pushed: 2, .. }),
        "主动端发出 2 个附件",
    );
    check(
        matches!(rb, SyncResult::Completed { attachments_pulled: 2, .. }),
        "被动端补齐 2 个附件",
    );
    check(
        b_store.load_note("note-a").await?.as_deref() == Some(content),
        "正文相对路径引用一字未改",
    );
    check(
        b_store.read_attachment(&image_meta.path).await? == image,
        "图片字节真实落盘到 images/_shared/pic.png",
    );
    check(
        b_store.read_attachment(&audio_meta.path).await? == audio,
        "录音字节真实落盘到 audio/note-a/rec.webm",
    );

    println!("--- 第 2 轮（幂等） ---");
    let (ra2, rb2) = one_round(a, b, &hub).await;
    check(
        matches!(ra2, SyncResult::Completed { attachments_pushed: 0, .. }),
        "第二轮不重复推送附件",
    );
    check(
        matches!(rb2, SyncResult::Completed { attachments_pulled: 0, .. }),
        "第二轮不重复拉取附件",
    );

    a_store.delete_note("note-a").await?;
    check(
        a_store.list_attachments().await?.len() == 2,
        "删除笔记不误删媒体字节",
    );

    println!("ALL PASS");
    let _ = std::fs::remove_dir_all(&dir);
    Ok(())
}
