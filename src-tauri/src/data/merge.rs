//! 块级三方合并（需求 2.3）。
//!
//! base = 上次一致版本，local = 本机当前版本，remote = 对端当前版本。
//! 用成熟 crate `similar` 做序列对齐（不自己实现 diff 算法），逐块判定：
//!   - 两边改动落在不同块 → 自动合并；
//!   - 同一块都被改且结果不同 → 冲突，保留双方内容，绝不静默覆盖；
//!   - 一边删除、另一边未改 → 采纳删除（墓碑语义，删除不复活）；
//!   - 一边删除、另一边修改同一块 → 冲突（改 vs 删）。
//!
//! 本模块只做纯字符串计算，无文件 IO、无网络、无 tauri 依赖。

use similar::{capture_diff_slices, Algorithm, DiffTag};
use std::collections::BTreeMap;

use crate::data::blocks::{join_blocks, split_blocks};
use crate::data::model::{ConflictBlock, MergeOutcome};

/// base 中每个块在 target 里的对应内容；None 表示该块被 target 删除。
type BaseMap = Vec<Option<String>>;
/// 在 base 第 k 个块「之前」插入的新块。
type InsertMap = BTreeMap<usize, Vec<String>>;

/// 计算 target 相对 base 的块级变更映射。
fn diff_against_base(base: &[String], target: &[String]) -> (BaseMap, InsertMap) {
    let ops = capture_diff_slices(Algorithm::Myers, base, target);
    let mut per_base: BaseMap = base.iter().cloned().map(Some).collect();
    let mut inserts: InsertMap = BTreeMap::new();
    let mut base_idx = 0usize;

    for op in ops {
        // 使用 similar 提供的稳定 API（不同小版本的 DiffOp 字段名可能变化）
        let (tag, old_range, new_range) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => {
                base_idx = old_range.end;
            }
            DiffTag::Delete => {
                for idx in old_range.clone() {
                    if idx < per_base.len() {
                        per_base[idx] = None;
                    }
                }
                base_idx = old_range.end;
            }
            DiffTag::Insert => {
                let added: Vec<String> =
                    new_range.clone().map(|j| target[j].clone()).collect();
                inserts.entry(base_idx).or_default().extend(added);
            }
            DiffTag::Replace => {
                let replacement: Vec<String> =
                    new_range.clone().map(|j| target[j].clone()).collect();
                let old_len = old_range.end - old_range.start;
                if old_len == replacement.len() {
                    // 等长替换视为逐块就地修改，保留块位置的对应关系
                    for (offset, idx) in old_range.clone().enumerate() {
                        if idx < per_base.len() {
                            per_base[idx] = Some(replacement[offset].clone());
                        }
                    }
                } else {
                    // 长度变化视为「删旧块 + 在原位置插新块」
                    for idx in old_range.clone() {
                        if idx < per_base.len() {
                            per_base[idx] = None;
                        }
                    }
                    inserts
                        .entry(old_range.start)
                        .or_default()
                        .extend(replacement);
                }
                base_idx = old_range.end;
            }
        }
    }

    (per_base, inserts)
}

/// 把冲突块写入结果正文（带可读标记）并记录到 conflicts，供上层生成冲突副本。
fn push_conflict(
    out: &mut Vec<String>,
    conflicts: &mut Vec<ConflictBlock>,
    index: usize,
    base: Option<String>,
    local: Option<String>,
    remote: Option<String>,
) {
    let local_text = local
        .clone()
        .unwrap_or_else(|| "（该块已被本地删除）".to_string());
    let remote_text = remote
        .clone()
        .unwrap_or_else(|| "（该块已被对端删除）".to_string());
    out.push(format!(
        "<<<<<<< 本地\n{local_text}\n=======\n{remote_text}\n>>>>>>> 对端"
    ));
    conflicts.push(ConflictBlock {
        index,
        base,
        local,
        remote,
    });
}

