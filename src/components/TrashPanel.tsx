import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  getErrorMessage,
  listTrashNotes,
  purgeNote,
  restoreNote,
} from "../features/notes/api";
import type { NoteMetadata } from "../features/notes/types";
import { displayPreview, getDisplayTitle } from "../features/notes/noteUtils";

interface TrashPanelProps {
  onClose: () => void;
  onChanged?: () => void;
}

function formatDeletedAt(value: number | null | undefined): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** v1.3.0 回收站：跨端软删除的笔记在此恢复或彻底删除。 */
export function TrashPanel({ onClose, onChanged }: TrashPanelProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<NoteMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const next = await listTrashNotes();
      setItems(next);
      setError("");
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("notes-changed", () => {
      if (!disposed) void reload();
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reload]);

  const run = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setError("");
    try {
      await action();
      await reload();
      onChanged?.();
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBusyId(null);
      setConfirmPurgeId(null);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-paper" data-testid="trash-panel">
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
          {t("main.trash.title", { defaultValue: "回收站" })}
        </span>
        <span className="ml-auto text-[11px] font-mono text-ink-ghost">{items.length}</span>
      </div>

      <div className="px-4 py-2 text-[11px] text-ink-ghost border-b border-paper-deep/20 shrink-0">
        {t("main.trash.hint", {
          defaultValue: "删除的笔记会同步到另一台设备；恢复或彻底删除同样会同步。",
        })}
      </div>

      {error ? (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-red-50 text-[12px] text-red-700">{error}</div>
      ) : null}

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
        {loading ? (
          <p className="px-3 py-8 text-center text-[12px] text-ink-ghost">
            {t("common.loading", { defaultValue: "加载中…" })}
          </p>
        ) : items.length === 0 ? (
          <p className="px-3 py-10 text-center text-[12px] text-ink-ghost">
            {t("main.trash.empty", { defaultValue: "回收站是空的" })}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {items.map((note) => (
              <div
                key={note.id}
                className="rounded-lg border border-paper-deep/30 bg-cloud/60 px-3 py-2.5"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-body text-ink truncate">
                      {getDisplayTitle(note)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-ghost truncate">
                      {displayPreview(note.preview) ||
                        t("common.blankNote", { defaultValue: "空白笔记" })}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-ink-ghost/80">
                      <span>{formatDeletedAt(note.deletedAt)}</span>
                      {note.category ? <span>· {note.category}</span> : null}
                    </div>
                  </div>
                </div>

                {confirmPurgeId === note.id ? (
                  <div className="mt-2 flex items-center justify-end gap-2">
                    <span className="mr-auto text-[11px] text-red-600">
                      {t("main.trash.purgeConfirm", { defaultValue: "彻底删除后无法恢复" })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmPurgeId(null)}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-ink-soft hover:bg-paper-warm cursor-pointer"
                    >
                      {t("common.cancel", { defaultValue: "取消" })}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === note.id}
                      onClick={() => void run(note.id, () => purgeNote(note.id))}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                    >
                      {t("main.trash.confirmPurge", { defaultValue: "确认删除" })}
                    </button>
                  </div>
                ) : (
                  <div className="mt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busyId === note.id}
                      onClick={() => void run(note.id, () => restoreNote(note.id))}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-ink-soft border border-paper-deep/40 hover:bg-paper-warm disabled:opacity-50 cursor-pointer"
                    >
                      {t("main.trash.restore", { defaultValue: "恢复" })}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === note.id}
                      onClick={() => setConfirmPurgeId(note.id)}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-red-600 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                    >
                      {t("main.trash.purge", { defaultValue: "彻底删除" })}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
