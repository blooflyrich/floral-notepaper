//! 数据层核心数据结构：同步状态表、冲突描述、合并结果。
//!
//! 字段设计严格对应需求 2.2：
//!   doc_id | rev(单调递增) | device_id | content_hash | updated_at | deleted | base_hash

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const SYNC_STATE_VERSION: u32 = 1;

/// 一个本地媒体附件（图片 / 录音）的元数据，用于双端同步清单交换。
///
/// v1.2.8 采用「相对路径原样同步」：正文里的 `![](images/...)` 引用不做任何
/// 迁移或重写，对端把同一个相对路径下的字节补齐即可正常渲染。这样既不动
/// 笔记正文格式、不动 content_hash / 状态表，也兼容历史两种布局：
///   - `images/_shared/<sha256>.png`（旧笔记 / 图片编辑器）
///   - `images/<note_id>/<uuid>.png`（v1.2.7 起粘贴与移动端插图）
///   - `audio/<note_id>/<uuid>.webm`（v1.2.8 起录音 / 插入音频）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentMeta {
    /// 相对 `data_dir` 的 POSIX 风格路径，恒以 `images/` 或 `audio/` 开头。
    pub path: String,
    /// 文件字节的 SHA-256（小写十六进制），接收端落盘前必须校验。
    pub hash: String,
    /// 文件字节数，用于分批与校验。
    pub size: u64,
    /// 小写扩展名（不含点），如 `png` / `jpg` / `webm`。
    pub ext: String,
}

/// 单帧附件负载的字节预算。JSON + base64 会膨胀约 4/3，留足余量后
/// 远低于 `sync::envelope::MAX_FRAME_BYTES`（32MB）。
pub const ATTACHMENT_FRAME_BUDGET: u64 = 4 * 1024 * 1024;

/// 单条笔记（或图片附件组）的同步状态。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocState {
    /// 笔记稳定 ID（跨越改标题/改文件名不变）
    pub doc_id: String,
    /// 单调递增版本号，每次本地变更 +1
    pub rev: u64,
    /// 最后一次修改该笔记的设备 ID
    pub device_id: String,
    /// 当前正文内容哈希
    pub content_hash: String,
    /// 最后更新时间（Unix 毫秒）
    pub updated_at: i64,
    /// 上次两端一致时的内容哈希，作为三方合并基准
    pub base_hash: String,
    /// 墓碑标记：删除不移除记录，只置位
    #[serde(default)]
    pub deleted: bool,
    /// 删除时间（Unix 毫秒），供 UI 显示
    #[serde(default)]
    pub deleted_at: Option<i64>,
    /// 墓碑产生时本机的逻辑时钟（Water-mark），用于无中心协调的安全清理
    #[serde(default)]
    pub deleted_clock: Option<u64>,
}

impl DocState {
    /// 该条目是否为墓碑。
    pub fn is_tombstone(&self) -> bool {
        self.deleted
    }
}

/// 本机持久化的完整同步状态表（对应 sync-state.json）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    pub version: u32,
    /// 本机设备 ID：首次启动生成并持久化
    pub device_id: String,
    /// doc_id -> 状态
    #[serde(default)]
    pub docs: BTreeMap<String, DocState>,
    /// 每台设备的 Water-mark 逻辑时钟：用于无中心协调地安全清理墓碑
    #[serde(default)]
    pub watermarks: BTreeMap<String, u64>,
}

impl SyncState {
    pub fn new(device_id: String) -> Self {
        Self {
            version: SYNC_STATE_VERSION,
            device_id,
            docs: BTreeMap::new(),
            watermarks: BTreeMap::new(),
        }
    }
}

/// 单个冲突块的三方内容快照。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictBlock {
    /// 块在合并结果中的序号（0 基）
    pub index: usize,
    /// 基准版本（上次一致），块为新增时为 None
    pub base: Option<String>,
    pub local: Option<String>,
    pub remote: Option<String>,
}

/// 块级三方合并结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergeOutcome {
    /// 自动合并成功，content 为最终正文
    Clean { content: String },
    /// 存在无法自动合并的块，content 内含双方改动（不覆盖任何一方）
    Conflict {
        content: String,
        conflicts: Vec<ConflictBlock>,
    },
}

impl MergeOutcome {
    pub fn content(&self) -> &str {
        match self {
            MergeOutcome::Clean { content } | MergeOutcome::Conflict { content, .. } => content,
        }
    }

    pub fn is_conflict(&self) -> bool {
        matches!(self, MergeOutcome::Conflict { .. })
    }
}

/// 状态表 diff 的结果：描述两端各自需要补齐的文档。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StateDiff {
    /// 本地领先（或对端缺失），需要推送给对端的 doc_id
    pub to_push: Vec<String>,
    /// 对端领先（或本地缺失），需要从对端拉取的 doc_id
    pub to_pull: Vec<String>,
    /// 双方内容哈希一致，无需传输
    pub in_sync: Vec<String>,
    /// 双方 rev/content 分叉且无法通过版本判定，需要三方合并
    pub needs_merge: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(doc_id: &str, rev: u64, hash: &str, deleted: bool) -> DocState {
        DocState {
            doc_id: doc_id.into(),
            rev,
            device_id: "dev-a".into(),
            content_hash: hash.into(),
            updated_at: 1000,
            base_hash: "base".into(),
            deleted,
            deleted_at: if deleted { Some(1000) } else { None },
            deleted_clock: if deleted { Some(1) } else { None },
        }
    }

    #[test]
    fn tombstone_flag_reflects_deleted() {
        assert!(!state("d", 1, "h", false).is_tombstone());
        assert!(state("d", 2, "h", true).is_tombstone());
    }

    #[test]
    fn sync_state_defaults_are_empty() {
        let s = SyncState::new("dev-x".into());
        assert_eq!(s.version, SYNC_STATE_VERSION);
        assert!(s.docs.is_empty());
        assert!(s.watermarks.is_empty());
    }

    #[test]
    fn missing_deleted_fields_deserialize_with_defaults() {
        let json = r#"{"docId":"d","rev":1,"deviceId":"a","contentHash":"h","updatedAt":1,"baseHash":"b"}"#;
        let parsed: DocState = serde_json::from_str(json).unwrap();
        assert!(!parsed.deleted);
        assert_eq!(parsed.deleted_at, None);
    }
}
