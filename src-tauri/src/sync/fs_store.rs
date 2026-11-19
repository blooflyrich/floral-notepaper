//! 同步数据落盘实现（SyncDataStore 的真实文件系统实现）。
//!
//! 独立于原笔记的 metadata/category 布局，使用专用目录，避免污染原功能：
//!   data_dir/sync/state.json            同步状态表
//!   data_dir/sync/docs/{doc_id}.md      笔记正文副本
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

use crate::data::state::SyncStateStore;
use crate::data::model::SyncState;
use crate::sync::error::SyncError;
use crate::sync::store::SyncDataStore;

pub struct FsSyncStore {
    sync_dir: PathBuf,
    state_store: SyncStateStore,
}

impl FsSyncStore {
    pub fn new(data_dir: PathBuf) -> Self {
        let sync_dir = data_dir.join("sync");
        let state_store = SyncStateStore::new(sync_dir.join("state.json"));
        Self { sync_dir, state_store }
    }

    pub fn sync_dir(&self) -> &Path {
        &self.sync_dir
    }

    fn docs_dir(&self) -> PathBuf {
        self.sync_dir.join("docs")
    }
    fn base_dir(&self) -> PathBuf {
        self.sync_dir.join("base")
    }
    fn conflicts_dir(&self) -> PathBuf {
        self.sync_dir.join("conflicts")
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
    async fn load_state(&self) -> Result<SyncState, SyncError> {
        Ok(self.state_store.load_or_init()?)
    }

    async fn save_state(&self, state: &SyncState) -> Result<(), SyncError> {
        Ok(self.state_store.save(state)?)
    }

    async fn disk_doc_ids(&self) -> Result<BTreeSet<String>, SyncError> {
        let dir = self.docs_dir();
        let mut ids = BTreeSet::new();
        if !dir.exists() {
            return Ok(ids);
        }
        for entry in fs::read_dir(&dir).map_err(|e| SyncError::new("io", e.to_string()))? {
            let entry = entry.map_err(|e| SyncError::new("io", e.to_string()))?;
            if let Some(stem) = entry.path().file_stem().and_then(|s| s.to_str()) {
                ids.insert(stem.to_string());
            }
        }
        Ok(ids)
    }

    async fn load_note(&self, doc_id: &str) -> Result<Option<String>, SyncError> {
        let name = Self::safe_name(doc_id)?;
        let path = self.docs_dir().join(format!("{name}.md"));
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read_to_string(path).map_err(|e| SyncError::new("io", e.to_string()))?))
    }

    async fn save_note(&self, doc_id: &str, content: &str) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        let dir = self.docs_dir();
        fs::create_dir_all(&dir).map_err(|e| SyncError::new("io", e.to_string()))?;
        let path = dir.join(format!("{name}.md"));
        let tmp = dir.join(format!("{name}.md.tmp"));
        fs::write(&tmp, content).map_err(|e| SyncError::new("io", e.to_string()))?;
        fs::rename(&tmp, &path).map_err(|e| SyncError::new("io", e.to_string()))?;
        Ok(())
    }

    async fn delete_note(&self, doc_id: &str) -> Result<(), SyncError> {
        let name = Self::safe_name(doc_id)?;
        let path = self.docs_dir().join(format!("{name}.md"));
        if path.exists() {
            fs::remove_file(path).map_err(|e| SyncError::new("io", e.to_string()))?;
        }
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
        let store = FsSyncStore::new(dir.clone());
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
        let store = FsSyncStore::new(dir.clone());
        assert!(store.save_note("../../etc/passwd", "x").await.is_err());
        assert!(store.load_note("a/b").await.is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn base_and_conflict_snapshots_are_written() {
        let dir = temp_dir("base");
        let store = FsSyncStore::new(dir.clone());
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
        let store = FsSyncStore::new(dir.clone());
        store.save_conflict_copy("n1", "old conflict", "dev-b").await.unwrap();
        store.save_conflict_copy("n2", "another", "dev-c").await.unwrap();
        // max_age_days=0 → 所有已存在的副本均应被清理
        let removed = store.cleanup_conflict_copies(0).await.unwrap();
        assert_eq!(removed.len(), 2);
        let remaining: Vec<_> = fs::read_dir(store.conflicts_dir()).unwrap().collect();
        assert!(remaining.is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
