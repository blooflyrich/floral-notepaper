import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { getTagStyleVars, orderTagsForRibbon, type TagStat } from "../features/tags/tagUtils";
import { TagDirectoryPopover } from "./TagDirectoryPopover";

interface TagFilterRibbonProps {
  stats: TagStat[];
  pinnedTags: string[];
  totalNoteCount: number;
  matchedNoteCount: number;
  activeTags: string[];
  multiSelect: boolean;
  isWallLayout: boolean;
  onToggleTag: (tag: string, forceMulti: boolean) => void;
  onClearTags: () => void;
  onToggleMultiSelect: () => void;
  onTogglePinTag: (tag: string) => void;
  onMovePinnedTag: (tag: string, delta: -1 | 1) => void;
  onRequestRenameTag: (tag: string) => void;
  onRequestGroupTag: (tag: string) => void;
  onRequestMergeTag: (tag: string) => void;
  onRequestDeleteTag: (tag: string) => void;
}

interface TagContextMenuState {
  tag: string;
  x: number;
  y: number;
}

/**
 * 东方印签筛选轨（v4.0.1 升级版）：
 * - 单行极简保留：左侧「全部 N」+ 三段智能排序（已选自动前置 → 置顶常用 → 其余频次降序）；
 * - 右侧固定常驻「展开全部印签」锚点按钮，永不随横滑跑丢，点击弹出紧贴筛选轨下方的悬浮面板（快搜/层级/多选/管理）；
 * - 任意印签胶囊右键可直达「置顶/顺序调整/重命名/合并/删除」。
 */
