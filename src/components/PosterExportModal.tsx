import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  copyPosterToClipboard,
  renderNotePoster,
  savePosterPng,
  type PosterNoteInput,
} from "../features/poster/posterRenderer";
import { PAPER_THEMES, normalizePaperTheme } from "../features/settings/theme";
import type { PaperThemeId } from "../features/settings/types";
import { getErrorMessage } from "../features/notes/api";
import { showToast } from "./Toast";

interface PosterExportModalProps {
  note: PosterNoteInput | null;
  initialPaperTheme?: PaperThemeId;
  isMobile: boolean;
  onClose: () => void;
}

/**
 * v1.8.0 锤子风格「花笺长图」实时预览与高清导出弹窗：
 * - 支持现场切换 5 套东方纸色实时重绘高分长图（1500px 宽 Retina 清晰度）；
 * - 桌面端支持一键「复制图片」直贴微信/QQ 与「保存 PNG」；移动端一键调起系统分享/存相册。
 */
export function PosterExportModal({
  note,
  initialPaperTheme,
  isMobile,
  onClose,
}: PosterExportModalProps) {
  const [paperTheme, setPaperTheme] = useState<PaperThemeId>(() =>
    normalizePaperTheme(initialPaperTheme),
  );
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [posterSize, setPosterSize] = useState<{ width: number; height: number } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    setPaperTheme(normalizePaperTheme(initialPaperTheme));
  }, [initialPaperTheme, note]);

  useEffect(() => {
    if (!note) {
      setPosterUrl(null);
      return;
    }
    let cancelled = false;
    setRendering(true);
    void renderNotePoster(note, paperTheme)
      .then((res) => {
        if (cancelled) return;
        setPosterUrl(res.dataUrl);
        setPosterSize({ width: res.width, height: res.height });
      })
      .catch((err) => {
        if (!cancelled) showToast(`生成长图失败：${getErrorMessage(err)}`, "error");
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });
    return () => {
      cancelled = true;
    };
  }, [note, paperTheme]);

  useEffect(() => {
    if (!note) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [note, onClose]);

  if (!note) return null;

  const handleSave = async () => {
    if (!posterUrl || saving) return;
    setSaving(true);
    try {
      const path = await savePosterPng(posterUrl, note.title, isMobile);
      if (path) {
        showToast(
          isMobile ? "已生成高清长图，请选择保存或分享" : "高清长图已保存",
          "info",
        );
      }
    } catch (err) {
      showToast(`保存失败：${getErrorMessage(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!posterUrl || copying) return;
    setCopying(true);
    try {
      await copyPosterToClipboard(posterUrl);
      showToast("已复制到剪贴板，可直接 Ctrl+V 粘贴分享", "info");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setCopying(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9997] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-6 animate-fade-in"
      style={
        isMobile
          ? {
              paddingTop: "calc(var(--floral-safe-top, 28px) + 12px)",
              paddingBottom: "calc(var(--floral-safe-bottom, 12px) + 12px)",
            }
          : undefined
      }
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="花笺长图海报"
        className="animate-menu-enter w-full max-w-[540px] max-h-full rounded-2xl bg-paper border border-paper-deep/70 shadow-[0_24px_64px_rgba(0,0,0,0.35)] overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-4 h-12 border-b border-paper-deep/40 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] font-serif font-bold text-ink">花笺长图</span>
            {posterSize && (
              <span className="text-[10px] font-mono text-ink-ghost tabular-nums">
                {posterSize.width} × {posterSize.height}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-ink-ghost hover:text-ink hover:bg-paper-warm cursor-pointer"
            aria-label="关闭"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M2 2l8 8M10 2l-8 8" />
            </svg>
          </button>
        </div>

        {/* 5 套东方纸色实时切换条 */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-paper-deep/30 bg-paper-warm/45 shrink-0 overflow-x-auto">
          <span className="text-[11px] font-body text-ink-faint shrink-0">海报纸色</span>
          <div className="flex items-center gap-1.5">
            {PAPER_THEMES.map((item) => {
              const selected = item.id === paperTheme;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPaperTheme(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-body border transition-all cursor-pointer shrink-0 ${
                    selected
                      ? "border-bamboo bg-bamboo-mist text-bamboo font-medium"
                      : "border-paper-deep/55 bg-paper text-ink-soft hover:border-bamboo/40"
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full border shrink-0"
                    style={{ backgroundColor: item.paper, borderColor: item.accent }}
                  />
                  <span>{item.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 实时长图滚动预览 */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-paper-warm/60 flex justify-center">
          {rendering && !posterUrl ? (
            <div className="py-16 text-[12.5px] text-ink-ghost">正在排版生成高清长图…</div>
          ) : posterUrl ? (
            <img
              src={posterUrl}
              alt="花笺长图预览"
              className={`w-full max-w-[420px] h-auto self-start rounded-xl shadow-md transition-opacity duration-200 ${
                rendering ? "opacity-60" : "opacity-100"
              }`}
            />
          ) : null}
        </div>

        {/* 底部保存/复制操作栏 */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-paper-deep/40 bg-paper shrink-0">
          {!isMobile && (
            <button
              type="button"
              disabled={!posterUrl || copying}
              onClick={() => void handleCopy()}
              className="h-9 px-4 rounded-xl border border-paper-deep/65 text-[12.5px] font-body text-ink-soft hover:text-bamboo hover:border-bamboo/45 transition-colors cursor-pointer disabled:opacity-45"
            >
              {copying ? "复制中…" : "复制图片"}
            </button>
          )}
          <button
            type="button"
            disabled={!posterUrl || saving}
            onClick={() => void handleSave()}
            className="h-9 px-5 rounded-xl bg-bamboo text-cloud text-[12.5px] font-medium hover:bg-bamboo-light transition-colors cursor-pointer disabled:opacity-45"
          >
            {saving ? "导出中…" : isMobile ? "保存 / 分享长图" : "保存高清 PNG"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
