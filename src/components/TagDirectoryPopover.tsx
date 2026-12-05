import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  filterTagStats,
  getTagStyleVars,
  groupTagStatsByHierarchy,
  resolveScopedPinnedStats,
  sortTagStats,
  type TagSortMode,
  type TagStat,
} from "../features/tags/tagUtils";

interface TagDirectoryPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  stats: TagStat[];
  pinnedTags: string[];
  activeTags: string[];
  multiSelect: boolean;
  matchedNoteCount: number;
  onClose: () => void;
  onToggleTag: (tag: string, forceMulti: boolean) => void;
  onClearTags: () => void;
  onToggleMultiSelect: () => void;
  onTogglePinTag: (tag: string) => void;
  onMovePinnedTag: (tag: string, delta: -1 | 1) => void;
  onRequestRename: (tag: string) => void;
  onRequestMerge: (tag: string) => void;
  onRequestDelete: (tag: string) => void;
  onOpenTagContextMenu: (tag: string, x: number, y: number) => void;
}

/**
 * PC 端紧贴印签筛选轨下方的悬浮印签目录与管理面板（Popover）：
 * - Portal 渲染并基于 anchorEl 坐标贴合，不受窄侧栏裁切；
 * - 支持实时搜索、频次/层级/名称切换、多选交集、置顶区顺序微调以及一键管理入口。
 */
