//! 编排层依赖的数据源接口。
//!
//! 这是三层架构中"编排层 → 数据层"的接缝：真实实现由 NoteStore + SyncStateStore
//! 组合而成；单测注入内存 mock。编排层只认这个 trait，不认具体文件布局。

use std::collections::BTreeSet;

use async_trait::async_trait;

use crate::data::model::SyncState;
use crate::sync::error::SyncError;

#[async_trait]
pub trait SyncDataStore: Send + Sync {
    /// 读取本机同步状态表。
    async fn load_state(&self) -> Result<SyncState, SyncError>;
    /// 原子写入同步状态表。
    async fn save_state(&self, state: &SyncState) -> Result<(), SyncError>;
    /// 磁盘上实际存在的笔记 doc_id 集合（供同步前自愈）。
    async fn disk_doc_ids(&self) -> Result<BTreeSet<String>, SyncError>;
    /// 读取笔记正文。
    async fn load_note(&self, doc_id: &str) -> Result<Option<String>, SyncError>;
    /// 写入笔记正文（合并结果落盘）。
    async fn save_note(&self, doc_id: &str, content: &str) -> Result<(), SyncError>;
    /// 物理删除笔记（墓碑扩散到两端后才调用）。
    async fn delete_note(&self, doc_id: &str) -> Result<(), SyncError>;
    /// 生成冲突副本（不覆盖任何一方）。
    async fn save_conflict_copy(
        &self,
        doc_id: &str,
        content: &str,
        peer_id: &str,
    ) -> Result<(), SyncError>;
    /// 读取三方合并的 base 快照。
    async fn load_base(&self, doc_id: &str) -> Result<Option<String>, SyncError>;
    /// 保存收敛后的 base 快照。
    async fn save_base(&self, doc_id: &str, content: &str) -> Result<(), SyncError>;
    /// 清理超过 max_age_days 天的冲突副本，返回被清理的文件名。
    /// 默认空实现：不持久化冲突副本的存储可忽略。
    async fn cleanup_conflict_copies(&self, _max_age_days: u64) -> Result<Vec<String>, SyncError> {
        Ok(Vec::new())
    }
    /// 当前时间（Unix 毫秒）。可注入以便单测确定性。
    fn now_ms(&self) -> i64;
}
