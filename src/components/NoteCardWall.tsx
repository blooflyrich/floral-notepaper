import { useEffect, useMemo, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { TFunction } from "i18next";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { NoteMetadata } from "../features/notes/types";
import { resolveMarkdownImageSrc } from "../features/markdown/imageSrc";
import { displayPreview, formatShortDate, getDisplayTitle } from "../features/notes/noteUtils";

function highlightText(text: string, query?: string): ReactNode {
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
      <mark key={idx} className="bg-bamboo/18 text-bamboo font-medium rounded-[3px] px-0.5">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

interface WallCardProps {
  note: NoteMetadata;
  isSelected: boolean;
  imageBaseDir?: string;
  searchQuery?: string;
  snippetOverride?: string;
  t: TFunction;
  onSelect: (id: string) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, noteId: string) => void;
  onTogglePin: (id: string) => void;
}

function WallCard({
  note,
  isSelected,
  imageBaseDir,
  searchQuery,
  snippetOverride,
  t,
  onSelect,
  onContextMenu,
  onTogglePin,
}: WallCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const coverUrl = useMemo(() => {
    if (!note.coverImage) return "";
    return resolveMarkdownImageSrc(note.coverImage, imageBaseDir, convertFileSrc);
  }, [note.coverImage, imageBaseDir]);

  useEffect(() => {
    setImgFailed(false);
  }, [coverUrl]);

  const previewText =
    displayPreview(snippetOverride ?? note.preview) ||
    t("common.blankNote", { defaultValue: "空白笔记" });
  const showCover = Boolean(coverUrl && !imgFailed);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(note.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(note.id);
        }
      }}
      onContextMenu={(e) => onContextMenu(e, note.id)}
      className={`group relative rounded-2xl overflow-hidden text-left border transition-all duration-150 cursor-pointer flex flex-col ${
        isSelected
          ? "bg-bamboo-mist border-bamboo/45 shadow-[0_3px_12px_var(--color-shadow)]"
          : "bg-paper-warm/72 border-paper-deep/55 hover:border-bamboo/35 hover:bg-paper-warm shadow-[0_1px_4px_var(--color-shadow)]"
      }`}
    >
      {showCover && (
        <div className="w-full max-h-36 overflow-hidden bg-paper-deep/25 border-b border-paper-deep/35">
          <img
            src={coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="w-full h-full max-h-36 object-cover block group-hover:scale-[1.02] transition-transform duration-300"
          />
        </div>
      )}

      <div className="p-2.5 flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-1">
          <h3
            className={`text-[12.5px] font-display font-semibold leading-snug line-clamp-2 min-w-0 ${
              isSelected ? "text-bamboo" : "text-ink"
            }`}
          >
            {highlightText(getDisplayTitle(note, t), searchQuery)}
          </h3>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(note.id);
            }}
            title={note.pinned ? "取消置顶" : "置顶笔记"}
            className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
              note.pinned
                ? "text-bamboo opacity-100"
                : "text-ink-ghost opacity-0 group-hover:opacity-80 hover:text-bamboo"
            }`}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill={note.pinned ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="2.1"
              className="-rotate-12"
            >
              <path d="M16 3a1 1 0 0 1 .7.29l4 4a1 1 0 0 1-1.41 1.42L18 7.41l-4.3 4.3 1.3 5.2a1 1 0 0 1-1.67.95L9.8 14.33 5.2 18.93a1 1 0 1 1-1.41-1.41l4.6-4.6-3.53-3.53a1 1 0 0 1 .95-1.67l5.2 1.3L15.3 4.7l-1.29-1.29A1 1 0 0 1 16 3z" />
            </svg>
          </button>
        </div>

        <p
          className={`text-[11px] text-ink-faint leading-relaxed ${
            showCover ? "line-clamp-2" : "line-clamp-4"
          }`}
        >
          {highlightText(previewText, searchQuery)}
        </p>

        <div className="flex items-center justify-between gap-1 pt-1 mt-0.5 border-t border-paper-deep/30 text-[9.5px] font-mono text-ink-ghost">
          <span className="tabular-nums shrink-0">{formatShortDate(note.updatedAt)}</span>
          {note.category ? (
            <span
              className="truncate max-w-[92px] px-1.5 py-[1px] rounded bg-paper-deep/45 font-body text-bamboo/80"
              title={note.category}
            >
              {note.category.split("/").pop()}
            </span>
          ) : (
            <span className="tabular-nums shrink-0">{note.wordCount} 字</span>
          )}
        </div>
      </div>
    </div>
  );
}

interface NoteCardWallProps {
  notes: NoteMetadata[];
  selectedId: string | null;
  imageBaseDir?: string;
  searchQuery?: string;
  searchSnippets?: Map<string, string>;
  t: TFunction;
  onSelectNote: (id: string) => void;
  onOpenNoteMenu: (event: MouseEvent<HTMLElement>, noteId: string) => void;
  onTogglePin: (id: string) => void;
}

/**
 * v1.8.0 双列图文卡片墙视图（借鉴 Flomo / Google Keep）：
 * 采用双列平衡瀑布流，含图笔记顶部自动展示封面图，翻找交易复盘/截图笔记一眼锁定。
 */
export function NoteCardWall({
  notes,
  selectedId,
  imageBaseDir,
  searchQuery,
  searchSnippets,
  t,
  onSelectNote,
  onOpenNoteMenu,
  onTogglePin,
}: NoteCardWallProps) {
  const [leftCol, rightCol] = useMemo(() => {
    const ordered = [...notes].sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    const left: NoteMetadata[] = [];
    const right: NoteMetadata[] = [];
    let leftWeight = 0;
    let rightWeight = 0;
    for (const note of ordered) {
      // 含封面图卡片视觉更高，按估算高度平衡分配左右两列，避免一列过长
      const weight = (note.coverImage ? 3.2 : 1.8) + Math.min(1.5, note.preview.length / 80);
      if (leftWeight <= rightWeight) {
        left.push(note);
        leftWeight += weight;
      } else {
        right.push(note);
        rightWeight += weight;
      }
    }
    return [left, right];
  }, [notes]);

  if (notes.length === 0) return null;

  return (
    <div className="grid grid-cols-2 gap-2 px-1 pt-0.5 pb-2 items-start">
      <div className="flex flex-col gap-2 min-w-0">
        {leftCol.map((note) => (
          <WallCard
            key={note.id}
            note={note}
            isSelected={note.id === selectedId}
            imageBaseDir={imageBaseDir}
            searchQuery={searchQuery}
            snippetOverride={searchSnippets?.get(note.id)}
            t={t}
            onSelect={onSelectNote}
            onContextMenu={onOpenNoteMenu}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
      <div className="flex flex-col gap-2 min-w-0">
        {rightCol.map((note) => (
          <WallCard
            key={note.id}
            note={note}
            isSelected={note.id === selectedId}
            imageBaseDir={imageBaseDir}
            searchQuery={searchQuery}
            snippetOverride={searchSnippets?.get(note.id)}
            t={t}
            onSelect={onSelectNote}
            onContextMenu={onOpenNoteMenu}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
    </div>
  );
}
