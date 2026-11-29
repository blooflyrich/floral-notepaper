import type { MouseEvent, ReactNode } from "react";
import type { TFunction } from "i18next";
import type { NoteMetadata } from "../features/notes/types";
import {
  categoryAncestors,
  displayPreview,
  formatShortDate,
  formatTime,
  getDisplayTitle,
  type CategoryNode,
} from "../features/notes/noteUtils";

function renderHighlightedText(text: string, query?: string): ReactNode {
  const terms = (query ?? "")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  if (!text || terms.length === 0) return text;
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "giu");
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="bg-bamboo/18 text-bamboo font-medium rounded-[3px] px-0.5"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

interface NoteListCardProps {
  note: NoteMetadata;
  isSelected: boolean;
  isHovered: boolean;
  compact?: boolean;
  showCategoryBadge?: boolean;
  snippetOverride?: string;
  highlightQuery?: string;
  t: TFunction;
  onSelect: (id: string) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, noteId: string) => void;
  onHoverChange: (id: string | null) => void;
}

/** 侧栏单篇笔记卡片：快速 150ms 悬停反馈 + 左侧竹青选中指示条 + 普通笔记标识。 */
export function NoteListCard({
  note,
  isSelected,
  isHovered,
  compact = false,
  showCategoryBadge = false,
  snippetOverride,
  highlightQuery,
  t,
  onSelect,
  onContextMenu,
  onHoverChange,
}: NoteListCardProps) {
  const previewText =
    displayPreview(snippetOverride ?? note.preview) ||
    t("common.blankNote", { defaultValue: "空白笔记" });
  const isPlain = note.kind === "plain";

  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", note.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onSelect(note.id)}
      onContextMenu={(event) => onContextMenu(event, note.id)}
      onMouseEnter={() => onHoverChange(note.id)}
      onMouseLeave={() => onHoverChange(null)}
      className={`w-full text-left rounded-xl transition-all duration-150 ease-out cursor-pointer group relative ${
        compact ? "px-2.5 py-2" : "px-3 py-2.5"
      } ${
        isSelected
          ? "bg-bamboo-mist/85 ring-1 ring-bamboo/15 shadow-[0_1px_2px_var(--color-shadow)]"
          : isHovered
            ? "bg-paper-warm/75"
            : "bg-transparent hover:bg-paper-warm/65"
      }`}
    >
      <div
        className={`absolute left-0 top-1/2 -translate-y-1/2 w-[3px] rounded-r-full bg-bamboo transition-all duration-150 ${
          isSelected ? "h-5 opacity-100" : "h-0 opacity-0"
        }`}
      />
      <div className="flex items-baseline justify-between gap-2 mb-0.5">
        <span
          className={`text-[13px] font-display font-medium truncate transition-colors duration-150 ${
            isSelected ? "text-bamboo" : "text-ink-soft group-hover:text-ink"
          }`}
        >
          {renderHighlightedText(getDisplayTitle(note, t), highlightQuery)}
        </span>
        <span className="text-[10px] text-ink-ghost font-mono tabular-nums shrink-0">
          {formatShortDate(note.updatedAt)}
        </span>
      </div>
      <p className="text-[11px] text-ink-ghost leading-relaxed line-clamp-2 group-hover:text-ink-faint transition-colors duration-150">
        {renderHighlightedText(previewText, highlightQuery)}
      </p>
      <div className="flex items-center gap-1.5 mt-1.5 min-w-0">
        <span className="text-[10px] text-ink-ghost/70 font-mono tabular-nums shrink-0">
          {formatTime(note.updatedAt)}
        </span>
        <span className="text-[10px] text-ink-ghost/40 shrink-0">·</span>
        <span className="text-[10px] text-ink-ghost/70 font-mono tabular-nums shrink-0">
          {t("common.wordCount", {
            count: note.wordCount,
            defaultValue: "{{count}} 字",
          })}
        </span>
        {isPlain ? (
          <span
            className="px-1.5 py-[1px] rounded text-[9px] font-body bg-bamboo/10 text-bamboo/75 shrink-0"
            title={t("main.sidebar.kindPlain", { defaultValue: "普通笔记" })}
          >
            {t("main.sidebar.kindPlainBadge", { defaultValue: "富文本" })}
          </span>
        ) : null}
        {showCategoryBadge && note.category ? (
          <span
            className="ml-auto truncate max-w-[110px] px-1.5 py-[1px] rounded bg-paper-deep/45 text-[9.5px] font-body text-bamboo/75"
            title={note.category}
          >
            {note.category.split("/").pop()}
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface CategoryBreadcrumbBarProps {
  activeCategory: string;
  onSelectCategory: (category: string) => void;
  t: TFunction;
}

/** 可逐级点击跳回父级的路径面包屑条（借鉴 Bear / Notion / Craft）。 */
export function CategoryBreadcrumbBar({
  activeCategory,
  onSelectCategory,
  t,
}: CategoryBreadcrumbBarProps) {
  if (!activeCategory) return null;
  const ancestors = categoryAncestors(activeCategory);

  return (
    <div className="mx-3 mb-2 flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-bamboo-mist/65 border border-bamboo/18">
      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-0.5 text-[11px] font-body">
        <button
          type="button"
          onClick={() => onSelectCategory("")}
          className="px-1 py-0.5 rounded text-ink-faint hover:text-bamboo hover:bg-bamboo/10 transition-colors cursor-pointer"
        >
          {t("main.category.allShort", { defaultValue: "全部" })}
        </button>
        {ancestors.map((path, index) => {
          const name = path.split("/").pop() ?? path;
          const isLast = index === ancestors.length - 1;
          return (
            <span key={path} className="inline-flex items-center gap-0.5 min-w-0">
              <span className="text-bamboo/35 select-none text-[10px]">›</span>
              {isLast ? (
                <span
                  className="px-1 py-0.5 rounded font-medium text-bamboo truncate max-w-[140px]"
                  title={path}
                >
                  {name}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectCategory(path)}
                  className="px-1 py-0.5 rounded text-ink-soft hover:text-bamboo hover:bg-bamboo/10 transition-colors truncate max-w-[96px] cursor-pointer"
                  title={path}
                >
                  {name}
                </button>
              )}
            </span>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => onSelectCategory("")}
        className="w-5 h-5 shrink-0 flex items-center justify-center rounded-md text-bamboo/60 hover:text-bamboo hover:bg-bamboo/15 transition-colors cursor-pointer"
        title={t("main.category.allNotes", { defaultValue: "全部笔记" })}
        aria-label={t("main.category.allNotes", { defaultValue: "全部笔记" })}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

interface CategoryTreeSectionProps {
  tree: CategoryNode[];
  notesByCategory: Map<string, NoteMetadata[]>;
  selectedId: string | null;
  hoveredId: string | null;
  activeCategory: string;
  collapsedCategories: Set<string>;
  forceExpandPaths: Set<string>;
  dragOverCategory: string | null;
  renamingCategory: string | null;
  renameCategoryValue: string;
  creatingSubcategoryParent: string | null;
  subcategoryInputValue: string;
  isMobile: boolean;
  searchQuery?: string;
  searchSnippets?: Map<string, string>;
  t: TFunction;
  onToggleCollapse: (path: string) => void;
  onToggleFilter: (path: string) => void;
  onOpenCategoryMenu: (event: MouseEvent<HTMLElement>, path: string) => void;
  onDragOverCategory: (path: string | null) => void;
  onDropNoteToCategory: (noteId: string, category: string) => void;
  onRenameValueChange: (value: string) => void;
  onCommitRename: (oldPath: string) => void;
  onCancelRename: () => void;
  onStartCreateSubcategory: (parentPath: string) => void;
  onSubcategoryInputChange: (value: string) => void;
  onCommitCreateSubcategory: (parentPath: string) => void;
  onCancelCreateSubcategory: () => void;
  onSelectNote: (id: string) => void;
  onOpenNoteMenu: (event: MouseEvent<HTMLElement>, noteId: string) => void;
  onHoverNoteChange: (id: string | null) => void;
}

/**
 * v1.3.8：嵌套式分类目录树（借鉴 Obsidian / Bear / 思源笔记）。
 * - 子级目录缩进在父级容器内，附细竹青竖向层级导引线；
 * - 折叠父目录联动收起全部子目录与笔记；
 * - 节点右侧展示含子目录的总篇数徽章，悬停提供「新建子分类」与「漏斗筛选」快捷操作。
 */
export function CategoryTreeSection({
  tree,
  notesByCategory,
  selectedId,
  hoveredId,
  activeCategory,
  collapsedCategories,
  forceExpandPaths,
  dragOverCategory,
  renamingCategory,
  renameCategoryValue,
  creatingSubcategoryParent,
  subcategoryInputValue,
  isMobile,
  searchQuery,
  searchSnippets,
  t,
  onToggleCollapse,
  onToggleFilter,
  onOpenCategoryMenu,
  onDragOverCategory,
  onDropNoteToCategory,
  onRenameValueChange,
  onCommitRename,
  onCancelRename,
  onStartCreateSubcategory,
  onSubcategoryInputChange,
  onCommitCreateSubcategory,
  onCancelCreateSubcategory,
  onSelectNote,
  onOpenNoteMenu,
  onHoverNoteChange,
}: CategoryTreeSectionProps) {
  const filterLabel = t("main.category.filterBy", { defaultValue: "只看这个分类" });
  const newSubLabel = t("main.category.newSubcategory", { defaultValue: "新建子分类" });

  const renderNode = (node: CategoryNode) => {
    const directNotes = notesByCategory.get(node.path) ?? [];
    const isCreatingChildHere = creatingSubcategoryParent === node.path;
    const isCollapsed =
      !isCreatingChildHere &&
      !forceExpandPaths.has(node.path) &&
      collapsedCategories.has(node.path);
    const isFiltering = activeCategory === node.path;
    const isDragTarget = dragOverCategory === node.path;
    const hasChildren = node.children.length > 0;
    const isTrulyEmpty = !hasChildren && directNotes.length === 0 && !isCreatingChildHere;

    return (
      <div key={node.path} className="select-none">
        <div
          className={`flex items-center gap-1.5 rounded-lg px-2 transition-all duration-150 ease-out cursor-pointer group/cat ${
            isMobile ? "min-h-[38px] py-1.5" : "py-1.5"
          } ${
            isDragTarget
              ? "bg-bamboo/15 ring-1 ring-bamboo/35"
              : isFiltering
                ? "bg-bamboo-mist/85 text-bamboo ring-1 ring-bamboo/18"
                : !isCollapsed && node.depth === 0
                  ? "bg-paper-warm/55 hover:bg-paper-warm/90"
                  : "hover:bg-paper-warm/75"
          }`}
          title={node.path}
          onClick={() => onToggleCollapse(node.path)}
          onContextMenu={(e) => onOpenCategoryMenu(e, node.path)}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            onDragOverCategory(node.path);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              onDragOverCategory(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            onDragOverCategory(null);
            const noteId = e.dataTransfer.getData("text/plain");
            if (noteId) onDropNoteToCategory(noteId, node.path);
          }}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`shrink-0 transition-transform duration-200 ${
              isFiltering ? "text-bamboo" : "text-ink-ghost group-hover/cat:text-bamboo/70"
            } ${isCollapsed ? "" : "rotate-90"}`}
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>

          {isCollapsed ? (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`shrink-0 transition-colors duration-150 ${
                isFiltering ? "text-bamboo" : "text-bamboo/60 group-hover/cat:text-bamboo/85"
              }`}
            >
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
          ) : (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 text-bamboo/85 transition-colors duration-150"
            >
              <path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v1H2V6z" />
              <path d="M2 9h20l-2 10a2 2 0 0 1-2 1.6H6a2 2 0 0 1-2-1.6L2 9z" />
            </svg>
          )}

          {renamingCategory === node.path ? (
            <input
              type="text"
              autoFocus
              value={renameCategoryValue}
              onChange={(e) => onRenameValueChange(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") onCommitRename(node.path);
                if (e.key === "Escape") onCancelRename();
              }}
              onBlur={() => onCommitRename(node.path)}
              onClick={(e) => e.stopPropagation()}
              className="flex-1 min-w-0 px-1.5 py-0.5 text-[11.5px] font-body text-ink bg-cloud border border-bamboo/40 rounded"
            />
          ) : (
            <span
              className={`flex-1 min-w-0 truncate transition-colors duration-150 ${
                node.depth === 0
                  ? "text-[12.5px] font-medium"
                  : "text-[12px] font-normal"
              } ${
                isFiltering
                  ? "text-bamboo font-medium"
                  : "text-ink-soft group-hover/cat:text-ink"
              }`}
            >
              {node.name}
            </span>
          )}

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStartCreateSubcategory(node.path);
              }}
              className={`w-5 h-5 flex items-center justify-center rounded text-ink-ghost hover:text-bamboo hover:bg-bamboo-mist/70 transition-all duration-150 cursor-pointer ${
                isMobile ? "opacity-75" : "opacity-0 group-hover/cat:opacity-100 focus:opacity-100"
              }`}
              title={newSubLabel}
              aria-label={newSubLabel}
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
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>

            <span
              className={`min-w-[18px] text-center px-1.5 py-[1px] rounded-full text-[10px] font-mono tabular-nums transition-colors duration-150 ${
                isFiltering
                  ? "bg-bamboo/20 text-bamboo"
                  : node.totalCount > 0
                    ? "bg-bamboo/8 text-bamboo/75"
                    : "text-ink-ghost/65"
              }`}
            >
              {node.totalCount}
            </span>

            <button
              type="button"
              data-testid={`category-filter-${node.path}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFilter(node.path);
              }}
              className={`w-5 h-5 flex items-center justify-center rounded cursor-pointer transition-all duration-150 ${
                isFiltering
                  ? "bg-bamboo/25 text-bamboo opacity-100"
                  : isMobile
                    ? "text-bamboo/55 hover:text-bamboo hover:bg-bamboo-mist/60"
                    : "text-bamboo/45 opacity-0 group-hover/cat:opacity-100 focus:opacity-100 hover:text-bamboo hover:bg-bamboo-mist/60"
              }`}
              title={isFiltering ? `${filterLabel}（再次点击取消）` : filterLabel}
              aria-label={isFiltering ? `${filterLabel}（再次点击取消）` : filterLabel}
              aria-pressed={isFiltering}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 5h18l-7 8v6l-4 2v-8L3 5z" />
              </svg>
            </button>
          </div>
        </div>

        <div className={`category-body ${isCollapsed ? "" : "expanded"}`}>
          <div className="category-body-inner">
            <div
              className={`ml-[13px] pl-2.5 mt-0.5 mb-1 border-l transition-colors duration-150 space-y-0.5 ${
                isDragTarget ? "border-bamboo/45" : "border-bamboo/15 hover:border-bamboo/30"
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                onDragOverCategory(node.path);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  onDragOverCategory(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                onDragOverCategory(null);
                const noteId = e.dataTransfer.getData("text/plain");
                if (noteId) onDropNoteToCategory(noteId, node.path);
              }}
            >
              {isCreatingChildHere && (
                <div className="py-1 pr-1">
                  <input
                    type="text"
                    autoFocus
                    value={subcategoryInputValue}
                    onChange={(e) => onSubcategoryInputChange(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") onCommitCreateSubcategory(node.path);
                      if (e.key === "Escape") onCancelCreateSubcategory();
                    }}
                    onBlur={() => onCommitCreateSubcategory(node.path)}
                    placeholder={t("main.category.subcategoryPlaceholder", {
                      parent: node.name,
                      defaultValue: "在「{{parent}}」下新建子分类…",
                    })}
                    className="w-full px-2 h-7 rounded-lg text-[11.5px] font-body text-ink bg-cloud border border-bamboo/35 placeholder:text-ink-ghost/65"
                  />
                </div>
              )}

              {node.children.map((child) => renderNode(child))}

              {directNotes.map((note) => (
                <NoteListCard
                  key={note.id}
                  note={note}
                  isSelected={note.id === selectedId}
                  isHovered={note.id === hoveredId}
                  compact
                  showCategoryBadge={false}
                  snippetOverride={searchSnippets?.get(note.id)}
                  highlightQuery={searchQuery}
                  t={t}
                  onSelect={onSelectNote}
                  onContextMenu={onOpenNoteMenu}
                  onHoverChange={onHoverNoteChange}
                />
              ))}

              {isTrulyEmpty ? (
                <div className="px-2 py-2 text-[11px] text-ink-ghost/55 font-body">
                  {t("main.category.emptyFolder", { defaultValue: "空文件夹" })}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return <div className="space-y-0.5 px-1">{tree.map((node) => renderNode(node))}</div>;
}
