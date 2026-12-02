import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  emptyTrash,
  getErrorMessage,
  listTrashNotes,
  purgeNote,
  purgeNotesBatch,
  restoreNote,
  restoreNotesBatch,
} from "../features/notes/api";
import type { NoteMetadata } from "../features/notes/types";
import { displayPreview, getDisplayTitle } from "../features/notes/noteUtils";

interface TrashPanelProps {
  onClose: () => void;
  onChanged?: () => void;
  /** 仅在私密暗匣已解锁时才在回收站展示暗匣删除笔记，防止锁屏/常驻列表泄漏暗匣标题。 */
  vaultOpen?: boolean;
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

/** v1.3.0 / v1.5.3 回收站：支持单条恢复/彻底删除、多选批量恢复/彻底删除、以及一键清空回收站。 */
export function TrashPanel({ onClose, onChanged, vaultOpen = false }: TrashPanelProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<NoteMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<"none" | "empty" | "batchPurge">("none");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const raw = await listTrashNotes();
      const next = vaultOpen ? raw : raw.filter((n) => n.privacy !== "vault");
      setItems(next);
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const valid = new Set(next.map((n) => n.id));
        const filtered = new Set([...prev].filter((id) => valid.has(id)));
        return filtered;
      });
      if (next.length === 0) {
        setSelectMode(false);
        setConfirmMode("none");
      }
      setError("");
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [vaultOpen]);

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

  const runBatch = async (action: () => Promise<unknown>) => {
    setBatchBusy(true);
    setError("");
    try {
      await action();
      setSelectedIds(new Set());
      setConfirmMode("none");
      await reload();
      onChanged?.();
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBatchBusy(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = items.length > 0 && selectedIds.size === items.length;
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((n) => n.id)));
    }
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setConfirmMode("none");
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
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="text-[14px] font-serif font-medium text-ink">
          {t("main.trash.title", { defaultValue: "回收站" })}
        </span>
        <span className="text-[11px] font-mono text-ink-ghost tabular-nums">{items.length}</span>

        <div className="ml-auto flex items-center gap-1.5">
          {items.length > 0 && (
            <>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => {
                  if (selectMode) {
                    exitSelectMode();
                  } else {
                    setConfirmPurgeId(null);
                    setConfirmMode("none");
                    setSelectMode(true);
                  }
                }}
                className="px-2.5 h-7 rounded-lg text-[11.5px] text-ink-soft hover:bg-paper-warm border border-paper-deep/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                {selectMode
                  ? t("common.done", { defaultValue: "完成" })
                  : t("main.trash.batchManage", { defaultValue: "批量管理" })}
              </button>
              {!selectMode && (
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => {
                    setConfirmPurgeId(null);
                    setConfirmMode((m) => (m === "empty" ? "none" : "empty"));
                  }}
                  className="px-2.5 h-7 rounded-lg text-[11.5px] text-red-500 hover:bg-danger-bg border border-red-500/30 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t("main.trash.emptyAll", { defaultValue: "清空回收站" })}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {confirmMode === "empty" && items.length > 0 && (
        <div className="mx-3 mt-2.5 px-3 py-2.5 rounded-xl bg-danger-bg border border-red-500/30 flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-[12px] text-red-500 mr-auto">
            {t("main.trash.emptyAllConfirm", {
              count: items.length,
              defaultValue: "确定彻底清空全部 {{count}} 篇笔记？删除后无法恢复。",
            })}
          </span>
          <button
            type="button"
            disabled={batchBusy}
            onClick={() => setConfirmMode("none")}
            className="px-2.5 py-1 rounded-lg text-[11.5px] text-ink-soft hover:bg-paper-warm cursor-pointer"
          >
            {t("common.cancel", { defaultValue: "取消" })}
          </button>
          <button
            type="button"
            disabled={batchBusy}
            onClick={() => void runBatch(() => emptyTrash())}
            className="px-3 py-1 rounded-lg text-[11.5px] text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer"
          >
            {batchBusy
              ? t("common.processing", { defaultValue: "处理中…" })
              : t("main.trash.confirmEmptyAll", { defaultValue: "确认清空" })}
          </button>
        </div>
      )}

      {selectMode && items.length > 0 && (
        <div className="px-3 py-2 border-b border-paper-deep/25 bg-paper-warm/40 flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={batchBusy}
            onClick={toggleSelectAll}
            className="px-2.5 h-7 rounded-lg text-[11.5px] text-ink-soft border border-paper-deep/40 bg-cloud/70 hover:bg-paper-warm cursor-pointer"
          >
            {allSelected
              ? t("main.trash.unselectAll", { defaultValue: "取消全选" })
              : t("main.trash.selectAll", { defaultValue: "全选" })}
          </button>
          <span className="text-[11px] font-mono text-ink-ghost tabular-nums">
            {t("main.trash.selectedCount", {
              count: selectedIds.size,
              defaultValue: "已选 {{count}} 项",
            })}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              disabled={batchBusy || selectedIds.size === 0}
              onClick={() => void runBatch(() => restoreNotesBatch([...selectedIds]))}
              className="px-2.5 h-7 rounded-lg text-[11.5px] text-bamboo border border-bamboo/30 bg-bamboo-mist/50 hover:bg-bamboo-mist disabled:opacity-40 cursor-pointer"
            >
              {t("main.trash.batchRestore", { defaultValue: "批量恢复" })}
            </button>
            <button
              type="button"
              disabled={batchBusy || selectedIds.size === 0}
              onClick={() => setConfirmMode((m) => (m === "batchPurge" ? "none" : "batchPurge"))}
              className="px-2.5 h-7 rounded-lg text-[11.5px] text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 cursor-pointer"
            >
              {t("main.trash.batchPurge", { defaultValue: "批量彻底删除" })}
            </button>
          </div>
          {confirmMode === "batchPurge" && selectedIds.size > 0 && (
            <div className="w-full mt-1 pt-2 border-t border-red-500/25 flex items-center justify-end gap-2">
              <span className="mr-auto text-[11.5px] text-red-500">
                {t("main.trash.batchPurgeConfirm", {
                  count: selectedIds.size,
                  defaultValue: "确定彻底删除所选 {{count}} 篇笔记？删除后无法恢复。",
                })}
              </span>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setConfirmMode("none")}
                className="px-2.5 py-1 rounded-lg text-[11px] text-ink-soft hover:bg-paper-warm cursor-pointer"
              >
                {t("common.cancel", { defaultValue: "取消" })}
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void runBatch(() => purgeNotesBatch([...selectedIds]))}
                className="px-2.5 py-1 rounded-lg text-[11px] text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {t("main.trash.confirmPurge", { defaultValue: "确认删除" })}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="px-4 py-2 text-[11px] text-ink-ghost border-b border-paper-deep/20 shrink-0">
        {t("main.trash.hint", {
          defaultValue: "删除的笔记会同步到另一台设备；恢复或彻底删除同样会同步。",
        })}
      </div>

      {error ? (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-danger-bg border border-red-500/25 text-[12px] text-red-500">{error}</div>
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
            {items.map((note) => {
              const checked = selectedIds.has(note.id);
              return (
                <div
                  key={note.id}
                  onClick={selectMode ? () => toggleSelect(note.id) : undefined}
                  className={`rounded-lg border px-3 py-2.5 transition-colors ${
                    selectMode ? "cursor-pointer" : ""
                  } ${
                    selectMode && checked
                      ? "border-bamboo/45 bg-bamboo-mist/45"
                      : "border-paper-deep/30 bg-cloud/60"
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {selectMode && (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(note.id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={getDisplayTitle(note)}
                        className="mt-1 w-4 h-4 accent-bamboo shrink-0 cursor-pointer"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-body text-ink truncate">
                        {getDisplayTitle(note)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-ghost truncate">
                        {note.privacy === "masked"
                          ? "🔒 防窥内容已隐藏"
                          : displayPreview(note.preview) ||
                            t("common.blankNote", { defaultValue: "空白笔记" })}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-ink-ghost/80">
                        <span>{formatDeletedAt(note.deletedAt)}</span>
                        {note.category ? <span>· {note.category}</span> : null}
                      </div>
                    </div>
                  </div>

                  {!selectMode &&
                    (confirmPurgeId === note.id ? (
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <span className="mr-auto text-[11px] text-red-500">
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
                          disabled={busyId === note.id || batchBusy}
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
                          disabled={busyId === note.id || batchBusy}
                          onClick={() => void run(note.id, () => restoreNote(note.id))}
                          className="px-2.5 py-1 rounded-lg text-[11px] text-ink-soft border border-paper-deep/40 hover:bg-paper-warm disabled:opacity-50 cursor-pointer"
                        >
                          {t("main.trash.restore", { defaultValue: "恢复" })}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === note.id || batchBusy}
                          onClick={() => setConfirmPurgeId(note.id)}
                          className="px-2.5 py-1 rounded-lg text-[11px] text-red-500 hover:bg-danger-bg disabled:opacity-50 cursor-pointer"
                        >
                          {t("main.trash.purge", { defaultValue: "彻底删除" })}
                        </button>
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
