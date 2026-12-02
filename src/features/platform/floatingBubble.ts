//! Android 原生「FV 风格悬浮窗 / 截图速记 / 剪贴板读图 / 备份分享」前端桥接层。
//! 桌面端自动降级为空操作或浏览器标准 Clipboard API，不引入额外 Rust 依赖。

export interface PendingQuickNote {
  id?: string;
  targetNoteId?: string;
  updateMode?: "replace" | "append" | "open";
  title?: string;
  text: string;
  imagePaths?: string[];
  audioPaths?: string[];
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
  takePendingShortcut?: () => string;
  readClipboardImage?: () => string | null;
  shareBackupFile?: (filePath: string) => boolean;
  sharePosterImage?: (filePath: string) => boolean;
  savePosterToGallery?: (filePath: string) => boolean;
  isQuickScreenshotReady?: () => boolean;
  getQuickScreenshotState?: () => string;
  openQuickScreenshotSettings?: () => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  openBatteryOptimizationSettings?: () => void;
  setPaperTheme?: (
    paper: string,
    paperWarm: string,
    paperDeep: string,
    ink: string,
    inkSoft: string,
    accent: string,
    accentMist: string,
    isDark: boolean,
  ) => void;
  setThemeMode?: (mode: string) => void;
  isBiometricAvailable?: () => boolean;
  authenticateBiometric?: (requestId: string, title: string, subtitle: string) => void;
  setSecureScreen?: (enabled: boolean) => void;
  hapticFeedback?: (kind: string) => void;
  getMonetSeedHex?: () => string;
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

export type QuickScreenshotState = "ready" | "stalled" | "off";

export function isQuickScreenshotReady(): boolean {
  try {
    return Boolean(getBridge()?.isQuickScreenshotReady?.());
  } catch {
    return false;
  }
}

export function getQuickScreenshotState(): QuickScreenshotState {
  try {
    const raw = getBridge()?.getQuickScreenshotState?.();
    if (raw === "ready" || raw === "stalled" || raw === "off") return raw;
    return isQuickScreenshotReady() ? "ready" : "off";
  } catch {
    return "off";
  }
}

export function openQuickScreenshotSettings(): void {
  try {
    getBridge()?.openQuickScreenshotSettings?.();
  } catch {
    // 忽略异常
  }
}

export function isIgnoringBatteryOptimizations(): boolean {
  try {
    return Boolean(getBridge()?.isIgnoringBatteryOptimizations?.());
  } catch {
    return false;
  }
}

export function openBatteryOptimizationSettings(): void {
  try {
    getBridge()?.openBatteryOptimizationSettings?.();
  } catch {
    // 忽略异常
  }
}

export interface FloatingCardThemePalette {
  paper: string;
  paperWarm: string;
  paperDeep: string;
  ink: string;
  inkSoft: string;
  accent: string;
  accentMist: string;
  isDark: boolean;
}

/** v1.7.0：将当前东方纸色主题同步到 Android 原生悬浮窗（桌面端静默无操作）。 */
export function syncFloatingCardTheme(palette: FloatingCardThemePalette): void {
  try {
    getBridge()?.setPaperTheme?.(
      palette.paper,
      palette.paperWarm,
      palette.paperDeep,
      palette.ink,
      palette.inkSoft,
      palette.accent,
      palette.accentMist,
      palette.isDark,
    );
  } catch {
    // 忽略旧端无此方法的异常
  }
}

/** v3.0.3：将用户明暗偏好同步到 Android 12+ UiModeManager.setApplicationNightMode，令下次冷启系统开屏直接匹配明暗色。 */
export function syncNativeThemeMode(mode: "light" | "dark" | "system"): void {
  try {
    getBridge()?.setThemeMode?.(mode);
  } catch {
    // 忽略旧端或桌面端无此方法的异常
  }
}

/** v3.1.0：检测 Android 设备是否可用系统指纹 / 面容生物识别。 */
export function isNativeBiometricAvailable(): boolean {
  try {
    return Boolean(getBridge()?.isBiometricAvailable?.());
  } catch {
    return false;
  }
}

const pendingBiometricResolvers = new Map<
  string,
  (result: { ok: boolean; reason?: string }) => void
>();
let biometricSeq = 0;

if (typeof window !== "undefined") {
  (
    window as Window & {
      __sujiBiometricResult?: (requestId: string, ok: boolean, reason: string) => void;
    }
  ).__sujiBiometricResult = (requestId: string, ok: boolean, reason: string) => {
    const resolver = pendingBiometricResolvers.get(requestId);
    if (!resolver) return;
    pendingBiometricResolvers.delete(requestId);
    resolver({ ok: Boolean(ok), reason: reason || undefined });
  };
}

/** v3.1.0：调起 Android 原生系统指纹 / 面容验证对话框（桌面端或不支持设备立即返回 unavailable）。 */
export function requestNativeBiometricAuth(
  title = "开启素记暗匣",
  subtitle = "验证指纹或面容以查看私密笔记",
): Promise<{ ok: boolean; reason?: string }> {
  const bridge = getBridge();
  if (!bridge?.authenticateBiometric || !isNativeBiometricAvailable()) {
    return Promise.resolve({ ok: false, reason: "unavailable" });
  }
  const requestId = `bio-${Date.now()}-${++biometricSeq}`;
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      if (pendingBiometricResolvers.delete(requestId)) {
        resolve({ ok: false, reason: "timeout" });
      }
    }, 60_000);
    pendingBiometricResolvers.set(requestId, (result) => {
      window.clearTimeout(timeout);
      resolve(result);
    });
    try {
      bridge.authenticateBiometric?.(requestId, title, subtitle);
    } catch {
      window.clearTimeout(timeout);
      pendingBiometricResolvers.delete(requestId);
      resolve({ ok: false, reason: "bridge_error" });
    }
  });
}

