import { memo, useRef } from "react";
import { getTagStyleVars, type TagStat } from "../features/tags/tagUtils";

interface TagFilterRibbonProps {
  stats: TagStat[];
  totalNoteCount: number;
  activeTags: string[];
  multiSelect: boolean;
  isWallLayout: boolean;
  onToggleTag: (tag: string, forceMulti: boolean) => void;
  onClearTags: () => void;
  onToggleMultiSelect: () => void;
}

/**
 * v1.9.0 瀑布流 / 列表顶部「东方印签筛选轨」：
 * - 单击即刻丝滑切换筛选（再次点击或点「全部」复位），配合 Ctrl/Cmd 或「多选」开关支持多标签交集；
 * - 桌面端滚轮自动横向平顺滚动，移动端单指惯性横滑，胶囊采用中国传统 8 色矿物雅色。
 */
export const TagFilterRibbon = memo(function TagFilterRibbon({
  stats,
  totalNoteCount,
  activeTags,
  multiSelect,
  isWallLayout,
  onToggleTag,
  onClearTags,
  onToggleMultiSelect,
}: TagFilterRibbonProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  if (stats.length === 0) {
    if (!isWallLayout) return null;
    return (
      <div className="px-3 pb-1.5 shrink-0">
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-paper-warm/55 border border-paper-deep/35 text-[10.5px] text-ink-ghost">
          <span className="text-bamboo/80 font-mono font-semibold">#</span>
          <span className="truncate">正文写 #标签 或点笔记「+ 标签」，即可在瀑布流一键筛选</span>
        </div>
      </div>
    );
  }

  const activeSet = new Set(activeTags.map((t) => t.toLowerCase()));
  const hasFilter = activeTags.length > 0;

  return (
    <div className="px-2.5 pb-2 shrink-0 select-none">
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
        className="floral-tag-ribbon flex items-center gap-1.5 overflow-x-auto py-0.5 px-0.5"
        role="tablist"
        aria-label="按印签筛选笔记"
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
          <span>全部</span>
          <span
            className={`text-[9.5px] font-mono tabular-nums ${
              !hasFilter ? "text-cloud/80" : "text-ink-ghost"
            }`}
          >
            {totalNoteCount}
          </span>
        </button>

        {stats.map((stat) => {
          const isActive = activeSet.has(stat.tag.toLowerCase());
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
              title={
                multiSelect
                  ? `多选交集：${isActive ? "取消" : "追加"} #${stat.tag}（${stat.count} 篇）`
                  : `${isActive ? "取消筛选" : "筛选"} #${stat.tag}（${stat.count} 篇 · 按住 Ctrl 可多选）`
              }
              className="floral-tag-pill shrink-0 inline-flex items-center gap-1 h-[25px] px-2.5 rounded-full text-[11px] font-body transition-all duration-200 cursor-pointer active:scale-95"
            >
              <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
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

        {stats.length >= 2 && (
          <button
            type="button"
            onClick={onToggleMultiSelect}
            aria-pressed={multiSelect}
            title={
              multiSelect
                ? "当前为多标签交集筛选（点击切回单选快切）"
                : "开启多标签组合交集筛选"
            }
            className={`shrink-0 inline-flex items-center gap-0.5 h-[25px] px-2 rounded-full text-[10px] font-body transition-all duration-200 cursor-pointer active:scale-95 ${
              multiSelect
                ? "bg-bamboo-mist text-bamboo border border-bamboo/45 font-medium"
                : "text-ink-ghost border border-transparent hover:text-ink-faint hover:bg-paper-warm/70"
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
            <span>多选</span>
          </button>
        )}
      </div>
    </div>
  );
});