export const TagFilterRibbon = memo(function TagFilterRibbon({
  stats,
  pinnedTags,
  totalNoteCount,
  matchedNoteCount,
  activeTags,
  multiSelect,
  isWallLayout,
  onToggleTag,
  onClearTags,
  onToggleMultiSelect,
  onTogglePinTag,
  onMovePinnedTag,
  onRequestRenameTag,
  onRequestGroupTag,
  onRequestMergeTag,
  onRequestDeleteTag,
}: TagFilterRibbonProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<TagContextMenuState | null>(null);

  const orderedStats = useMemo(
    () => orderTagsForRibbon(stats, activeTags, pinnedTags),
    [stats, activeTags, pinnedTags],
  );
  const pinnedIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    pinnedTags.forEach((raw, idx) => {
      const key = raw.toLowerCase();
      if (!map.has(key)) map.set(key, idx);
    });
    return map;
  }, [pinnedTags]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  if (stats.length === 0) {
    if (!isWallLayout) return null;
    return (
      <div className="px-3 pb-1.5 shrink-0">
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-paper-warm/55 border border-paper-deep/35 text-[10.5px] text-ink-ghost">
          <span className="text-bamboo/80 font-mono font-semibold">#</span>
          <span className="truncate">
            {t("tags.emptyHint", {
              defaultValue: "正文写 #标签 或点笔记「管理印签」，即可一键筛选",
            })}
          </span>
        </div>
      </div>
    );
  }

  const activeSet = new Set(activeTags.map((tag) => tag.toLowerCase()));
  const hasFilter = activeTags.length > 0;

  const openContextMenu = (tag: string, x: number, y: number) => {
    const clampedX = Math.max(10, Math.min(x, window.innerWidth - 176));
    const clampedY = Math.max(10, Math.min(y, window.innerHeight - 210));
    setContextMenu({ tag, x: clampedX, y: clampedY });
  };

  const menuPinnedIdx = contextMenu ? pinnedIndexMap.get(contextMenu.tag.toLowerCase()) : undefined;
  const menuIsPinned = menuPinnedIdx !== undefined;

  return (
    <div ref={containerRef} className="px-2.5 pb-2 shrink-0 select-none">
      <div className="flex items-center gap-1">
        <div className="relative flex-1 min-w-0">
          <div
            ref={scrollRef}
            onWheel={(e) => {
              const el = scrollRef.current;
              if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
              if (el.scrollWidth > el.clientWidth + 2) {
                e.preventDefault();
                el.scrollLeft += e.deltaY * 0.85;
              }
            }}
            style={{
              WebkitMaskImage:
                "linear-gradient(to right, #000 0%, #000 calc(100% - 16px), transparent 100%)",
              maskImage:
                "linear-gradient(to right, #000 0%, #000 calc(100% - 16px), transparent 100%)",
            }}
            className="floral-tag-ribbon flex items-center gap-1.5 overflow-x-auto py-0.5 pl-0.5 pr-4"
            role="tablist"
            aria-label={t("tags.panelTitle", { defaultValue: "全部印签" })}
          >
            <button
              type="button"
              role="tab"
              aria-selected={!hasFilter}
              onClick={onClearTags}
              className={`floral-tag-all shrink-0 inline-flex items-center gap-1 h-[25px] px-2.5 rounded-full text-[11px] font-body transition-all duration-200 cursor-pointer active:scale-95 ${
                !hasFilter
                  ? "bg-bamboo text-cloud shadow-[0_2px_8px_rgba(45,90,61,0.28)] font-medium"
                  : "bg-paper-warm/80 text-ink-faint border border-paper-deep/50 hover:text-ink hover:border-bamboo/35"
              }`}
            >
              <span>{t("tags.all", { defaultValue: "全部" })}</span>
              <span
                className={`text-[9.5px] font-mono tabular-nums ${
                  !hasFilter ? "text-cloud/80" : "text-ink-ghost"
                }`}
              >
                {totalNoteCount}
              </span>
            </button>

            {orderedStats.map((stat) => {
              const isActive = activeSet.has(stat.tag.toLowerCase());
              const isPinned = pinnedIndexMap.has(stat.tag.toLowerCase());
              const slashIdx = stat.tag.lastIndexOf("/");
              const parentPart = slashIdx > 0 ? stat.tag.slice(0, slashIdx + 1) : "";
              const leafPart = slashIdx > 0 ? stat.tag.slice(slashIdx + 1) : stat.tag;
              return (
                <button
                  key={stat.tag}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-active={isActive ? "true" : undefined}
                  style={getTagStyleVars(stat.tag)}
                  onClick={(e) => onToggleTag(stat.tag, multiSelect || e.ctrlKey || e.metaKey)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openContextMenu(stat.tag, e.clientX, e.clientY);
                  }}
                  title={
                    multiSelect
                      ? `多选交集：${isActive ? "取消" : "追加"} #${stat.tag}（${stat.count} 篇 · 右键管理）`
                      : `${isActive ? "取消筛选" : "筛选"} #${stat.tag}（${stat.count} 篇 · Ctrl 多选 · 右键管理）`
                  }
                  className="floral-tag-pill shrink-0 inline-flex items-center gap-1 h-[25px] px-2.5 rounded-full text-[11px] font-body transition-all duration-200 cursor-pointer active:scale-95"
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
                  <span className="max-w-[120px] truncate">
                    {parentPart ? <span className="opacity-65">{parentPart}</span> : null}
                    <span>{leafPart}</span>
                  </span>
                  <span className="floral-tag-count text-[9.5px] font-mono tabular-nums opacity-70">
                    {stat.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 右侧固定常驻锚点：展开全部印签面板（含搜索/层级/多选/管理） */}
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          aria-expanded={popoverOpen}
          title={t("tags.expandAll", { defaultValue: "展开全部印签" })}
          className={`shrink-0 inline-flex items-center gap-1 h-[25px] px-2 rounded-full text-[10.5px] font-body transition-all duration-150 cursor-pointer active:scale-95 border ${
            popoverOpen || multiSelect
              ? "bg-bamboo-mist text-bamboo border-bamboo/45 font-medium"
              : "bg-paper-warm/85 text-ink-faint border-paper-deep/50 hover:text-ink hover:border-bamboo/35"
          }`}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          {multiSelect ? (
            <span className="text-[10px]">{t("tags.multiSelect", { defaultValue: "多选" })}</span>
          ) : (
            <span className="text-[9.5px] font-mono tabular-nums">{stats.length}</span>
          )}
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-transform duration-150 ${popoverOpen ? "rotate-180" : ""}`}
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>

      <TagDirectoryPopover
        open={popoverOpen}
        anchorEl={containerRef.current}
        stats={stats}
        pinnedTags={pinnedTags}
        activeTags={activeTags}
        multiSelect={multiSelect}
        matchedNoteCount={matchedNoteCount}
        onClose={() => setPopoverOpen(false)}
        onToggleTag={onToggleTag}
        onClearTags={onClearTags}
        onToggleMultiSelect={onToggleMultiSelect}
        onTogglePinTag={onTogglePinTag}
        onMovePinnedTag={onMovePinnedTag}
        onRequestRename={(tag) => {
          setPopoverOpen(false);
          onRequestRenameTag(tag);
        }}
        onRequestMerge={(tag) => {
          setPopoverOpen(false);
          onRequestMergeTag(tag);
        }}
        onRequestDelete={(tag) => {
          setPopoverOpen(false);
          onRequestDeleteTag(tag);
        }}
        onOpenTagContextMenu={openContextMenu}
      />

      {contextMenu &&
        createPortal(
          <div
            data-suji-tag-menu="true"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[310] w-40 rounded-xl bg-paper/96 backdrop-blur-xl border border-paper-deep/75 shadow-[0_12px_32px_var(--color-shadow)] p-1 flex flex-col gap-0.5 text-[11.5px] font-body select-none animate-dropdown"
          >
            <div className="px-2 py-1 text-[10px] font-mono text-ink-ghost truncate border-b border-paper-deep/35">
              #{contextMenu.tag}
            </div>
            <button
              type="button"
              onClick={() => {
                const tag = contextMenu.tag;
                setContextMenu(null);
                onTogglePinTag(tag);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            >
              {menuIsPinned
                ? t("tags.unpin", { defaultValue: "取消置顶" })
                : t("tags.pin", { defaultValue: "置顶到前排" })}
            </button>
            {menuIsPinned && pinnedTags.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={menuPinnedIdx === 0}
                  onClick={() => {
                    const tag = contextMenu.tag;
                    setContextMenu(null);
                    onMovePinnedTag(tag, -1);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm disabled:opacity-35 transition-colors cursor-pointer"
                >
                  {t("tags.moveEarlier", { defaultValue: "往前排" })}
                </button>
                <button
                  type="button"
                  disabled={menuPinnedIdx === pinnedTags.length - 1}
                  onClick={() => {
                    const tag = contextMenu.tag;
                    setContextMenu(null);
                    onMovePinnedTag(tag, 1);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm disabled:opacity-35 transition-colors cursor-pointer"
                >
                  {t("tags.moveLater", { defaultValue: "往后排" })}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                const tag = contextMenu.tag;
                setContextMenu(null);
                setPopoverOpen(false);
                onRequestGroupTag(tag);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            >
              {t("tags.groupInto", { defaultValue: "归入分组…" })}
            </button>
            <button
              type="button"
              onClick={() => {
                const tag = contextMenu.tag;
                setContextMenu(null);
                setPopoverOpen(false);
                onRequestRenameTag(tag);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            >
              {t("tags.rename", { defaultValue: "重命名" })}
            </button>
            <button
              type="button"
              onClick={() => {
                const tag = contextMenu.tag;
                setContextMenu(null);
                setPopoverOpen(false);
                onRequestMergeTag(tag);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            >
              {t("tags.mergeInto", { defaultValue: "合并到…" })}
            </button>
            <div className="my-0.5 h-px bg-paper-deep/35" />
            <button
              type="button"
              onClick={() => {
                const tag = contextMenu.tag;
                setContextMenu(null);
                setPopoverOpen(false);
                onRequestDeleteTag(tag);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg text-red-600 hover:bg-red-500/10 transition-colors cursor-pointer"
            >
              {t("tags.delete", { defaultValue: "删除印签" })}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
});