/** v3.1.0：控制 Android FLAG_SECURE（在私密暗匣或私密笔记内防截屏、防多任务缩略图泄露）。 */
export function setNativeSecureScreen(enabled: boolean): void {
  try {
    getBridge()?.setSecureScreen?.(enabled);
  } catch {
    // 桌面端或旧端静默忽略
  }
}

/** v3.1.0：触发 Android 轻量触感震动反馈（如深拉瀑布流越界开启暗匣、长按 Logo 暗门）。 */
export function triggerNativeHaptic(kind: "light" | "confirm" = "light"): void {
  try {
    getBridge()?.hapticFeedback?.(kind);
  } catch {
    // 桌面端静默忽略
  }
}

/** v3.1.1：读取 Android 12+ 系统壁纸莫奈取色（#RRGGBB）；桌面端或旧版 Android 返回 null。 */
export function getNativeMonetSeedHex(): string | null {
  try {
    const raw = getBridge()?.getMonetSeedHex?.();
    if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
      return raw.trim().toLowerCase();
    }
    return null;
  } catch {
    return null;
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

export type AndroidShortcutAction = "quick_voice" | "quick_new_note";

/** v3.0.0：取出 Android 桌面图标长按快捷方式待执行动作（冷启动兜底消费）。 */
export function takePendingAndroidShortcut(): AndroidShortcutAction | null {
  try {
    const raw = getBridge()?.takePendingShortcut?.();
    if (raw === "quick_voice" || raw === "quick_new_note") return raw;
    return null;
  } catch {
    return null;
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
        id: typeof item.id === "string" ? item.id : undefined,
        targetNoteId:
          typeof item.targetNoteId === "string" && item.targetNoteId.trim().length > 0
            ? item.targetNoteId.trim()
            : undefined,
        updateMode:
          item.updateMode === "replace" || item.updateMode === "append" || item.updateMode === "open"
            ? item.updateMode
            : undefined,
        title: typeof item.title === "string" ? item.title : undefined,
        text: typeof item.text === "string" ? item.text : "",
        imagePaths: Array.isArray(item.imagePaths)
          ? item.imagePaths.filter((p): p is string => typeof p === "string" && p.length > 0)
          : undefined,
        audioPaths: Array.isArray(item.audioPaths)
          ? item.audioPaths.filter((p): p is string => typeof p === "string" && p.length > 0)
          : undefined,
        openEditor: Boolean(item.openEditor),
        createdAt: typeof item.createdAt === "number" ? item.createdAt : undefined,
      }));
  } catch {
    return [];
  }
}

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
};

/** 从 Android 原生剪贴板读取图片（支持系统相册/输入法剪贴板中的 content:// 图片）。 */
export function readNativeClipboardImage(): File | null {
  try {
    const raw = getBridge()?.readClipboardImage?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ext?: string; dataB64?: string };
    if (!parsed?.dataB64) return null;
    const ext = (parsed.ext || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
    const mime = EXT_TO_MIME[ext] ?? "image/png";
    const bin = atob(parsed.dataB64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], `clipboard-${Date.now()}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

/** 跨端读取剪贴板图片：Android 优先走原生 ClipboardManager，桌面端走 Web Clipboard API。 */
export async function readClipboardImageFiles(): Promise<File[]> {
  const nativeFile = readNativeClipboardImage();
  if (nativeFile) return [nativeFile];

  if (typeof navigator !== "undefined" && navigator.clipboard && "read" in navigator.clipboard) {
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const rawExt = imageType.split("/")[1]?.split("+")[0]?.toLowerCase() ?? "png";
        const ext = rawExt === "jpeg" ? "jpg" : rawExt;
        files.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType }));
      }
      if (files.length > 0) return files;
    } catch {
      // 权限受限或剪贴板无图片时静默回退
    }
  }
  return [];
}

/** 调起 Android 原生系统分享 / 保存面板导出备份压缩包。 */
export function shareNativeBackupFile(filePath: string): boolean {
  try {
    return Boolean(getBridge()?.shareBackupFile?.(filePath));
  } catch {
    return false;
  }
}

export function shareNativePosterImage(filePath: string): boolean {
  try {
    return Boolean(getBridge()?.sharePosterImage?.(filePath));
  } catch {
    return false;
  }
}

/** v3.2.0：将长图直接写入 Android 系统相册（Pictures/素记/），无需弹出系统分享菜单。 */
export function saveNativePosterToGallery(filePath: string): boolean {
  try {
    return Boolean(getBridge()?.savePosterToGallery?.(filePath));
  } catch {
    return false;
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
