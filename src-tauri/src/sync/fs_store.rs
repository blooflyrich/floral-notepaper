//! 同步数据落盘实现（SyncDataStore 的真实文件系统实现）。
//!
//! v1.2.7 起正文直接读写 UI 使用的 `notes/` + `metadata.json`，不再维护
//! `sync/docs/` 副本——此前两套数据从未联动，导致状态表 `docs` 恒为空、
//! 每轮同步都「成功」但 push/pull 全为 0，且对端写入的内容 UI 根本看不到。
//! 现在保留的专用目录：
//!   data_dir/sync/state.json            同步状态表
//!   data_dir/sync/base/{doc_id}.md      三方合并 base 快照
//!   data_dir/sync/conflicts/...         冲突副本（30 天清理）
//!
//! 全部是本地文件 IO，无任何网络依赖。

use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

use async_trait::async_trait;
use chrono::Utc;
use tauri::Emitter;

use crate::data::model::SyncState;
use crate::data::state::{apply_local_change, SyncStateStore};
use crate::services::notes::NoteStore;
use crate::sync::error::SyncError;
use crate::sync::store::SyncDataStore;

pub struct FsSyncStore {
    sync_dir: PathBuf,
    state_store: SyncStateStore,
    note_store: NoteStore,
    /// 合并结果落盘后通知 UI 刷新笔记列表（单测里为 None）。
    app: Option<tauri::AppHandle>,
}

impl FsSyncStore {
    pub fn new(data_dir: PathBuf, config_dir: PathBuf) -> Self {
        let sync_dir = data_dir.join("sync");
        let state_store = SyncStateStore::new(sync_dir.join("state.json"));
        let note_store = NoteStore::new(config_dir, data_dir);
        Self {
            sync_dir,
            state_store,
            note_store,
            app: None,
        }
    }

    pub fn with_app(mut self, app: tauri::AppHandle) -> Self {
        self.app = Some(app);
        self
    }

    pub fn sync_dir(&self) -> &Path {
        &self.sync_dir
    }

    fn base_dir(&self) -> PathBuf {
        self.sync_dir.join("base")
    }
    fn conflicts_dir(&self) -> PathBuf {
        self.sync_dir.join("conflicts")
    }

    fn notify_ui(&self) {
        if let Some(app) = &self.app {
            let _ = app.emit("notes-changed", ());
        }
    }

    /// 校验 doc_id 只含安全字符，防止路径穿越（如 ../../etc）。
    fn safe_name(doc_id: &str) -> Result<&str, SyncError> {
        if doc_id.is_empty()
            || doc_id.len() > 200
            || !doc_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(SyncError::new("doc_id", format!("非法 doc_id: {doc_id}")));
        }
        Ok(doc_id)
    }
}

#[async_trait]
impl SyncDataStore for FsSyncStore {
    /// 读取状态表，并做一次「磁盘 → 状态表」对账。
    ///
    /// 这是本地编辑进入同步管道的唯一入口：无论笔记来自编辑器、导入、
    /// 图片迁移还是旧版本遗留，只要正文哈希与状态表不一致就
    /// `apply_local_change`（rev +1、刷新哈希），diff 阶段才能识别待推送项。
    /// 哈希未变时不写盘，保证幂等、不制造虚假变更。
    async fn load_state(&self) -> Result<SyncState, SyncError> {
        let mut state = self.state_store.load_or_init()?;
        let snapshot = self
            .note_store
            .sync_snapshot()
            .map_err(|e| SyncError::new("data", e.message))?;
        let now = Utc::now().timestamp_millis();
        let mut changed = false;

        // 状态表有、磁盘却没有的「非墓碑」条目，绝不推断为用户删除。
        // 它可能来自并发写入、旧版本脏状态或同步中途失败；若留给
        // self_heal 静默转成墓碑，删除会被扩散到对端造成真实数据丢失。
        // 真正的删除由 notes_delete 显式写入墓碑（见 lib.rs）。
        let disk_ids: BTreeSet<String> = snapshot.iter().map(|(id, _)| id.clone()).collect();
        let before = state.docs.len();
        state.docs.retain(|id, doc| doc.deleted || disk_ids.contains(id));
        if state.docs.len() != before {
            changed = true;
        }

        for (id, content) in &snapshot {
            let hash = crate::data::hash::content_hash(content);
            let stale = match state.docs.get(id) {
                None => true,
                Some(doc) => doc.deleted || doc.content_hash != hash,
            };
            if stale {
                apply_local_change(&mut state, id, &hash, now);
                // 文件重新出现（例如对端撤销删除）：撤销墓碑，避免被当删除继续扩散。
                if let Some(doc) = state.docs.get_mut(id) {
                    doc.deleted = false;
                    doc.deleted_at = None;
                    doc.deleted_clock = None;
                }
                changed = true;
            }
        }
        if changed {
            self.state_store.save(&state)?;
        }
        Ok(state)
    }

