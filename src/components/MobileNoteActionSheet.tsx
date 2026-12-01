import { createPortal } from "react-dom";
import type { TFunction } from "i18next";
import type { NoteMetadata, NotePrivacy } from "../features/notes/types";
import { getDisplayTitle } from "../features/notes/noteUtils";

interface MobileNoteActionSheetProps {
  note: NoteMetadata | null;
  t: TFunction;
  onClose: () => void;
  onSetPrivacy: (noteId: string, privacy: NotePrivacy) => void;
  onTogglePin: (noteId: string) => void;
  onOpenTags: (noteId: string) => void;
  onRequestMoveCategory: (noteId: string) => void;
  onOpenPoster: (note: NoteMetadata) => void;
  onExportNote: (note: NoteMetadata) => void;
  onDeleteNote: (noteId: string) => void;
}

/**
 * v3.1.1：移动端长按卡片底部毛玻璃操作抽屉。
 * 顶行醒目双卡直达「防窥隐藏」与「私密暗匣」，列表页无需点进笔记即可 1 秒保护敏感内容。
 */
export function MobileNoteActionSheet({
  note,
  t,
  onClose,
  onSetPrivacy,
  onTogglePin,
  onOpenTags,
  onRequestMoveCategory,
  onOpenPoster,
  onExportNote,
  onDeleteNote,
}: MobileNoteActionSheetProps) {
  if (!note) return null;

  const isMasked = note.privacy === "masked";
  const isVault = note.privacy === "vault";
  const titleText = getDisplayTitle(note, t);

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] flex items-end justify-center bg-ink/32 backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[480px] rounded-t-[26px] bg-paper/96 border-t border-paper-deep/60 px-4 pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+18px)] shadow-2xl space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-9 h-1 rounded-full bg-ink-ghost/35 mx-auto" />

        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="text-[14px] font-display font-semibold text-ink truncate">
              {titleText}
            </div>
            <div className="text-[11px] font-body text-ink-ghost mt-0.5">
              {note.category ? `${note.category} · ` : ""}
              {isVault ? "位于私密暗匣" : isMasked ? "已开启防窥隐藏" : "常规公开笔记"}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-paper-warm text-ink-ghost flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="关闭"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* 醒目双卡：一键防窥 / 一键移入暗匣 */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onSetPrivacy(note.id, isMasked ? "" : "masked");
            }}
            className={`flex flex-col items-start gap-1 p-3 rounded-2xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
              isMasked
                ? "bg-bamboo-mist/85 border-bamboo/45 text-bamboo"
                : "bg-cloud/85 border-paper-deep/55 text-ink"
            }`}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-display font-medium">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
              <span>{isMasked ? "取消防窥隐藏" : "防窥隐藏内容"}</span>
            </div>
            <span className="text-[10.5px] font-body text-ink-faint leading-snug">
              {isMasked ? "恢复列表摘要与封面图" : "留在列表，隐藏摘要与封面"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onSetPrivacy(note.id, isVault ? "" : "vault");
            }}
            className={`flex flex-col items-start gap-1 p-3 rounded-2xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
              isVault
                ? "bg-bamboo text-cloud border-bamboo"
                : "bg-bamboo-mist/65 border-bamboo/35 text-bamboo"
            }`}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-display font-medium">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="11" width="16" height="10" rx="2.5" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              <span>{isVault ? "移出私密暗匣" : "移入私密暗匣"}</span>
            </div>
            <span
              className={`text-[10.5px] font-body leading-snug ${
                isVault ? "text-cloud/85" : "text-bamboo/80"
              }`}
            >
              {isVault ? "恢复到常规笔记列表" : "主列表与搜索彻底隐身"}
            </span>
          </button>
        </div>

        {/* 常规操作网格 */}
        <div className="rounded-2xl bg-cloud/85 border border-paper-deep/45 overflow-hidden divide-y divide-paper-deep/25">
          <div className="grid grid-cols-3 divide-x divide-paper-deep/25">
            <button
              type="button"
              onClick={() => {
                onClose();
                onTogglePin(note.id);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-ink-soft active:bg-bamboo-mist/50 cursor-pointer"
            >
              {note.pinned ? "取消置顶" : "置顶笔记"}
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenTags(note.id);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-ink-soft active:bg-bamboo-mist/50 cursor-pointer"
            >
              管理印签
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestMoveCategory(note.id);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-ink-soft active:bg-bamboo-mist/50 cursor-pointer"
            >
              移动分类
            </button>
          </div>
          <div className="grid grid-cols-3 divide-x divide-paper-deep/25">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPoster(note);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-ink-soft active:bg-bamboo-mist/50 cursor-pointer"
            >
              素记长图
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onExportNote(note);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-ink-soft active:bg-bamboo-mist/50 cursor-pointer"
            >
              导出 MD
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onDeleteNote(note.id);
              }}
              className="py-2.5 px-2 text-center text-[12px] font-body text-red-500 active:bg-danger-bg cursor-pointer"
            >
              移入回收站
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
