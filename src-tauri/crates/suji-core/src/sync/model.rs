//! 编排层对外暴露的状态模型：阶段、进度、结果与用户设置。

use serde::{Deserialize, Serialize};

/// 一轮同步的阶段（需求 2.5 的 6 个阶段，暴露给 UI 做进度提示）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SyncPhase {
    Idle,
    /// 1. 同步前自愈
    SelfHeal,
    /// 2. 连接与交换
    Connect,
    Exchange,
    /// 3. 合并与整理
    Merge,
    /// 4. 并发锁
    Lock,
    /// 5. 写保护
    WriteGuard,
    /// 6. 收尾
    Commit,
    Cleanup,
}

/// 一轮同步的结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SyncResult {
    /// 同步总开关关闭，未做任何联网动作。
    Disabled,
    /// 上一轮仍在进行，本次触发被跳过（不排队、不并发）。
    Skipped { reason: String },
    /// 未发现对端（离线可用，属正常状态）。
    NoPeer,
    /// 未配对或设备校验失败。
    NotTrusted { reason: String },
    /// 两端一致，无需传输。
    UpToDate,
    /// 本轮完成。
    Completed {
        pushed: usize,
        pulled: usize,
        merged: usize,
        conflicts: usize,
        /// v1.2.8：本轮补齐 / 发出的媒体附件文件数。带默认值以便旧端
        /// 或旧前端解析结果时按 0 处理，不会因为缺字段反序列化失败。
        #[serde(default)]
        attachments_pulled: usize,
        #[serde(default)]
        attachments_pushed: usize,
    },
    /// 写保护触发：本轮放弃写入，等待下一轮重跑。
    Aborted { reason: String },
    /// 某阶段失败（锁会正常释放）。
    Failed { phase: SyncPhase, reason: String },
}

/// 编码等边缘错误用 `?` 直接转成失败结果（阶段记为 Idle，表示通用失败）。
impl From<crate::sync::error::SyncError> for SyncResult {
    fn from(e: crate::sync::error::SyncError) -> Self {
        SyncResult::Failed {
            phase: SyncPhase::Idle,
            reason: e.to_string(),
        }
    }
}

impl SyncResult {
    /// 是否发生了实际写入。
    pub fn did_write(&self) -> bool {
        matches!(self, SyncResult::Completed { .. })
    }

    /// 是否发生了实质笔记或附件同步变动（供静默后台同步判断是否推 UI/写摘要日志）。
    pub fn has_effective_changes(&self) -> bool {
        matches!(
            self,
            SyncResult::Completed {
                pushed,
                pulled,
                merged,
                conflicts,
                attachments_pulled,
                attachments_pushed,
            } if *pushed > 0
                || *pulled > 0
                || *merged > 0
                || *conflicts > 0
                || *attachments_pulled > 0
                || *attachments_pushed > 0
        )
    }

    /// 是否属于可短退避重试的瞬态结果（撞锁 `Skipped`、写保护 `Aborted` 或瞬时 `Failed`）。
    /// `UpToDate` / `Completed` / `NoPeer` / `Disabled` / `NotTrusted` 均直接结束并彻底静默。
    pub fn should_backoff_retry(&self) -> bool {
        matches!(
            self,
            SyncResult::Skipped { .. } | SyncResult::Aborted { .. } | SyncResult::Failed { .. }
        )
    }
}

/// UI 进度事件。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncProgress {
    pub phase: SyncPhase,
    pub message: String,
}

/// 同步总开关与触发策略（需求 2.1）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    /// 同步总开关，默认开启；关闭后完全不广播、不监听、不连接。
    pub enabled: bool,
    /// 本地变更后去抖自动同步（毫秒）。
    pub debounce_ms: u64,
    /// 低频兜底轮询间隔（秒）：0 表示关闭（默认，纯事件驱动）；如 300 表示每 5 分钟兜底一次（单向防火墙场景）。
    #[serde(default)]
    pub fallback_poll_secs: u64,
    /// 当前配对码（6 位），仅配对时使用，不上传。
    #[serde(default)]
    pub pair_code: Option<String>,
}

impl Default for SyncSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            debounce_ms: 2000,
            fallback_poll_secs: 0,
            pair_code: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_enable_sync_with_2s_debounce_and_event_driven_mode() {
        let s = SyncSettings::default();
        assert!(s.enabled);
        assert_eq!(s.debounce_ms, 2000);
        assert_eq!(s.fallback_poll_secs, 0);

        // 旧版 JSON 缺少 fallbackPollSecs 字段时必须无损反序列化为 0（纯事件驱动）
        let legacy: SyncSettings =
            serde_json::from_str(r#"{"enabled":true,"debounceMs":1500}"#).unwrap();
        assert_eq!(legacy.fallback_poll_secs, 0);
    }

    #[test]
    fn only_completed_counts_as_write() {
        let noop = SyncResult::Completed {
            pushed: 0,
            pulled: 0,
            merged: 0,
            conflicts: 0,
            attachments_pulled: 0,
            attachments_pushed: 0,
        };
        assert!(noop.did_write());
        assert!(!noop.has_effective_changes());
        assert!(!noop.should_backoff_retry());

        let changed = SyncResult::Completed {
            pushed: 1,
            pulled: 0,
            merged: 0,
            conflicts: 0,
            attachments_pulled: 0,
            attachments_pushed: 0,
        };
        assert!(changed.has_effective_changes());
        assert!(!changed.should_backoff_retry());

        assert!(!SyncResult::NoPeer.should_backoff_retry());
        assert!(!SyncResult::UpToDate.should_backoff_retry());
        assert!(!SyncResult::Disabled.should_backoff_retry());
        assert!(!SyncResult::NotTrusted {
            reason: "x".into()
        }
        .should_backoff_retry());

        let aborted = SyncResult::Aborted {
            reason: "x".into(),
        };
        assert!(!aborted.did_write());
        assert!(aborted.should_backoff_retry());

        let skipped = SyncResult::Skipped {
            reason: "x".into(),
        };
        assert!(!skipped.did_write());
        assert!(skipped.should_backoff_retry());

        let failed = SyncResult::Failed {
            phase: SyncPhase::Connect,
            reason: "timeout".into(),
        };
        assert!(failed.should_backoff_retry());
    }
}
