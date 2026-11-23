import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NoteMetadata } from "../features/notes/types";
import {
  buildCategoryTree,
  type CategoryNode,
} from "../features/notes/noteUtils";

interface CategoryBrowserProps {
  notes: NoteMetadata[];
  categories: string[];
  activeCategory: string;
  onSelect: (category: string) => void;
  onClose: () => void;
}

/** v1.3.0：手机端分类页 / 桌面端分类覆盖层。路径 `A/B/C` 按层级缩进展示。 */
export function CategoryBrowser({
  notes,
  categories,
  activeCategory,
  onSelect,
  onClose,
}: CategoryBrowserProps) {
  const { t } = useTranslation();
  const tree = useMemo(() => buildCategoryTree(notes, categories), [notes, categories]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(categories));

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
    const isOpen = expanded.has(node.path);
    return (
      <div key={node.path}>
        <div
          className={`flex items-center gap-1.5 py-1.5 pr-2 rounded-lg transition-colors cursor-pointer ${
            activeCategory === node.path
              ? "bg-bamboo-mist/70 text-ink"
              : "hover:bg-paper-warm text-ink-soft"
          }`}
          style={{ paddingLeft: `${10 + node.depth * 16}px` }}
        >
          {node.children.length > 0 ? (
            <button
              type="button"
              onClick={() => toggle(node.path)}
              className="w-5 h-5 shrink-0 flex items-center justify-center text-ink-ghost hover:text-bamboo cursor-pointer"
              aria-label={isOpen ? "收起" : "展开"}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          ) : (
            <span className="w-5 h-5 shrink-0" />
          )}
          <button
            type="button"
            onClick={() => select(node.path)}
            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 text-bamboo/70"
            >
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            <span className="truncate text-[13px] font-body">{node.name}</span>
            <span className="shrink-0 text-[11px] font-mono text-ink-ghost">
              {node.totalCount}
            </span>
          </button>
        </div>
        {isOpen
          ? node.children.map((child) => renderNode(child))
          : null}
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
        <span className="ml-auto text-[11px] font-mono text-ink-ghost">
          {notes.length} {t("common.noteCountUnit", { defaultValue: "篇" })}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
        <button
          type="button"
          onClick={() => select("")}
          className={`w-full flex items-center gap-2 px-3 py-2.5 mb-2 rounded-lg text-left cursor-pointer transition-colors ${
            activeCategory ? "hover:bg-paper-warm text-ink-soft" : "bg-bamboo-mist/70 text-ink"
          }`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <path d="M8 8h8M8 12h8M8 16h5" />
          </svg>
          <span className="text-[13px] font-body">
            {t("main.category.allNotes", { defaultValue: "全部笔记" })}
          </span>
          <span className="ml-auto text-[11px] font-mono text-ink-ghost">{notes.length}</span>
        </button>

        {tree.length === 0 ? (
          <p className="px-3 py-8 text-center text-[12px] text-ink-ghost">
            {t("main.category.noCategories", { defaultValue: "还没有分类，新建分类时可以输入 A/B/C 建立多级" })}
          </p>
        ) : (
          <div>{tree.map((node) => renderNode(node))}</div>
        )}
      </div>
    </div>
  );
}
