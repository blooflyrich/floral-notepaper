//! 写保护（需求 2.5 阶段 5，验收重点）。
//!
//! 核心规则：在真正落盘前，重新读取本机状态与对端最新状态，与"本轮开始时的版本"
//! 比对；只要期间任一端发生实质变更，就放弃本轮写入，等待下一轮重跑。
//! 绝不用过期的比对结果覆盖刚发生的新改动。
//!
//! 本模块全部是纯函数，不依赖网络与 IO，可独立单测"同步中途对端又改动"这一场景。

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use crate::data::model::SyncState;

/// 计算状态表的"实质变更指纹"。
///
/// 只纳入影响同步决策的字段（rev / content_hash / base_hash / deleted / 最后修改设备），
/// 有意排除 updated_at 与 watermarks：
/// - updated_at：设备时钟可能漂移，纯时间戳变化不代表内容变更；
/// - watermarks：墓碑清理水位变化不应触发整轮回滚。
pub fn state_fingerprint(state: &SyncState) -> u64 {
    let mut h = DefaultHasher::new();
    state.device_id.hash(&mut h);
    state.docs.len().hash(&mut h);
    for (id, doc) in &state.docs {
        id.hash(&mut h);
        doc.rev.hash(&mut h);
        doc.content_hash.hash(&mut h);
        doc.base_hash.hash(&mut h);
        doc.deleted.hash(&mut h);
        doc.device_id.hash(&mut h);
        // v1.2.9：只改标题也要能被写保护看到，否则元数据变更会被当成无变化。
        doc.meta_updated_at.hash(&mut h);
    }
    h.finish()
}

/// 一轮同步开始时的状态基线（自愈完成后采集）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoundBaseline {
    pub local_fingerprint: u64,
    pub remote_fingerprint: u64,
    pub local_state: SyncState,
    pub remote_state: SyncState,
}

impl RoundBaseline {
    pub fn new(local: SyncState, remote: SyncState) -> Self {
        Self {
            local_fingerprint: state_fingerprint(&local),
            remote_fingerprint: state_fingerprint(&remote),
            local_state: local,
            remote_state: remote,
        }
    }
}

/// 写保护判定结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardVerdict {
    /// 两端状态均未变，可以安全落盘。
    Safe,
    /// 期间发生了变更，本轮必须放弃写入。
    Aborted { reason: String },
}

impl GuardVerdict {
    pub fn is_safe(&self) -> bool {
        matches!(self, GuardVerdict::Safe)
    }
}

/// 列出两版状态之间实质变更的 doc_id（用于诊断日志的可读原因）。
fn changed_doc_ids(before: &SyncState, after: &SyncState) -> Vec<String> {
    let mut changed = Vec::new();
    let all_ids: std::collections::BTreeSet<&str> = before
        .docs
        .keys()
        .chain(after.docs.keys())
        .map(String::as_str)
        .collect();
    for id in all_ids {
        let b = before.docs.get(id);
        let a = after.docs.get(id);
        let differs = match (b, a) {
            (None, None) => false,
            (Some(_), None) | (None, Some(_)) => true,
            (Some(bs), Some(as_)) => {
                bs.rev != as_.rev
                    || bs.content_hash != as_.content_hash
                    || bs.base_hash != as_.base_hash
                    || bs.deleted != as_.deleted
                    || bs.device_id != as_.device_id
                    || bs.meta_updated_at != as_.meta_updated_at
            }
        };
        if differs {
            changed.push(id.to_string());
        }
    }
    changed
}

