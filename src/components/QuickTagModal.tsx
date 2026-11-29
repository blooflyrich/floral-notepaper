import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NoteMetadata } from "../features/notes/types";
import {
  STARTER_TAG_SUGGESTIONS,
  getTagStyleVars,
  normalizeTagList,
  normalizeTagName,
  type TagStat,
} from "../features/tags/tagUtils";

interface QuickTagModalProps {
  note: NoteMetadata | null;
  allTagStats: TagStat[];
  onClose: () => void;
  onSaveTags: (noteId: string, nextTags: string[]) => void;
}

/**
 * v1.9.0 卡片右键 / 长按「管理印签」快捷弹窗：
 * 无需打开笔记即可一键勾选、新建或移除印签，关闭或点选后瀑布流卡片即刻丝滑重排。
 */
export function QuickTagModal({
  note,
  allTagStats,
  onClose,
  onSaveTags,
}: QuickTagModalProps) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!note) return;
    setDraft("");
    requestAnimationFrame(() => inputRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [note, onClose]);

  const currentTags = useMemo(() => normalizeTagList(note?.tags ?? []), [note?.tags]);
  const currentSet = useMemo(
    () => new Set(currentTags.map((t) => t.toLowerCase())),
    [currentTags],
  );

  const candidateTags = useMemo(() => {
    const map = new Map<string, { tag: string; count?: number }>();
    for (const s of allTagStats) {
      map.set(s.tag.toLowerCase(), { tag: s.tag, count: s.count });
    }
    for (const t of currentTags) {
      if (!map.has(t.toLowerCase())) map.set(t.toLowerCase(), { tag: t });
    }
    if (map.size < 6) {
      for (const starter of STARTER_TAG_SUGGESTIONS) {
        if (!map.has(starter.toLowerCase())) map.set(starter.toLowerCase(), { tag: starter });
      }
    }
    return [...map.values()];
  }, [allTagStats, currentTags]);

  if (!note) return null;

  const toggleTag = (tag: string) => {
    const key = tag.toLowerCase();
    const next = currentSet.has(key)
      ? currentTags.filter((t) => t.toLowerCase() !== key)
      : normalizeTagList([...currentTags, tag]);
    onSaveTags(note.id, next);
  };

  const commitDraft = () => {
    const clean = normalizeTagName(draft);
    if (!clean) return;
    if (!currentSet.has(clean.toLowerCase())) {
      onSaveTags(note.id, normalizeTagList([...currentTags, clean]));
    }
    setDraft("");
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/35 backdrop-blur-[3px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="管理笔记印签"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-paper border border-paper-deep/75 shadow-[0_18px_48px_var(--color-shadow)] p-4 flex flex-col gap-3 animate-dropdown"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[14px] font-display font-semibold text-ink">管理印签</h3>
            <p className="text-[11px] text-ink-ghost truncate mt-0.5">
              {note.title.trim() || "无标题笔记"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-ink-ghost hover:text-ink hover:bg-paper-warm transition-colors cursor-pointer"
            aria-label="关闭"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex-1 flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-paper-warm/85 border border-paper-deep/65 focus-within:border-bamboo/55">
            <span className="text-[12px] font-mono text-bamboo/80">#</span>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitDraft();
                }
              }}
              placeholder="输入新印签并回车（如 交易/早盘）…"
              className="flex-1 bg-transparent text-[12px] font-body text-ink placeholder:text-ink-ghost/60 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={commitDraft}
            disabled={!normalizeTagName(draft)}
            className="h-8 px-3 rounded-xl bg-bamboo text-cloud text-[11.5px] font-medium hover:bg-bamboo-light disabled:opacity-35 transition-colors cursor-pointer"
          >
            添加
          </button>
        </div>

        <div>
          <div className="text-[10px] font-mono text-ink-ghost mb-1.5">
            点选切换印签（已选 {currentTags.length} 个）
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto py-0.5">
            {candidateTags.map((item) => {
              const active = currentSet.has(item.tag.toLowerCase());
              return (
                <button
                  key={item.tag}
                  type="button"
                  data-active={active ? "true" : undefined}
                  style={getTagStyleVars(item.tag)}
                  onClick={() => toggleTag(item.tag)}
                  className="floral-tag-pill inline-flex items-center gap-1 h-[26px] px-2.5 rounded-full text-[11.5px] font-body transition-all duration-150 cursor-pointer active:scale-95"
                >
                  <span className="floral-tag-dot w-1.5 h-1.5 rounded-full shrink-0" />
                  <span>{item.tag}</span>
                  {item.count !== undefined && (
                    <span className="text-[9.5px] font-mono opacity-65">{item.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
