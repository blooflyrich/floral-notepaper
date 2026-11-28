//! Android 原生「随记随开随走」系统悬浮球前端桥接层。
//! 桌面端自动降级为空操作，不引入额外 Rust 命令。

export interface PendingQuickNote {
  text: string;
  openEditor: boolean;
  createdAt?: number;
}

interface NativeFloatingBridge {
  isSupported?: () => boolean;
  hasPermission?: () => boolean;
  isEnabled?: () => boolean;
  setEnabled?: (enabled: boolean) => boolean;
  requestPermission?: () => void;
  collapseToBubble?: () => boolean;
  takePendingQuickNotes?: () => string;
}

function getBridge(): NativeFloatingBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as Window & { FloralFloating?: NativeFloatingBridge }).FloralFloating;
  return bridge && typeof bridge === "object" ? bridge : null;
}

export function isFloatingBubbleSupported(): boolean {
  try {
    return Boolean(getBridge()?.isSupported?.());
  } catch {
    return false;
  }
}

export function hasFloatingBubblePermission(): boolean {
  try {
    return Boolean(getBridge()?.hasPermission?.());
  } catch {
    return false;
  }
}

export function isFloatingBubbleEnabled(): boolean {
  try {
    return Boolean(getBridge()?.isEnabled?.());
  } catch {
    return false;
  }
}

export function setFloatingBubbleEnabled(enabled: boolean): boolean {
  try {
    return Boolean(getBridge()?.setEnabled?.(enabled));
  } catch {
    return false;
  }
}

export function requestFloatingBubblePermission(): void {
  try {
    getBridge()?.requestPermission?.();
  } catch {
    // 忽略异常
  }
}

/** 编辑完成后一键收起为桌面悬浮球（立即显现悬浮球并将花笺切入后台）。 */
export function collapseToFloatingBubble(): boolean {
  try {
    return Boolean(getBridge()?.collapseToBubble?.());
  } catch {
    return false;
  }
}

export function takePendingQuickNotes(): PendingQuickNote[] {
  try {
    const raw = getBridge()?.takePendingQuickNotes?.();
    if (!raw || raw === "[]") return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        text: typeof item.text === "string" ? item.text : "",
        openEditor: Boolean(item.openEditor),
        createdAt: typeof item.createdAt === "number" ? item.createdAt : undefined,
      }));
  } catch {
    return [];
  }
}

/** 把速记纯文本转成安全的普通笔记 HTML 片段（不污染同步结构）。 */
export function quickTextToPlainHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const lines = escaped.split(/\r?\n/);
  if (lines.length <= 1) return lines[0] ?? "";
  return lines
    .map((line) => (line ? `<div>${line}</div>` : "<div><br></div>"))
    .join("");
}