    async fn save_state(&self, state: &SyncState) -> Result<(), SyncError> {
        Ok(self.state_store.save(state)?)
    }

    async fn disk_doc_ids(&self) -> Result<BTreeSet<String>, SyncError> {
        Ok(self
            .note_store
            .sync_doc_ids()
            .map_err(|e| SyncError::new("data", e.message))?
            .into_iter()
            .collect())
    }

    async fn load_note(&self, doc_id: &str) -> Result<Option<String>, SyncError> {
        let name = Self::safe_name(doc_id)?;
        self.note_store
            .sync_read(name)
            .map_err(|e| SyncError::new("data", e.message))
    }

    async fn save_note(&self, doc_id: &str, content: &str) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        self.note_store
            .sync_write(name, content)
            .map_err(|e| SyncError::new("data", e.message))?;
        self.notify_ui();
        Ok(())
    }

    async fn delete_note(&self, doc_id: &str) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        self.note_store
            .sync_delete(name)
            .map_err(|e| SyncError::new("data", e.message))?;
        self.notify_ui();
        Ok(())
    }

    async fn save_conflict_copy(
        &self,
        doc_id: &str,
        content: &str,
        peer_id: &str,
    ) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        let safe_peer: String = peer_id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        let dir = self.conflicts_dir();
        fs::create_dir_all(&dir).map_err(|e| SyncError::new("io", e.to_string()))?;
        let stamp = Utc::now().format("%Y%m%d-%H%M%S");
        let path = dir.join(format!("{name}_conflict_{safe_peer}_{stamp}.md"));
        fs::write(path, content).map_err(|e| SyncError::new("io", e.to_string()))?;
        Ok(())
    }

    async fn load_base(&self, doc_id: &str) -> Result<Option<String>, SyncError> {
        let name = Self::safe_name(doc_id)?;
        let path = self.base_dir().join(format!("{name}.md"));
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read_to_string(path).map_err(|e| SyncError::new("io", e.to_string()))?))
    }

    async fn save_base(&self, doc_id: &str, content: &str) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        let dir = self.base_dir();
        fs::create_dir_all(&dir).map_err(|e| SyncError::new("io", e.to_string()))?;
        let path = dir.join(format!("{name}.md"));
        fs::write(path, content).map_err(|e| SyncError::new("io", e.to_string()))?;
        Ok(())
    }

    async fn cleanup_conflict_copies(&self, max_age_days: u64) -> Result<Vec<String>, SyncError> {
        let dir = self.conflicts_dir();
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let max_age = std::time::Duration::from_secs(max_age_days.saturating_mul(24 * 3600));
        let now = std::time::SystemTime::now();
        let mut removed = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| SyncError::new("io", e.to_string()))? {
            let entry = entry.map_err(|e| SyncError::new("io", e.to_string()))?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let age = path
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|m| now.duration_since(m).ok());
            if let Some(age) = age {
                if age >= max_age {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if fs::remove_file(&path).is_ok() {
                        removed.push(name);
                    }
                }
            }
        }
        Ok(removed)
    }

    fn now_ms(&self) -> i64 {
        Utc::now().timestamp_millis()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "floral-fsstore-{tag}-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4().simple()
        ))
    }

    #[tokio::test]
    async fn save_load_delete_note_round_trip() {
        let dir = temp_dir("crud");
        let store = FsSyncStore::new(dir.clone(), dir.clone());
        store.save_note("note-1", "# 标题\n正文").await.unwrap();
        assert_eq!(
            store.load_note("note-1").await.unwrap().as_deref(),
            Some("# 标题\n正文")
        );
        let ids = store.disk_doc_ids().await.unwrap();
        assert!(ids.contains("note-1"));
        store.delete_note("note-1").await.unwrap();
        assert!(store.load_note("note-1").await.unwrap().is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn rejects_path_traversal_doc_id() {
        let dir = temp_dir("safe");
        let store = FsSyncStore::new(dir.clone(), dir.clone());
        assert!(store.save_note("../../etc/passwd", "x").await.is_err());
        assert!(store.load_note("a/b").await.is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn base_and_conflict_snapshots_are_written() {
        let dir = temp_dir("base");
        let store = FsSyncStore::new(dir.clone(), dir.clone());
        store.save_base("n1", "base content").await.unwrap();
        assert_eq!(store.load_base("n1").await.unwrap().as_deref(), Some("base content"));
        store
            .save_conflict_copy("n1", "conflict content", "dev-b")
            .await
            .unwrap();
        let conflicts: Vec<_> = fs::read_dir(store.conflicts_dir()).unwrap().collect();
        assert_eq!(conflicts.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn cleanup_removes_old_conflict_copies() {
        let dir = temp_dir("cleanup");
        let store = FsSyncStore::new(dir.clone(), dir.clone());
        store.save_conflict_copy("n1", "old conflict", "dev-b").await.unwrap();
        store.save_conflict_copy("n2", "another", "dev-c").await.unwrap();
        // max_age_days=0 → 所有已存在的副本均应被清理
        let removed = store.cleanup_conflict_copies(0).await.unwrap();
        assert_eq!(removed.len(), 2);
        let remaining: Vec<_> = fs::read_dir(store.conflicts_dir()).unwrap().collect();
        assert!(remaining.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    /// v1.2.7 回归：真实笔记（notes/ + metadata.json）必须自动进入同步状态表，
    /// 且内容变化才递增 rev。这正是此前「每轮同步成功但 push/pull 全 0」的根因。
    #[tokio::test]
    async fn load_state_reconciles_real_notes_and_tracks_edits() {
        let dir = temp_dir("reconcile");
        let store = FsSyncStore::new(dir.clone(), dir.clone());

        // 模拟用户已有笔记（状态表此时完全没有记录）。
        store.note_store.sync_write("n-1", "# 标题\n原始内容").unwrap();
        let state = store.load_state().await.unwrap();
        assert_eq!(state.docs.len(), 1, "已有笔记必须被登记进状态表");
        let doc = &state.docs["n-1"];
        assert_eq!(doc.rev, 1);
        assert_eq!(doc.content_hash, crate::data::hash::content_hash("# 标题\n原始内容"));
        assert!(!doc.deleted);
        assert_eq!(store.disk_doc_ids().await.unwrap().len(), 1);
        assert_eq!(store.load_note("n-1").await.unwrap().as_deref(), Some("# 标题\n原始内容"));

        // 内容未变：重复加载不得制造虚假变更。
        let again = store.load_state().await.unwrap();
        assert_eq!(again.docs["n-1"].rev, 1, "幂等对账不应递增 rev");

        // 本地编辑：rev +1 且哈希刷新，diff 才能识别为待推送。
        store.note_store.sync_write("n-1", "# 标题\n修改后").unwrap();
        let edited = store.load_state().await.unwrap();
        assert_eq!(edited.docs["n-1"].rev, 2);
        assert_eq!(edited.docs["n-1"].content_hash, crate::data::hash::content_hash("# 标题\n修改后"));

        // 对端新建笔记写入后，UI 侧必须能读到。
        store.save_note("n-2", "来自对端").await.unwrap();
        assert_eq!(store.note_store.sync_read("n-2").unwrap().as_deref(), Some("来自对端"));
        assert_eq!(store.note_store.sync_snapshot().unwrap().len(), 2);

        // 删除后磁盘集合为空，交给 self_heal 转墓碑传播删除。
        store.delete_note("n-2").await.unwrap();
        assert!(store.disk_doc_ids().await.unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
