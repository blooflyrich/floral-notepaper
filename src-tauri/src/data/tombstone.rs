//! 墓碑 Water-mark 清理（需求 2.3）：每台设备一个递增计数器，无需中心协调即可安全清除墓碑。
//!
//!  safety 不变量：只有当**所有已知设备**的逻辑时钟都越过墓碑产生时的时钟，
//!  才能确认每个设备都已观察到该删除，此时物理清除才不会让删除被"复活"。

use std::collections::BTreeMap;

use crate::data::model::SyncState;

/// 墓碑最小保留期（30 天）：即使所有在线设备的水位时钟都已推进，也必须保留墓碑足够久，
/// 确保离线/多端（如家里 PC + 办公室 PC + 手机）重新上线时能收到删除信号，绝不复活已清空的回收站笔记。
pub const TOMBSTONE_MIN_RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// 推进指定设备的逻辑时钟：至少比当前全局最大时钟 +1，保证单调递增。
pub fn advance_watermark(state: &mut SyncState, device_id: &str, observed_clock: u64) {
    let max_clock = state.watermarks.values().copied().max().unwrap_or(0);
    let next = observed_clock.max(max_clock.saturating_add(1));
    state.watermarks.insert(device_id.to_string(), next);
}

/// 判断墓碑是否可安全物理清除。
pub fn can_purge_tombstone(deleted_clock: u64, watermarks: &BTreeMap<String, u64>) -> bool {
    !watermarks.is_empty() && watermarks.values().all(|&clock| clock >= deleted_clock)
}

/// 清理状态表中已确认被所有设备观察到的墓碑，返回被清除的 doc_id 列表。
pub fn purge_safe_tombstones(state: &mut SyncState) -> Vec<String> {
    let watermarks = state.watermarks.clone();
    let mut purged = Vec::new();
    state.docs.retain(|id, doc| {
        if doc.deleted {
            let clock = doc.deleted_clock.unwrap_or(0);
            if can_purge_tombstone(clock, &watermarks) {
                purged.push(id.clone());
                return false;
            }
        }
        true
    });
    purged
}

/// 仅当墓碑同时满足「存活满最小保留期（默认 30 天）」且「所有已知设备水位已越过 deleted_clock」时
/// 才允许物理清除。杜绝多设备（3 台及以上或离线设备）场景下墓碑过早清理导致已删除笔记复活。
pub fn purge_expired_safe_tombstones(
    state: &mut SyncState,
    now_ms: i64,
    min_retention_ms: i64,
) -> Vec<String> {
    let watermarks = state.watermarks.clone();
    let mut purged = Vec::new();
    state.docs.retain(|id, doc| {
        if doc.deleted {
            let deleted_at = doc.deleted_at.unwrap_or(doc.updated_at);
            let age_ok = deleted_at > 0 && now_ms.saturating_sub(deleted_at) >= min_retention_ms;
            let clock = doc.deleted_clock.unwrap_or(0);
            if age_ok && can_purge_tombstone(clock, &watermarks) {
                purged.push(id.clone());
                return false;
            }
        }
        true
    });
    purged
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::state::mark_deleted;

    fn state_with_tombstone(clock: u64) -> SyncState {
        let mut state = SyncState::new("dev-a".into());
        mark_deleted(&mut state, "gone-note", 1000, clock, "old-hash");
        state
    }

    #[test]
    fn tombstone_not_purged_without_any_watermark() {
        let mut state = state_with_tombstone(3);
        let purged = purge_safe_tombstones(&mut state);
        assert!(purged.is_empty());
        assert!(state.docs.contains_key("gone-note"));
    }

    #[test]
    fn tombstone_not_purged_while_one_device_lags_behind() {
        let mut state = state_with_tombstone(3);
        state.watermarks.insert("dev-a".into(), 5);
        state.watermarks.insert("dev-b".into(), 2); // 落后于墓碑时钟

        assert!(!can_purge_tombstone(3, &state.watermarks));
        assert!(purge_safe_tombstones(&mut state).is_empty());
    }

    #[test]
    fn tombstone_purged_once_all_devices_advanced() {
        let mut state = state_with_tombstone(3);
        state.watermarks.insert("dev-a".into(), 5);
        state.watermarks.insert("dev-b".into(), 4);

        assert!(can_purge_tombstone(3, &state.watermarks));
        let purged = purge_safe_tombstones(&mut state);
        assert_eq!(purged, vec!["gone-note".to_string()]);
        assert!(!state.docs.contains_key("gone-note"));
    }

    #[test]
    fn advance_watermark_is_monotonic_even_with_stale_input() {
        let mut state = SyncState::new("dev-a".into());
        state.watermarks.insert("dev-b".into(), 10);
        advance_watermark(&mut state, "dev-a", 2);
        assert_eq!(state.watermarks["dev-a"], 11);

        advance_watermark(&mut state, "dev-a", 1);
        assert_eq!(state.watermarks["dev-a"], 12);
    }

    #[test]
    fn non_tombstone_docs_are_never_purged() {
        let mut state = SyncState::new("dev-a".into());
        state.watermarks.insert("dev-a".into(), 100);
        state.watermarks.insert("dev-b".into(), 100);
        // 手工插一个普通文档（deleted=false）
        crate::data::state::apply_local_change(&mut state, "alive", "hash", 1);

        assert!(purge_safe_tombstones(&mut state).is_empty());
        assert!(state.docs.contains_key("alive"));
    }

    #[test]
    fn expired_tombstone_purge_respects_retention_window() {
        let mut state = SyncState::new("dev-a".into());
        mark_deleted(&mut state, "gone-note", 1_000_000, 3, "");
        state.watermarks.insert("dev-a".into(), 100);
        state.watermarks.insert("dev-b".into(), 100);

        // 水位已过但未满 30 天：绝不能清理（保护尚未同步到的第 3 台或离线设备）
        let early = purge_expired_safe_tombstones(
            &mut state,
            1_000_000 + TOMBSTONE_MIN_RETENTION_MS - 1,
            TOMBSTONE_MIN_RETENTION_MS,
        );
        assert!(early.is_empty());
        assert!(state.docs.contains_key("gone-note"));

        // 满 30 天且全部水位已过：允许安全清理
        let later = purge_expired_safe_tombstones(
            &mut state,
            1_000_000 + TOMBSTONE_MIN_RETENTION_MS,
            TOMBSTONE_MIN_RETENTION_MS,
        );
        assert_eq!(later, vec!["gone-note".to_string()]);
        assert!(!state.docs.contains_key("gone-note"));
    }
}
