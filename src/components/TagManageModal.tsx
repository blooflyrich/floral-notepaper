import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { NoteMetadata } from "../features/notes/types";
import {
  buildGroupedTagName,
  collectExistingTagGroups,
  countAffectedNotesForTag,
  countChildTags,
  getTagStyleVars,
  normalizeTagName,
  splitTagGroupAndLeaf,
  type TagStat,
} from "../features/tags/tagUtils";

export type TagManageAction =
  | { mode: "rename"; tag: string }
  | { mode: "group"; tag: string }
  | { mode: "merge"; tag: string }
  | { mode: "delete"; tag: string };

interface TagManageModalProps {
  action: TagManageAction | null;
  allTagStats: TagStat[];
  scopedNotes: NoteMetadata[];
  onClose: () => void;
  onConfirmRename: (
    oldTag: string,
    newTag: string,
    includeChildren: boolean,
    isMerge: boolean,
  ) => Promise<void> | void;
  onConfirmDelete: (tag: string, includeChildren: boolean) => Promise<void> | void;
}

/**
 * 全局印签管理弹窗：支持重命名（默认联动子印签、重名自动合并）、合并到已有印签、全局移除印签（绝不删笔记正文）。
 */
export function TagManageModal({
  action,
  allTagStats,
  scopedNotes,
  onClose,
  onConfirmRename,
  onConfirmDelete,
}: TagManageModalProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [mergeQuery, setMergeQuery] = useState("");
  const [selectedMergeTarget, setSelectedMergeTarget] = useState("");
  const [includeChildren, setIncludeChildren] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const targetTag = action?.tag ?? "";
  const childCount = useMemo(
    () => (targetTag ? countChildTags(allTagStats, targetTag) : 0),
    [allTagStats, targetTag],
  );

  useEffect(() => {
    if (!action) return;
    setDraft(action.mode === "group" ? splitTagGroupAndLeaf(action.tag).group : action.tag);
    setMergeQuery("");
    setSelectedMergeTarget("");
    setIncludeChildren(true);
    setSubmitting(false);
    requestAnimationFrame(() => {
      if (action.mode === "rename" || action.mode === "group" || action.mode === "merge") {
        inputRef.current?.focus();
        if (action.mode === "rename" || action.mode === "group") {
          inputRef.current?.select();
        }
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [action, onClose]);

  const normalizedDraft = useMemo(() => normalizeTagName(draft), [draft]);
  const { group: currentGroup, leaf: currentLeaf } = useMemo(
    () => splitTagGroupAndLeaf(targetTag),
    [targetTag],
  );
  const existingGroups = useMemo(() => collectExistingTagGroups(allTagStats), [allTagStats]);
  const groupedPreviewTarget = useMemo(
    () => (targetTag ? buildGroupedTagName(targetTag, draft) : ""),
    [targetTag, draft],
  );
  const existingTagMap = useMemo(() => {
    const map = new Map<string, TagStat>();
    for (const s of allTagStats) {
      map.set(s.tag.toLowerCase(), s);
    }
    return map;
  }, [allTagStats]);

  const renameWillMerge = useMemo(() => {
    if (!action) return false;
    const candidate =
      action.mode === "rename"
        ? normalizedDraft
        : action.mode === "group"
          ? groupedPreviewTarget
          : "";
    if (!candidate) return false;
    const oldLower = action.tag.toLowerCase();
    const newLower = candidate.toLowerCase();
    return newLower !== oldLower && existingTagMap.has(newLower);
  }, [action, normalizedDraft, groupedPreviewTarget, existingTagMap]);

  const affectedCount = useMemo(
    () =>
      targetTag
        ? countAffectedNotesForTag(scopedNotes, targetTag, childCount > 0 ? includeChildren : false)
        : 0,
    [scopedNotes, targetTag, childCount, includeChildren],
  );

  const mergeCandidates = useMemo(() => {
    if (!action || action.mode !== "merge") return [];
    const oldLower = action.tag.toLowerCase();
    const childPrefix = `${oldLower}/`;
    const q = mergeQuery.trim().replace(/^#+/, "").toLowerCase();
    return allTagStats.filter((s) => {
      const lower = s.tag.toLowerCase();
      if (lower === oldLower) return false;
      if (includeChildren && lower.startsWith(childPrefix)) return false;
      if (q && !lower.includes(q)) return false;
      return true;
    });
  }, [action, allTagStats, includeChildren, mergeQuery]);

  if (!action) return null;

  const canSubmit = (() => {
    if (submitting) return false;
    if (action.mode === "rename") {
      return Boolean(normalizedDraft) && normalizedDraft !== action.tag;
    }
    if (action.mode === "group") {
      return (
        Boolean(normalizedDraft) &&
        Boolean(groupedPreviewTarget) &&
        groupedPreviewTarget !== action.tag
      );
    }
    if (action.mode === "merge") {
      return Boolean(selectedMergeTarget);
    }
    return true;
  })();

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const cascade = childCount > 0 ? includeChildren : false;
      if (action.mode === "rename") {
        await onConfirmRename(action.tag, normalizedDraft, cascade, renameWillMerge);
      } else if (action.mode === "group") {
        await onConfirmRename(action.tag, groupedPreviewTarget, true, renameWillMerge);
      } else if (action.mode === "merge") {
        await onConfirmRename(action.tag, selectedMergeTarget, cascade, true);
      } else {
        await onConfirmDelete(action.tag, cascade);
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveFromGroup = async () => {
    if (submitting || !currentGroup || !currentLeaf) return;
    setSubmitting(true);
    try {
      const willMerge = existingTagMap.has(currentLeaf.toLowerCase());
      await onConfirmRename(action.tag, currentLeaf, true, willMerge);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    action.mode === "rename"
      ? t("tags.renameTitle", { defaultValue: "重命名印签" })
      : action.mode === "group"
        ? t("tags.groupTitle", { defaultValue: "归入分组" })
        : action.mode === "merge"
          ? t("tags.mergeTitle", { defaultValue: "合并印签" })
          : t("tags.deleteTitle", { defaultValue: "删除印签" });

  return createPortal(
    <div
      className="fixed inset-0 z-[320] flex items-center justify-center bg-black/35 backdrop-blur-[3px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-paper border border-paper-deep/75 shadow-[0_18px_48px_var(--color-shadow)] p-4 flex flex-col gap-3 animate-dropdown"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[14px] font-display font-semibold text-ink">{title}</h3>
            <div className="mt-1 inline-flex items-center gap-1">
              <span
                style={getTagStyleVars(action.tag)}
                className="floral-tag-pill inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-body"
              >
                <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                <span>{action.tag}</span>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-ink-ghost hover:text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            aria-label={t("common.close", { defaultValue: "关闭" })}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {action.mode === "rename" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-paper-warm/85 border border-paper-deep/65 focus-within:border-bamboo/55">
              <span className="text-[12px] font-mono text-bamboo/80">#</span>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSubmit) {
                    e.preventDefault();
                    void handleConfirm();
                  }
                }}
                placeholder={t("tags.renamePlaceholder", {
                  defaultValue: "输入新印签名（支持 A/B 多级）…",
                })}
                className="flex-1 bg-transparent text-[12px] font-body text-ink placeholder:text-ink-ghost/60 outline-none"
              />
            </div>
            {renameWillMerge && (
              <div className="px-2.5 py-1.5 rounded-xl bg-bamboo-mist/75 border border-bamboo/25 text-[11px] text-bamboo leading-relaxed">
                {t("tags.renameWillMerge", {
                  target: normalizedDraft,
                  defaultValue: `目标印签「#${normalizedDraft}」已存在，确认后将自动合并去重`,
                })}
              </div>
            )}
            <p className="text-[11px] text-ink-ghost">
              {t("tags.renameAffectedHint", {
                count: affectedCount,
                defaultValue: `将更新 ${affectedCount} 篇笔记的印签（不改动正文）`,
              })}
            </p>
          </div>
        )}

        {action.mode === "group" && (
          <div className="flex flex-col gap-2">
            <p className="text-[11.5px] text-ink-faint leading-relaxed">
              {t("tags.groupDesc", {
                tag: action.tag,
                leaf: currentLeaf,
                defaultValue: `将「#${action.tag}」归入某个大类（自动整理为「分组/${currentLeaf}」）：`,
              })}
            </p>
            <div className="flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-paper-warm/85 border border-paper-deep/65 focus-within:border-bamboo/55">
              <span className="text-[11px] font-mono text-bamboo/80">#</span>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSubmit) {
                    e.preventDefault();
                    void handleConfirm();
                  }
                }}
                placeholder={t("tags.groupPlaceholder", {
                  defaultValue: "输入新分组名（如 工作、交易）…",
                })}
                className="flex-1 bg-transparent text-[12px] font-body text-ink placeholder:text-ink-ghost/60 outline-none"
              />
            </div>
            {existingGroups.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-mono text-ink-ghost">
                  {t("tags.groupExisting", { defaultValue: "已有分组" })}
                </span>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto py-0.5">
                  {existingGroups.map((group) => {
                    const active = normalizedDraft.toLowerCase() === group.toLowerCase();
                    return (
                      <button
                        key={group}
                        type="button"
                        data-active={active ? "true" : undefined}
                        style={getTagStyleVars(group)}
                        onClick={() => setDraft(group)}
                        className="floral-tag-pill inline-flex items-center gap-1 h-[24px] px-2.5 rounded-full text-[11px] font-body transition-all cursor-pointer active:scale-95"
                      >
                        <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                        <span>{group}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {normalizedDraft && groupedPreviewTarget !== action.tag && (
              <div className="px-2.5 py-1.5 rounded-xl bg-paper-warm/80 border border-paper-deep/45 text-[11px] text-ink-soft font-mono">
                #{action.tag} → #{groupedPreviewTarget}
              </div>
            )}
            {renameWillMerge && (
              <div className="px-2.5 py-1.5 rounded-xl bg-bamboo-mist/75 border border-bamboo/25 text-[11px] text-bamboo leading-relaxed">
                {t("tags.renameWillMerge", {
                  target: groupedPreviewTarget,
                  defaultValue: `目标印签「#${groupedPreviewTarget}」已存在，确认后将自动合并去重`,
                })}
              </div>
            )}
            {currentGroup && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleRemoveFromGroup()}
                className="self-start text-[11px] text-bamboo hover:underline cursor-pointer"
              >
                {t("tags.groupRemove", {
                  leaf: currentLeaf,
                  defaultValue: `移出分组（恢复为 #${currentLeaf}）`,
                })}
              </button>
            )}
            <p className="text-[11px] text-ink-ghost">
              {t("tags.renameAffectedHint", {
                count: countAffectedNotesForTag(scopedNotes, targetTag, true),
                defaultValue: `将更新 ${countAffectedNotesForTag(scopedNotes, targetTag, true)} 篇笔记的印签（不改动正文）`,
              })}
            </p>
          </div>
        )}

        {action.mode === "merge" && (
          <div className="flex flex-col gap-2">
            <p className="text-[11.5px] text-ink-faint">
              {t("tags.mergeDesc", {
                tag: action.tag,
                defaultValue: `将「#${action.tag}」合并到以下已有印签：`,
              })}
            </p>
            <div className="flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-paper-warm/85 border border-paper-deep/65 focus-within:border-bamboo/55">
              <span className="text-[12px] font-mono text-bamboo/80">#</span>
              <input
                ref={inputRef}
                type="text"
                value={mergeQuery}
                onChange={(e) => setMergeQuery(e.target.value)}
                placeholder={t("tags.searchPlaceholder", { defaultValue: "搜索印签…" })}
                className="flex-1 bg-transparent text-[12px] font-body text-ink placeholder:text-ink-ghost/60 outline-none"
              />
            </div>
            {mergeCandidates.length === 0 ? (
              <div className="py-5 text-center text-[11.5px] text-ink-ghost">
                {t("tags.mergeNoTarget", { defaultValue: "暂无其他可合并的印签" })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto py-0.5">
                {mergeCandidates.map((item) => {
                  const active = selectedMergeTarget.toLowerCase() === item.tag.toLowerCase();
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      data-active={active ? "true" : undefined}
                      style={getTagStyleVars(item.tag)}
                      onClick={() => setSelectedMergeTarget(item.tag)}
                      className="floral-tag-pill inline-flex items-center gap-1 h-[25px] px-2.5 rounded-full text-[11px] font-body transition-all cursor-pointer active:scale-95"
                    >
                      <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                      <span className="max-w-[160px] truncate">{item.tag}</span>
                      <span className="floral-tag-count text-[9.5px] font-mono tabular-nums opacity-70">
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-ink-ghost">
              {t("tags.renameAffectedHint", {
                count: affectedCount,
                defaultValue: `将更新 ${affectedCount} 篇笔记的印签（不改动正文）`,
              })}
            </p>
          </div>
        )}

        {action.mode === "delete" && (
          <p className="text-[12px] text-ink-soft leading-relaxed">
            {t("tags.deleteDesc", {
              count: affectedCount,
              tag: action.tag,
              defaultValue: `将从 ${affectedCount} 篇笔记中移除「#${action.tag}」，不会删除笔记正文。`,
            })}
          </p>
        )}

        {childCount > 0 && action.mode !== "group" && (
          <label className="flex items-center gap-2 text-[11.5px] text-ink-soft cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeChildren}
              onChange={(e) => setIncludeChildren(e.target.checked)}
              className="accent-bamboo rounded cursor-pointer"
            />
            <span>
              {action.mode === "delete"
                ? t("tags.deleteIncludeChildren", {
                    count: childCount,
                    defaultValue: `同时移除其下子印签（${childCount} 个）`,
                  })
                : t("tags.renameIncludeChildren", {
                    count: childCount,
                    defaultValue: `同时更新其下子印签（${childCount} 个）`,
                  })}
            </span>
          </label>
        )}

        <div className="flex items-center justify-end gap-2 pt-1 border-t border-paper-deep/40">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-xl text-[12px] text-ink-faint hover:text-ink hover:bg-paper-warm transition-colors cursor-pointer"
          >
            {t("common.cancel", { defaultValue: "取消" })}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleConfirm()}
            className={`h-8 px-3.5 rounded-xl text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40 ${
              action.mode === "delete"
                ? "bg-red-600/90 text-white hover:bg-red-600"
                : "bg-bamboo text-cloud hover:bg-bamboo-light"
            }`}
          >
            {action.mode === "rename"
              ? t("tags.renameConfirm", { defaultValue: "确认重命名" })
              : action.mode === "group"
                ? t("tags.groupConfirm", { defaultValue: "确认归组" })
                : action.mode === "merge"
                  ? t("tags.mergeConfirm", { defaultValue: "确认合并" })
                  : t("tags.deleteConfirm", { defaultValue: "确认移除" })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
