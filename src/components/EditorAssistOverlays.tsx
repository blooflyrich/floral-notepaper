import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { SlashCommandItem } from "../features/editor/slashCommands";

export interface SelectionFormatAction {
  id: string;
  label: string;
  title: string;
  className?: string;
}

interface SelectionFormatBarProps {
  rect: { left: number; top: number; bottom: number } | null;
  actions: readonly SelectionFormatAction[];
  onAction: (id: string) => void;
}

/**
 * v1.8.0 选中文字上下文浮动格式条（借鉴 Craft / Notion）：
 * 仅在选中正文文字时轻巧浮现于选区上方，点击零失焦，不打断写作心流。
 */
export function SelectionFormatBar({ rect, actions, onAction }: SelectionFormatBarProps) {
  if (!rect || actions.length === 0) return null;

  const barWidth = Math.min(340, actions.length * 36 + 16);
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const clampedLeft = Math.max(
    barWidth / 2 + 10,
    Math.min(vw - barWidth / 2 - 10, rect.left),
  );
  const showBelow = rect.top < 64;
  const top = showBelow ? rect.bottom + 8 : rect.top - 42;

  return createPortal(
    <div
      role="toolbar"
      aria-label="文字格式浮层"
      className="animate-menu-enter fixed z-[9990] -translate-x-1/2 inline-flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-ink/92 text-paper shadow-[0_10px_28px_rgba(0,0,0,0.24)] border border-paper-deep/20 backdrop-blur-md select-none"
      style={{ left: `${clampedLeft}px`, top: `${Math.max(8, top)}px` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {actions.map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.title}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onAction(item.id)}
          className={`min-w-[28px] h-7 px-1.5 rounded-full text-[11.5px] flex items-center justify-center hover:bg-paper/18 active:scale-95 transition-all cursor-pointer ${item.className ?? ""}`}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

interface SlashCommandPopupProps<T extends string> {
  anchor: { left: number; top: number; height: number } | null;
  items: readonly SlashCommandItem<T>[];
  usageCounts?: Readonly<Record<string, { count: number }>>;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: SlashCommandItem<T>) => void;
  onClose: () => void;
}

/**
 * `/` 斜杠快捷插入命令浮窗：
 * 在行首或空格后键入 `/` 即刻锚定于光标旁，按个人使用频次自动前置常用项，支持键盘上下回车与触控点选。
 */
export function SlashCommandPopup<T extends string>({
  anchor,
  items,
  usageCounts,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onClose,
}: SlashCommandPopupProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!anchor) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-slash-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, anchor]);

  useEffect(() => {
    if (!anchor) return;
    const onOutside = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [anchor, onClose]);

  if (!anchor || items.length === 0) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const popupWidth = 248;
  const estHeight = Math.min(280, items.length * 42 + 28);
  const left = Math.max(10, Math.min(vw - popupWidth - 10, anchor.left));
  const openUpward = anchor.top + anchor.height + estHeight + 16 > vh && anchor.top > estHeight;
  const top = openUpward
    ? Math.max(10, anchor.top - estHeight - 6)
    : Math.min(vh - estHeight - 10, anchor.top + anchor.height + 6);

  return createPortal(
    <div
      ref={listRef}
      role="listbox"
      aria-label="斜杠快捷插入菜单"
      className="animate-menu-enter fixed z-[9991] w-[248px] max-h-[280px] overflow-y-auto rounded-2xl bg-paper/97 backdrop-blur-md border border-paper-deep/70 shadow-[0_14px_38px_rgba(0,0,0,0.2)] p-1.5 select-none"
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="px-2.5 py-1 text-[9.5px] font-mono text-ink-ghost/85 flex items-center justify-between">
        <span>快捷插入</span>
        <span>↑↓ · Enter</span>
      </div>
      <div className="space-y-0.5">
        {items.map((item, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              data-slash-idx={idx}
              onMouseEnter={() => onActiveIndexChange(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelect(item)}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                isActive ? "bg-bamboo-mist text-bamboo" : "text-ink-soft hover:bg-paper-warm/70"
              }`}
            >
              <span
                className={`w-7 h-7 rounded-lg text-[11.5px] font-mono flex items-center justify-center shrink-0 ${
                  isActive
                    ? "bg-bamboo text-cloud"
                    : "bg-paper-warm text-ink-faint border border-paper-deep/45"
                }`}
              >
                {item.icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-body font-medium truncate">{item.label}</span>
                  {(usageCounts?.[item.id]?.count ?? 0) > 0 && idx < 2 ? (
                    <span className="shrink-0 text-[9px] font-body px-1.5 py-[1px] rounded-full bg-bamboo/12 text-bamboo leading-tight">
                      常用
                    </span>
                  ) : null}
                </div>
                <div className="text-[10px] text-ink-ghost truncate">{item.hint}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