export function TagDirectoryPopover({
  open,
  anchorEl,
  stats,
  pinnedTags,
  activeTags,
  multiSelect,
  matchedNoteCount,
  onClose,
  onToggleTag,
  onClearTags,
  onToggleMultiSelect,
  onTogglePinTag,
  onMovePinnedTag,
  onRequestRename,
  onRequestMerge,
  onRequestDelete,
  onOpenTagContextMenu,
}: TagDirectoryPopoverProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<TagSortMode>("frequency");
  const [manageMode, setManageMode] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 120,
    left: 12,
    width: 368,
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!open || !anchorEl) return;
    const updatePosition = () => {
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(380, Math.max(300, vw - 24));
      const left = Math.max(12, Math.min(rect.left, vw - width - 12));
      const top = Math.max(12, Math.min(rect.bottom + 6, vh - 260));
      setPos({ top, left, width });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [open, anchorEl]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setManageMode(false);
    requestAnimationFrame(() => searchInputRef.current?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      // 放行在右键菜单或管理弹窗内的点击
      if ((target as HTMLElement).closest?.("[data-suji-tag-menu='true']")) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown, true);
    };
  }, [open, anchorEl, onClose]);

  const activeSet = useMemo(
    () => new Set(activeTags.map((tag) => tag.toLowerCase())),
    [activeTags],
  );
  const pinnedSet = useMemo(
    () => new Set(pinnedTags.map((tag) => tag.toLowerCase())),
    [pinnedTags],
  );
  const scopedPinned = useMemo(
    () => resolveScopedPinnedStats(stats, pinnedTags),
    [stats, pinnedTags],
  );
  const filteredStats = useMemo(() => filterTagStats(stats, query), [stats, query]);
  const flatSorted = useMemo(
    () =>
      sortMode === "hierarchy" ? filteredStats : sortTagStats(filteredStats, sortMode, pinnedTags),
    [filteredStats, sortMode, pinnedTags],
  );
  const hierarchyGroups = useMemo(
    () => (sortMode === "hierarchy" ? groupTagStatsByHierarchy(filteredStats, pinnedTags) : []),
    [filteredStats, sortMode, pinnedTags],
  );

  if (!open) return null;

  const hasQuery = query.trim().length > 0;
  const maxBodyHeight = Math.max(200, window.innerHeight - pos.top - 168);

  const handlePillClick = (tag: string, e: React.MouseEvent) => {
    if (manageMode) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      onOpenTagContextMenu(tag, rect.left, rect.bottom + 4);
      return;
    }
    const useMulti = multiSelect || e.ctrlKey || e.metaKey;
    onToggleTag(tag, useMulti);
    if (!useMulti) {
      onClose();
    }
  };

  const renderPill = (stat: TagStat, showLabel?: string) => {
    const isActive = activeSet.has(stat.tag.toLowerCase());
    const isPinned = pinnedSet.has(stat.tag.toLowerCase());
    const slashIdx = stat.tag.lastIndexOf("/");
    const parentPart = !showLabel && slashIdx > 0 ? stat.tag.slice(0, slashIdx + 1) : "";
    const leafPart = showLabel ?? (slashIdx > 0 ? stat.tag.slice(slashIdx + 1) : stat.tag);

    return (
      <button
        key={stat.tag}
        type="button"
        data-active={isActive ? "true" : undefined}
        style={getTagStyleVars(stat.tag)}
        onClick={(e) => handlePillClick(stat.tag, e)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenTagContextMenu(stat.tag, e.clientX, e.clientY);
        }}
        className="floral-tag-pill inline-flex items-center gap-1 h-[25px] px-2.5 rounded-full text-[11px] font-body transition-all duration-150 cursor-pointer active:scale-95"
      >
        {isPinned ? (
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="shrink-0 opacity-85"
            aria-hidden="true"
          >
            <path d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z" />
          </svg>
        ) : (
          <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
        )}
        <span className="max-w-[148px] truncate">
          {parentPart ? <span className="opacity-65">{parentPart}</span> : null}
          <span>{leafPart}</span>
        </span>
        <span className="floral-tag-count text-[9.5px] font-mono tabular-nums opacity-70">
          {stat.count}
        </span>
      </button>
    );
  };

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={t("tags.panelTitle", { defaultValue: "全部印签" })}
      style={{ top: pos.top, left: pos.left, width: pos.width }}
      className="fixed z-[270] rounded-2xl bg-paper/96 backdrop-blur-xl border border-paper-deep/75 shadow-[0_18px_46px_var(--color-shadow)] p-3 flex flex-col gap-2.5 select-none animate-dropdown"
    >
      {/* 顶栏：标题 + 多选 + 管理 + 关闭 */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[12.5px] font-display font-semibold text-ink truncate">
            {t("tags.panelTitle", { defaultValue: "全部印签" })}
          </span>
          <span className="text-[10.5px] font-mono tabular-nums text-ink-ghost">
            {stats.length}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {stats.length >= 2 && (
            <button
              type="button"
              onClick={onToggleMultiSelect}
              aria-pressed={multiSelect}
              className={`h-6 px-2 rounded-full text-[10.5px] font-body inline-flex items-center gap-1 transition-colors cursor-pointer ${
                multiSelect
                  ? "bg-bamboo-mist text-bamboo border border-bamboo/40 font-medium"
                  : "text-ink-faint hover:text-ink hover:bg-paper-warm/80"
              }`}
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="9 11 12 14 22 4" />
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
              </svg>
              <span>{t("tags.multiSelect", { defaultValue: "多选" })}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setManageMode((v) => !v)}
            aria-pressed={manageMode}
            className={`h-6 px-2 rounded-full text-[10.5px] font-body transition-colors cursor-pointer ${
              manageMode
                ? "bg-bamboo text-cloud font-medium"
                : "text-ink-faint hover:text-ink hover:bg-paper-warm/80"
            }`}
          >
            {manageMode
              ? t("tags.done", { defaultValue: "完成" })
              : t("tags.manage", { defaultValue: "管理" })}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-ink-ghost hover:text-ink hover:bg-paper-warm/80 transition-colors cursor-pointer"
            aria-label={t("common.close", { defaultValue: "关闭" })}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* 迷你搜索框 + 排序/视图切换 */}
      <div className="flex items-center gap-1.5">
        <div className="flex-1 flex items-center gap-1.5 h-7 px-2.5 rounded-xl bg-paper-warm/85 border border-paper-deep/55 focus-within:border-bamboo/50">
          <span className="text-[11px] font-mono text-bamboo/75">#</span>
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filteredStats.length === 1 && !manageMode) {
                e.preventDefault();
                onToggleTag(filteredStats[0].tag, multiSelect);
                if (!multiSelect) onClose();
              }
            }}
            placeholder={t("tags.searchPlaceholder", { defaultValue: "搜索印签…" })}
            className="flex-1 min-w-0 bg-transparent text-[11.5px] font-body text-ink placeholder:text-ink-ghost/65 outline-none"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-ink-ghost hover:text-ink cursor-pointer"
              aria-label={t("tags.clearFilter", { defaultValue: "清空" })}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
        <div className="inline-flex items-center p-0.5 rounded-xl bg-paper-warm/80 border border-paper-deep/45 shrink-0">
          {(
            [
              ["frequency", t("tags.sortFrequency", { defaultValue: "频次" })],
              ["hierarchy", t("tags.sortHierarchy", { defaultValue: "层级" })],
              ["name", t("tags.sortName", { defaultValue: "名称" })],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setSortMode(mode)}
              className={`h-6 px-2 rounded-lg text-[10.5px] font-body transition-colors cursor-pointer ${
                sortMode === mode
                  ? "bg-paper text-bamboo font-medium shadow-xs"
                  : "text-ink-ghost hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {manageMode && (
        <div className="text-[10.5px] text-bamboo/90 bg-bamboo-mist/60 border border-bamboo/20 rounded-xl px-2.5 py-1.5">
          {t("tags.manageHint", { defaultValue: "点选印签可置顶、排序、重命名、合并或删除" })}
        </div>
      )}

      {/* 主体滚动区 */}
      <div
        style={{ maxHeight: maxBodyHeight }}
        className="overflow-y-auto pr-0.5 flex flex-col gap-2.5"
      >
        {/* 置顶常用区（支持直接调整同步顺序） */}
        {!hasQuery && scopedPinned.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] font-mono text-ink-ghost flex items-center justify-between">
              <span>{t("tags.pinnedSection", { defaultValue: "置顶常用" })}</span>
              <span>{scopedPinned.length}</span>
            </div>
            {manageMode ? (
              <div className="flex flex-col gap-1">
                {scopedPinned.map((stat, idx) => (
                  <div
                    key={stat.tag}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-xl bg-paper-warm/75 border border-paper-deep/45"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        style={getTagStyleVars(stat.tag)}
                        className="floral-tag-pill inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-body min-w-0"
                      >
                        <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                        <span className="truncate max-w-[130px]">{stat.tag}</span>
                        <span className="text-[9.5px] font-mono opacity-70">{stat.count}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onMovePinnedTag(stat.tag, -1)}
                        title={t("tags.moveEarlier", { defaultValue: "往前排" })}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-ink-faint hover:text-ink hover:bg-paper disabled:opacity-30 cursor-pointer"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === scopedPinned.length - 1}
                        onClick={() => onMovePinnedTag(stat.tag, 1)}
                        title={t("tags.moveLater", { defaultValue: "往后排" })}
                        className="w-6 h-6 rounded-md flex items-center justify-center text-ink-faint hover:text-ink hover:bg-paper disabled:opacity-30 cursor-pointer"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => onTogglePinTag(stat.tag)}
                        title={t("tags.unpin", { defaultValue: "取消置顶" })}
                        className="h-6 px-1.5 rounded-md text-[10px] text-ink-faint hover:text-bamboo hover:bg-paper cursor-pointer"
                      >
                        {t("tags.unpin", { defaultValue: "取消置顶" })}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRequestRename(stat.tag)}
                        title={t("tags.rename", { defaultValue: "重命名" })}
                        className="h-6 px-1.5 rounded-md text-[10px] text-ink-faint hover:text-ink hover:bg-paper cursor-pointer"
                      >
                        {t("tags.rename", { defaultValue: "重命名" })}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {scopedPinned.map((stat) => renderPill(stat))}
              </div>
            )}
          </div>
        )}

        {/* 全部印签列表 */}
        {filteredStats.length === 0 ? (
          <div className="py-6 text-center text-[11.5px] text-ink-ghost">
            {t("tags.noMatches", { defaultValue: "没有匹配的印签" })}
          </div>
        ) : sortMode === "hierarchy" ? (
          <div className="flex flex-col gap-2">
            {!hierarchyGroups.some((g) => g.children.length > 0) && (
              <div className="px-2.5 py-1.5 rounded-xl bg-bamboo-mist/55 border border-bamboo/20 text-[10.5px] text-bamboo/90 leading-relaxed">
                {t("tags.hierarchyEmptyHint", {
                  defaultValue: "右键或长按印签点「归入分组…」，即可无需手打 / 自动按大类整理",
                })}
              </div>
            )}
            {hierarchyGroups.map((group) => {
              const hasFamily = group.children.length > 0;
              const rootActive = activeSet.has(group.root.toLowerCase());
              if (!hasFamily && group.rootStat) {
                return null;
              }
              return (
                <div
                  key={group.root}
                  className="rounded-xl bg-paper-warm/55 border border-paper-deep/40 p-2 flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-active={rootActive ? "true" : undefined}
                      style={getTagStyleVars(group.root)}
                      onClick={(e) => handlePillClick(group.root, e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTagContextMenu(group.root, e.clientX, e.clientY);
                      }}
                      className="floral-tag-pill inline-flex items-center gap-1 h-[24px] px-2.5 rounded-full text-[11px] font-medium font-body transition-all cursor-pointer active:scale-95"
                    >
                      <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                      <span>{group.root}</span>
                      <span className="floral-tag-count text-[9.5px] font-mono tabular-nums opacity-70">
                        {group.rootStat ? group.rootStat.count : group.totalMentions}
                      </span>
                    </button>
                    <span className="text-[9.5px] font-mono text-ink-ghost">
                      +{group.children.length}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pl-2 border-l border-paper-deep/50">
                    {group.children.map((child) =>
                      renderPill(child, child.tag.slice(group.root.length + 1)),
                    )}
                  </div>
                </div>
              );
            })}
            {/* 无子级的独立单层印签紧凑排列在下方 */}
            {hierarchyGroups.some((g) => g.children.length === 0 && g.rootStat) && (
              <div className="flex flex-col gap-1.5">
                {hierarchyGroups.some((g) => g.children.length > 0) && (
                  <div className="text-[10px] font-mono text-ink-ghost">
                    {t("tags.otherSection", { defaultValue: "其他印签" })}
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {hierarchyGroups
                    .filter((g) => g.children.length === 0 && g.rootStat)
                    .map((g) => renderPill(g.rootStat!))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {!hasQuery && scopedPinned.length > 0 && (
              <div className="text-[10px] font-mono text-ink-ghost">
                {t("tags.allSection", { defaultValue: "全部印签" })}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {flatSorted.map((stat) =>
                manageMode ? (
                  <div
                    key={stat.tag}
                    className="inline-flex items-center gap-0.5 pr-1 rounded-full bg-paper-warm/75 border border-paper-deep/45"
                  >
                    {renderPill(stat)}
                    <button
                      type="button"
                      onClick={() => onTogglePinTag(stat.tag)}
                      title={
                        pinnedSet.has(stat.tag.toLowerCase())
                          ? t("tags.unpin", { defaultValue: "取消置顶" })
                          : t("tags.pin", { defaultValue: "置顶到前排" })
                      }
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] text-ink-faint hover:text-bamboo hover:bg-paper cursor-pointer"
                    >
                      {pinnedSet.has(stat.tag.toLowerCase()) ? "★" : "☆"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestMerge(stat.tag)}
                      title={t("tags.mergeInto", { defaultValue: "合并到…" })}
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] text-ink-faint hover:text-ink hover:bg-paper cursor-pointer"
                    >
                      ⇄
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestDelete(stat.tag)}
                      title={t("tags.delete", { defaultValue: "删除印签" })}
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] text-ink-faint hover:text-red-600 hover:bg-paper cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ) : (
                  renderPill(stat)
                ),
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底栏：筛选摘要与清空/完成 */}
      {(activeTags.length > 0 || multiSelect) && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-paper-deep/40">
          <span className="text-[10.5px] font-mono text-ink-faint truncate">
            {t("tags.selectedSummary", {
              selected: activeTags.length,
              notes: matchedNoteCount,
              defaultValue: `已选 ${activeTags.length} 个 · 命中 ${matchedNoteCount} 篇`,
            })}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeTags.length > 0 && (
              <button
                type="button"
                onClick={onClearTags}
                className="h-6 px-2 rounded-lg text-[10.5px] text-ink-faint hover:text-ink hover:bg-paper-warm cursor-pointer"
              >
                {t("tags.clearFilter", { defaultValue: "清空" })}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-6 px-2.5 rounded-lg bg-bamboo text-cloud text-[10.5px] font-medium hover:bg-bamboo-light cursor-pointer"
            >
              {t("tags.done", { defaultValue: "完成" })}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
