import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NoteMetadata } from "../features/notes/types";
import {
  buildCategoryTree,
  flattenCategoryTree,
  type CategoryNode,
} from "../features/notes/noteUtils";

interface CategoryBrowserProps {
  notes: NoteMetadata[];
  categories: string[];
  activeCategory: string;
  onSelect: (category: string) => void;
  onCreateNoteInCategory?: (category: string) => void;
  onClose: () => void;
}

/** v1.3.8 / v3.1.1：统一树形分类浏览页，与侧栏共享层级导引线、开合文件夹图标、一键展收与任意分类直建笔记。 */
export function CategoryBrowser({
  notes,
  categories,
  activeCategory,
  onSelect,
  onCreateNoteInCategory,
  onClose,
}: CategoryBrowserProps) {
  const { t } = useTranslation();
  const tree = useMemo(() => buildCategoryTree(notes, categories), [notes, categories]);
  const allExpandablePaths = useMemo(
    () =>
      flattenCategoryTree(tree)
        .filter((n) => n.children.length > 0)
        .map((n) => n.path),
    [tree],
  );
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(allExpandablePaths));

  const allExpanded =
    allExpandablePaths.length > 0 && allExpandablePaths.every((path) => expanded.has(path));

  const toggleAll = () => {
    setExpanded(allExpanded ? new Set() : new Set(allExpandablePaths));
  };

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const select = (path: string) => {
    onSelect(path);
    onClose();
  };

  const renderNode = (node: CategoryNode) => {
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(node.path);
    const isActive = activeCategory === node.path;

    return (
      <div key={node.path}>
        <div
          className={`flex items-center gap-1.5 py-2 px-2 rounded-xl transition-all duration-150 cursor-pointer group ${
            isActive
              ? "bg-bamboo-mist/85 text-bamboo ring-1 ring-bamboo/18"
              : "hover:bg-paper-warm/80 text-ink-soft"
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggle(node.path)}
              className="w-5 h-5 shrink-0 flex items-center justify-center rounded text-ink-ghost hover:text-bamboo hover:bg-bamboo/10 transition-colors cursor-pointer"
              aria-label={isOpen ? "收起" : "展开"}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="transition-transform duration-200"
                style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          ) : (
            <span className="w-5 h-5 shrink-0 flex items-center justify-center">
              <span className="w-1.5 h-1.5 rounded-full bg-bamboo/25" />
            </span>
          )}
          <button
            type="button"
            onClick={() => select(node.path)}
            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
            title={node.path}
          >
            {hasChildren && isOpen ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="shrink-0 text-bamboo/85"
              >
                <path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v1H2V6z" />
                <path d="M2 9h20l-2 10a2 2 0 0 1-2 1.6H6a2 2 0 0 1-2-1.6L2 9z" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`shrink-0 ${isActive ? "text-bamboo" : "text-bamboo/65"}`}
              >
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </svg>
            )}
            <span
              className={`truncate text-[13px] font-body ${
                node.depth === 0 ? "font-medium" : "font-normal"
              }`}
            >
              {node.name}
            </span>
            <span
              className={`shrink-0 min-w-[20px] text-center px-1.5 py-[1px] rounded-full text-[10.5px] font-mono tabular-nums ${
                isActive
                  ? "bg-bamboo/18 text-bamboo"
                  : node.totalCount > 0
                    ? "bg-bamboo/8 text-ink-faint/80"
                    : "text-ink-ghost/65"
              }`}
            >
              {node.totalCount}
            </span>
          </button>
          {onCreateNoteInCategory && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(node.path);
                onClose();
                onCreateNoteInCategory(node.path);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-ink-ghost/85 hover:text-bamboo hover:bg-bamboo-mist/70 active:scale-95 transition-all cursor-pointer"
              title={`在「${node.name}」新建笔记`}
              aria-label={`在「${node.name}」新建笔记`}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="12" y1="12" x2="12" y2="18" />
                <line x1="9" y1="15" x2="15" y2="15" />
              </svg>
            </button>
          )}
        </div>
        {hasChildren && isOpen ? (
          <div className="ml-[17px] pl-3 mt-0.5 mb-1 border-l border-bamboo/16 space-y-0.5">
            {node.children.map((child) => renderNode(child))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-paper" data-testid="category-browser">
      <div className="flex items-center gap-2 h-11 px-3 border-b border-paper-deep/30 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-soft hover:bg-paper-warm cursor-pointer"
          aria-label={t("common.back", { defaultValue: "返回" })}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="text-[14px] font-serif font-medium text-ink">
          {t("main.category.browserTitle", { defaultValue: "分类" })}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {allExpandablePaths.length > 0 ? (
            <button
              type="button"
              onClick={toggleAll}
              className="px-2 py-1 rounded-md text-[11px] font-body text-ink-faint hover:text-bamboo hover:bg-bamboo-mist/60 transition-colors cursor-pointer"
            >
              {allExpanded
                ? t("main.category.collapseAll", { defaultValue: "全部收起" })
                : t("main.category.expandAll", { defaultValue: "全部展开" })}
            </button>
          ) : null}
          <span className="text-[11px] font-mono text-ink-ghost tabular-nums">
            {notes.length} {t("common.noteCountUnit", { defaultValue: "篇" })}
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
        <button
          type="button"
          onClick={() => select("")}
          className={`w-full flex items-center gap-2 px-3 py-2.5 mb-2.5 rounded-xl text-left cursor-pointer transition-all duration-150 ${
            activeCategory
              ? "hover:bg-paper-warm text-ink-soft"
              : "bg-bamboo-mist/85 text-bamboo ring-1 ring-bamboo/18"
          }`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <path d="M8 8h8M8 12h8M8 16h5" />
          </svg>
          <span className="text-[13px] font-body font-medium">
            {t("main.category.allNotes", { defaultValue: "全部笔记" })}
          </span>
          <span className="ml-auto px-1.5 py-[1px] rounded-full bg-bamboo/10 text-[10.5px] font-mono text-bamboo/80 tabular-nums">
            {notes.length}
          </span>
        </button>

        {tree.length === 0 ? (
          <p className="px-3 py-8 text-center text-[12px] text-ink-ghost">
            {t("main.category.noCategories", { defaultValue: "还没有分类，新建分类时可以输入 A/B/C 建立多级" })}
          </p>
        ) : (
          <div className="space-y-0.5">{tree.map((node) => renderNode(node))}</div>
        )}
      </div>
    </div>
  );
}