/// 合并双方在同一插入点新增的块。
/// 新增内容没有 base 基准，不构成「覆盖」：内容相同则去重，不同则都保留（宁可多留副本）。
fn merge_insertions(local: &[String], remote: &[String], out: &mut Vec<String>) {
    if local.is_empty() && remote.is_empty() {
        return;
    }
    if local.is_empty() {
        out.extend(remote.iter().cloned());
        return;
    }
    if remote.is_empty() {
        out.extend(local.iter().cloned());
        return;
    }
    if local == remote {
        out.extend(local.iter().cloned());
        return;
    }
    // 双方在同一位置插入了不同内容：按**内容字典序**确定性排列并去重。
    // v1.2.8 用「本地在前、对端在后」，两端 local/remote 恰好相反，
    // 于是同一轮算出顺序不同的两份正文（一端 1 遍、一端 2 遍），
    // 下一轮又把它当并发分叉继续拼，形成永久振荡。
    // 排序让 merge(base, A, B) == merge(base, B, A)，且以合并结果作为
    // 新 base 再合并时不会把同一段落无限累积。
    let mut all: Vec<String> = local.iter().chain(remote.iter()).cloned().collect();
    all.sort();
    all.dedup();
    out.extend(all);
}

/// 执行三方合并。返回自动合并结果或带冲突标记的结果。
///
/// v1.2.9：入口先做**确定性规范化**。主动端与被动端调用本函数时
/// `local`/`remote` 恰好是相反的两版，若函数结果依赖参数顺序，两端就会
/// 算出不同正文，下一轮再被判为并发分叉 —— 这是永久振荡的根因之一。
/// 按正文内容字典序固定参数顺序后，`merge(base, A, B) == merge(base, B, A)`
/// 恒成立，两端无需中心裁判也能各自算出同一份结果。
pub fn merge_blocks(base_text: &str, local_text: &str, remote_text: &str) -> MergeOutcome {
    let (local_text, remote_text) = if local_text <= remote_text {
        (local_text, remote_text)
    } else {
        (remote_text, local_text)
    };
    let base = split_blocks(base_text);
    let local = split_blocks(local_text);
    let remote = split_blocks(remote_text);

    let (local_map, local_inserts) = diff_against_base(&base, &local);
    let (remote_map, remote_inserts) = diff_against_base(&base, &remote);

    let mut out: Vec<String> = Vec::new();
    let mut conflicts: Vec<ConflictBlock> = Vec::new();

    for k in 0..=base.len() {
        // 1) 合并插入点 k 之前双方新增的块
        let li = local_inserts.get(&k).cloned().unwrap_or_default();
        let ri = remote_inserts.get(&k).cloned().unwrap_or_default();
        merge_insertions(&li, &ri, &mut out);

        if k == base.len() {
            break;
        }

        // 2) 合并 base[k] 这块本身
        let base_block = &base[k];
        let local_block = local_map[k].clone();
        let remote_block = remote_map[k].clone();
        let local_changed = local_block.as_deref() != Some(base_block.as_str());
        let remote_changed = remote_block.as_deref() != Some(base_block.as_str());

        match (local_block, remote_block) {
            (Some(lv), Some(rv)) => {
                if lv == rv {
                    // 两边一致（含两边都没改）
                    out.push(lv);
                } else if !local_changed {
                    // 只有对端改了 → 采纳对端
                    out.push(rv);
                } else if !remote_changed {
                    // 只有本地改了 → 采纳本地
                    out.push(lv);
                } else {
                    // 两边都改且不同 → 冲突
                    push_conflict(
                        &mut out,
                        &mut conflicts,
                        k,
                        Some(base_block.clone()),
                        Some(lv),
                        Some(rv),
                    );
                }
            }
            (None, None) => {
                // 两边都删除 → 保持删除
            }
            (None, Some(rv)) => {
                // 本地删除
                if remote_changed {
                    // 对端改了同一块：删除 vs 修改 → 冲突，保留对端改动
                    push_conflict(
                        &mut out,
                        &mut conflicts,
                        k,
                        Some(base_block.clone()),
                        None,
                        Some(rv),
                    );
                }
                // 对端未改 → 采纳本地删除（墓碑语义，不复活）
            }
            (Some(lv), None) => {
                // 对端删除
                if local_changed {
                    // 本地改了同一块：修改 vs 删除 → 冲突，保留本地改动
                    push_conflict(
                        &mut out,
                        &mut conflicts,
                        k,
                        Some(base_block.clone()),
                        Some(lv),
                        None,
                    );
                }
                // 本地未改 → 采纳对端删除
            }
        }
    }

    let content = join_blocks(&out);
    if conflicts.is_empty() {
        MergeOutcome::Clean { content }
    } else {
        MergeOutcome::Conflict { content, conflicts }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::blocks::split_blocks;

    fn blocks(text: &str) -> Vec<String> {
        split_blocks(text)
    }

    // ---------- 验收点：不同块改动自动合并 ----------
    #[test]
    fn merges_non_overlapping_block_edits_automatically() {
        let base = "标题\n\n原段落A\n\n原段落B";
        let local = "标题\n\n本地改了A\n\n原段落B";
        let remote = "标题\n\n原段落A\n\n远端改了B";

        let result = merge_blocks(base, local, remote);
        assert!(!result.is_conflict(), "不同块改动应自动合并");
        let final_blocks = blocks(result.content());
        assert!(final_blocks.iter().any(|b| b == "本地改了A"));
        assert!(final_blocks.iter().any(|b| b == "远端改了B"));
        assert_eq!(final_blocks.len(), 3);
    }

    // ---------- 验收点：同一块改动产生冲突，双方原改动都在 ----------
    #[test]
    fn conflicts_when_both_sides_edit_same_block() {
        let base = "原始内容";
        let local = "本地修改后的内容";
        let remote = "远端修改后的内容";

        let result = merge_blocks(base, local, remote);
        assert!(result.is_conflict(), "同一块都被改应判冲突");
        match &result {
            MergeOutcome::Conflict { conflicts, .. } => {
                assert_eq!(conflicts.len(), 1);
                assert_eq!(conflicts[0].local.as_deref(), Some("本地修改后的内容"));
                assert_eq!(conflicts[0].remote.as_deref(), Some("远端修改后的内容"));
                assert_eq!(conflicts[0].base.as_deref(), Some("原始内容"));
            }
            _ => unreachable!(),
        }
        // 双方原改动都必须出现在正文里，绝不静默覆盖
        assert!(result.content().contains("本地修改后的内容"));
        assert!(result.content().contains("远端修改后的内容"));
    }

    // ---------- 验收点：删除不复活 ----------
    #[test]
    fn deletion_wins_when_other_side_unchanged() {
        let base = "块A\n\n块B\n\n块C";
        let local = "块A\n\n块C"; // 删除块B
        let remote = "块A\n\n块B\n\n块C"; // 未改

        let result = merge_blocks(base, local, remote);
        assert!(!result.is_conflict());
        assert_eq!(blocks(result.content()), vec!["块A", "块C"]);
        assert!(!result.content().contains("块B"), "已删除的块不能被复活");
    }

    #[test]
    fn remote_deletion_also_wins_when_local_unchanged() {
        let base = "块A\n\n块B";
        let local = "块A\n\n块B";
        let remote = "块A";

        let result = merge_blocks(base, local, remote);
        assert!(!result.is_conflict());
        assert_eq!(blocks(result.content()), vec!["块A"]);
    }

    #[test]
    fn delete_vs_modify_same_block_is_conflict() {
        let base = "块A\n\n块B";
        let local = "块B"; // 本地删除块A
        let remote = "块A被改\n\n块B"; // 对端修改块A

        let result = merge_blocks(base, local, remote);
        assert!(result.is_conflict(), "删除 vs 修改同块应判冲突");
        assert!(result.content().contains("块A被改"));
        assert!(result.content().contains("删除"));
    }

    // ---------- 验收点：重复同步幂等 ----------
    #[test]
    fn repeated_sync_is_idempotent() {
        let base = "A\n\nB\n\nC";
        let version = "A改\n\nB\n\nC改";

        // 两端内容相同：结果等于该内容，且无冲突
        let first = merge_blocks(base, version, version);
        assert!(!first.is_conflict());
        assert_eq!(blocks(first.content()), blocks(version));

        // 以合并结果为新 base 再同步一次，结果不变
        let second = merge_blocks(first.content(), version, version);
        assert!(!second.is_conflict());
        assert_eq!(second.content(), first.content());

        // base 与两端完全一致时也不产生任何变化
        let third = merge_blocks(version, version, version);
        assert!(!third.is_conflict());
        assert_eq!(third.content(), first.content());
    }

    // ---------- 新增块的处理 ----------
    #[test]
    fn one_side_insertion_is_preserved() {
        let base = "唯一段落";
        let local = "唯一段落\n\n本地新增段落";
        let remote = "唯一段落";

        let result = merge_blocks(base, local, remote);
        assert!(!result.is_conflict());
        assert_eq!(blocks(result.content()), vec!["唯一段落", "本地新增段落"]);
    }

    #[test]
    fn identical_insertions_from_both_sides_are_deduplicated() {
        let base = "开头";
        let both = "开头\n\n共同新增";

        let result = merge_blocks(base, both, both);
        assert!(!result.is_conflict());
        assert_eq!(blocks(result.content()), vec!["开头", "共同新增"]);
    }

    #[test]
    fn both_sides_insert_different_blocks_keep_both() {
        let base = "锚点";
        let local = "锚点\n\n本地新增";
        let remote = "锚点\n\n远端新增";

        let result = merge_blocks(base, local, remote);
        assert!(!result.is_conflict(), "新增内容不构成覆盖，不应判冲突");
        assert!(blocks(result.content()).iter().any(|b| b == "本地新增"));
        assert!(blocks(result.content()).iter().any(|b| b == "远端新增"));
    }

    #[test]
    fn empty_base_with_two_new_notes_keeps_both() {
        let local = "本地的新笔记内容";
        let remote = "远端的新笔记内容";

        let result = merge_blocks("", local, remote);
        assert!(blocks(result.content()).iter().any(|b| b == "本地的新笔记内容"));
        assert!(blocks(result.content()).iter().any(|b| b == "远端的新笔记内容"));
    }

    // ---------- v1.2.9：确定性收敛（双端振荡回归） ----------
    #[test]
    fn merge_is_symmetric_when_arguments_are_swapped() {
        let base = "第一段\n\n第二段\n\n第三段";
        let a = "第一段（A改）\n\n第二段\n\n第三段";
        let b = "第一段\n\n第二段\n\n第三段（B改）";
        let ab = merge_blocks(base, a, b);
        let ba = merge_blocks(base, b, a);
        assert_eq!(ab.content(), ba.content(), "交换两端参数必须得到逐字节相同的结果");
        assert_eq!(ab.is_conflict(), ba.is_conflict());
    }

    #[test]
    fn concurrent_insertions_are_symmetric_and_not_duplicated() {
        let base = "锚点";
        let a = "锚点\n\n来自 A 的段落";
        let b = "锚点\n\n来自 B 的段落";
        let ab = merge_blocks(base, a, b);
        let ba = merge_blocks(base, b, a);
        assert_eq!(ab.content(), ba.content());
        let bs = blocks(ab.content());
        assert_eq!(bs.iter().filter(|x| x.as_str() == "来自 A 的段落").count(), 1);
        assert_eq!(bs.iter().filter(|x| x.as_str() == "来自 B 的段落").count(), 1);
    }

    #[test]
    fn merging_with_one_side_unchanged_adopts_the_other_side() {
        let base = "原始内容";
        let changed = "改过的内容";
        assert_eq!(merge_blocks(base, base, changed).content(), changed);
        assert_eq!(merge_blocks(base, changed, base).content(), changed);
    }

    #[test]
    fn merging_an_already_converged_result_is_idempotent() {
        let base = "锚点";
        let a = "锚点\n\nA 新增";
        let b = "锚点\n\nB 新增";
        let converged = merge_blocks(base, a, b).content().to_string();
        let again = merge_blocks(&converged, &converged, &converged);
        assert!(!again.is_conflict());
        assert_eq!(again.content(), converged, "重复同步不得再增长正文");
    }
}
