import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NotePrivacy } from "../features/notes/types";

interface NotePrivacyPillProps {
  privacy: NotePrivacy;
  isMobile: boolean;
  /** 仅渲染图标按钮（用于 PC 编辑器工具栏快捷入口） */
  iconOnly?: boolean;
  onSelectPrivacy: (next: NotePrivacy) => void;
}

const PRIVACY_OPTIONS: readonly {
  value: NotePrivacy;
  label: string;
  desc: string;
}[] = [
  {
    value: "",
    label: "公开显示",
    desc: "常规笔记，列表与搜索正常展示",
  },
  {
    value: "masked",
    label: "防窥隐藏",
    desc: "留在原列表，自动遮罩摘要与封面图",
  },
  {
    value: "vault",
    label: "移入暗匣",
    desc: "主列表、分类与搜索彻底隐身（指纹 / PIN 解锁）",
  },
] as const;

/**
 * v3.1.1：笔记内一键隐私状态胶囊（信息栏 & PC 工具栏共用）。
 * 1 次点击弹出清透三选一浮层，无需翻找右上角菜单即可秒设防窥或移入暗匣。
 */
export function NotePrivacyPill({
  privacy,
  isMobile,
  iconOnly = false,
  onSelectPrivacy,
}: NotePrivacyPillProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchorRect, setAnchorRect] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDismiss = () => setOpen(false);
    const onSystemBack = (e: Event) => {
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("suji-dismiss-floating-menus", onDismiss);
    window.addEventListener("suji-back-intercept", onSystemBack);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("suji-dismiss-floating-menus", onDismiss);
      window.removeEventListener("suji-back-intercept", onSystemBack);
    };
  }, [open]);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const popW = 256;
      const desiredLeft = rect.right - popW;
      setAnchorRect({
        top: Math.max(12, Math.min(window.innerHeight - 230, rect.bottom + 6)),
        left: Math.max(12, Math.min(desiredLeft, window.innerWidth - popW - 12)),
      });
    }
    setOpen(true);
  };

  const isMasked = privacy === "masked";
  const isVault = privacy === "vault";

  const icon = isVault ? (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  ) : isMasked ? (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    </svg>
  );

  const label = isVault ? "暗匣中" : isMasked ? "防窥中" : "隐私保护";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleOpen}
        title={isVault ? "位于私密暗匣（点击切换隐私状态）" : isMasked ? "已防窥隐藏（点击切换隐私状态）" : "设置防窥隐藏或移入私密暗匣"}
        aria-label="设置笔记隐私保护"
        className={
          iconOnly
            ? `w-7 h-7 flex items-center justify-center rounded-lg transition-all cursor-pointer shrink-0 ${
                isVault
                  ? "text-cloud bg-bamboo hover:bg-bamboo-light"
                  : isMasked
                    ? "text-bamboo bg-bamboo-mist/85 hover:bg-bamboo/20"
                    : "text-ink-ghost hover:text-bamboo hover:bg-bamboo-mist/50"
              }`
            : `ml-auto inline-flex items-center gap-1 px-2 py-[2px] rounded-full text-[10.5px] font-body transition-all cursor-pointer shrink-0 border ${
                isVault
                  ? "bg-bamboo text-cloud border-bamboo"
                  : isMasked
                    ? "bg-bamboo-mist/85 text-bamboo border-bamboo/30"
                    : "bg-paper-warm/70 text-ink-faint border-paper-deep/50 hover:border-bamboo/35 hover:text-bamboo"
              }`
        }
      >
        {icon}
        {!iconOnly && <span>{label}</span>}
      </button>

      {open &&
        createPortal(
          <div
            className={`fixed inset-0 z-[9995] ${
              isMobile
                ? "flex items-end justify-center bg-ink/30 backdrop-blur-[2px] animate-fade-in"
                : ""
            }`}
            onClick={() => setOpen(false)}
          >
            <div
              className={
                isMobile
                  ? "w-full max-w-[460px] rounded-t-[24px] bg-paper/96 border-t border-paper-deep/60 px-4 pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+18px)] shadow-2xl space-y-2.5"
                  : "floral-glass-pill fixed w-[256px] rounded-2xl p-2 border border-paper-deep/50 shadow-xl space-y-1 animate-menu-enter"
              }
              style={
                !isMobile && anchorRect
                  ? { top: `${anchorRect.top}px`, left: `${anchorRect.left}px` }
                  : undefined
              }
              onClick={(e) => e.stopPropagation()}
            >
              {isMobile && <div className="w-9 h-1 rounded-full bg-ink-ghost/35 mx-auto mb-1" />}
              <div className="px-2 py-1 text-[11px] font-display font-medium text-ink-faint flex items-center justify-between">
                <span>隐私保护方式</span>
                <span className="text-[10px] font-body text-ink-ghost">跨端同步生效</span>
              </div>
              {PRIVACY_OPTIONS.map((opt) => {
                const selected = privacy === opt.value;
                return (
                  <button
                    key={opt.value || "public"}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      if (opt.value !== privacy) {
                        onSelectPrivacy(opt.value);
                      }
                    }}
                    className={`w-full flex items-start justify-between gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      selected
                        ? "bg-bamboo-mist/80 border-bamboo/40 text-bamboo"
                        : "bg-cloud/75 border-paper-deep/40 text-ink hover:border-bamboo/30 hover:bg-bamboo-mist/35"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-display font-medium leading-tight">
                        {opt.label}
                      </div>
                      <div className="text-[10.5px] font-body text-ink-faint mt-0.5 leading-snug">
                        {opt.desc}
                      </div>
                    </div>
                    {selected ? (
                      <span className="w-4 h-4 rounded-full bg-bamboo text-cloud flex items-center justify-center shrink-0 mt-0.5">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