/// 落盘前的写保护复核。
///
/// - `baseline`：本轮开始时（自愈后、交换状态表后）采集的基线；
/// - `current_local`：此刻重新从磁盘读取的本机状态；
/// - `current_remote`：此刻从对端二次确认得到的对端状态（Verify 阶段取回）。
///
/// 任一端指纹变化即放弃本轮。
pub fn verify_write_guard(
    baseline: &RoundBaseline,
    current_local: &SyncState,
    current_remote: &SyncState,
) -> GuardVerdict {
    let now_local = state_fingerprint(current_local);
    if now_local != baseline.local_fingerprint {
        let ids = changed_doc_ids(&baseline.local_state, current_local);
        return GuardVerdict::Aborted {
            reason: format!(
                "本机状态在同步期间发生变更({})，放弃本轮写入",
                ids.join(", ")
            ),
        };
    }

    let now_remote = state_fingerprint(current_remote);
    if now_remote != baseline.remote_fingerprint {
        let ids = changed_doc_ids(&baseline.remote_state, current_remote);
        return GuardVerdict::Aborted {
            reason: format!(
                "对端状态在同步期间发生变更({})，放弃本轮写入",
                if ids.is_empty() {
                    "状态指纹变化".to_string()
                } else {
                    ids.join(", ")
                }
            ),
        };
    }

    GuardVerdict::Safe
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::model::DocState;
    use crate::data::state::apply_local_change;

    fn doc(id: &str, rev: u64, hash: &str, device: &str) -> DocState {
        DocState {
            doc_id: id.into(),
            rev,
            device_id: device.into(),
            content_hash: hash.into(),
            updated_at: 1000,
            base_hash: "base".into(),
            deleted: false,
            deleted_at: None,
            deleted_clock: None,
            meta_updated_at: 0,
            meta_category_hash: 0,
        }
    }

    #[test]
    fn fingerprint_ignores_updated_at_but_tracks_content_and_rev() {
        let mut a = SyncState::new("dev-a".into());
        a.docs.insert("n1".into(), doc("n1", 1, "h1", "dev-a"));
        let fp_before = state_fingerprint(&a);

        // 仅时间戳变化 → 指纹不变
        a.docs.get_mut("n1").unwrap().updated_at = 999999;
        assert_eq!(state_fingerprint(&a), fp_before);

        // 内容哈希变化 → 指纹变化
        a.docs.get_mut("n1").unwrap().content_hash = "h2".into();
        assert_ne!(state_fingerprint(&a), fp_before);
    }

    #[test]
    fn guard_passes_when_neither_side_changed() {
        let local = SyncState::new("dev-a".into());
        let remote = SyncState::new("dev-b".into());
        let baseline = RoundBaseline::new(local.clone(), remote.clone());
        assert!(verify_write_guard(&baseline, &local, &remote).is_safe());
    }

    // ---------- 验收重点：同步中途对端又改动，本轮必须放弃写入 ----------
    #[test]
    fn guard_aborts_when_remote_changed_mid_sync() {
        let mut local = SyncState::new("dev-a".into());
        let mut remote = SyncState::new("dev-b".into());
        apply_local_change(&mut local, "n1", "h1", 100);
        apply_local_change(&mut remote, "n1", "h1", 100);

        let baseline = RoundBaseline::new(local.clone(), remote.clone());

        // 模拟对端在本轮合并期间又改了一次同一笔记
        apply_local_change(&mut remote, "n1", "h2", 200);

        let verdict = verify_write_guard(&baseline, &local, &remote);
        match verdict {
            GuardVerdict::Aborted { reason } => {
                assert!(reason.contains("对端"), "原因需指明对端变更: {reason}");
                assert!(reason.contains("n1"), "原因需列出变更笔记: {reason}");
            }
            other => panic!("期望放弃写入，实际 {other:?}"),
        }
    }

    #[test]
    fn guard_aborts_when_local_changed_mid_sync() {
        let mut local = SyncState::new("dev-a".into());
        let remote = SyncState::new("dev-b".into());
        apply_local_change(&mut local, "n1", "h1", 100);
        let baseline = RoundBaseline::new(local.clone(), remote.clone());

        apply_local_change(&mut local, "n1", "local-new", 200);

        let verdict = verify_write_guard(&baseline, &local, &remote);
        match verdict {
            GuardVerdict::Aborted { reason } => assert!(reason.contains("本机")),
            other => panic!("期望放弃写入，实际 {other:?}"),
        }
    }

    #[test]
    fn guard_aborts_on_new_or_deleted_doc_on_remote() {
        let local = SyncState::new("dev-a".into());
        let mut remote = SyncState::new("dev-b".into());
        let baseline = RoundBaseline::new(local.clone(), remote.clone());

        remote
            .docs
            .insert("brand-new".into(), doc("brand-new", 1, "h", "dev-b"));
        assert!(matches!(
            verify_write_guard(&baseline, &local, &remote),
            GuardVerdict::Aborted { .. }
        ));

        let mut remote2 = SyncState::new("dev-b".into());
        remote2
            .docs
            .insert("gone".into(), doc("gone", 1, "h", "dev-b"));
        let baseline2 = RoundBaseline::new(local.clone(), remote2.clone());
        remote2.docs.get_mut("gone").unwrap().deleted = true;
        assert!(matches!(
            verify_write_guard(&baseline2, &local, &remote2),
            GuardVerdict::Aborted { .. }
        ));
    }

    #[test]
    fn guard_allows_watermark_only_change() {
        let local = SyncState::new("dev-a".into());
        let remote = SyncState::new("dev-b".into());
        let baseline = RoundBaseline::new(local.clone(), remote.clone());
        let mut remote2 = remote.clone();
        remote2.watermarks.insert("dev-b".into(), 99);
        assert!(verify_write_guard(&baseline, &local, &remote2).is_safe());
    }

    #[test]
    fn guard_reports_doc_id_when_only_meta_updated_at_changed() {
        let mut local = SyncState::new("dev-a".into());
        let remote = SyncState::new("dev-b".into());
        local.docs.insert("meta-only".into(), doc("meta-only", 1, "h1", "dev-a"));
        let baseline = RoundBaseline::new(local.clone(), remote.clone());

        local.docs.get_mut("meta-only").unwrap().meta_updated_at = 2000;
        match verify_write_guard(&baseline, &local, &remote) {
            GuardVerdict::Aborted { reason } => {
                assert!(reason.contains("meta-only"), "应指出元数据变更的 doc_id: {reason}");
            }
            other => panic!("期望放弃写入，实际 {other:?}"),
        }
    }
}
