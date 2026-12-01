import type { PaperTexture, PaperThemeId, ThemeOption } from "./types";
import { syncFloatingCardTheme, syncNativeThemeMode } from "../platform/floatingBubble";

export interface PaperThemeMeta {
  id: PaperThemeId;
  name: string;
  subtitle: string;
  mode: "light" | "dark";
  paper: string;
  paperWarm: string;
  paperDeep: string;
  ink: string;
  inkSoft: string;
  accent: string;
  accentMist: string;
  cloud: string;
}

/** v1.7.0 五套精选东方纸色主题（3 浅 2 深），全端与桌面磁贴/Android 悬浮窗联动。 */
export const PAPER_THEMES: readonly PaperThemeMeta[] = [
  {
    id: "xuan",
    name: "宣纸",
    subtitle: "暖白竹青",
    mode: "light",
    paper: "#f6f3ec",
    paperWarm: "#f0ebe0",
    paperDeep: "#e8e1d3",
    ink: "#1a1a18",
    inkSoft: "#3d3d38",
    accent: "#2d5a3d",
    accentMist: "#e8f0eb",
    cloud: "#ffffff",
  },
  {
    id: "frost",
    name: "霜白",
    subtitle: "天青月白",
    mode: "light",
    paper: "#f6f8fb",
    paperWarm: "#edf1f7",
    paperDeep: "#dde4ee",
    ink: "#18202b",
    inkSoft: "#394452",
    accent: "#2b5b7a",
    accentMist: "#e4eef5",
    cloud: "#ffffff",
  },
  {
    id: "bamboo-mist",
    name: "竹露",
    subtitle: "浅青护眼",
    mode: "light",
    paper: "#eef4ef",
    paperWarm: "#e3ede5",
    paperDeep: "#cfe0d3",
    ink: "#1a241d",
    inkSoft: "#384a3d",
    accent: "#24593c",
    accentMist: "#dcebe0",
    cloud: "#f8fcf9",
  },
  {
    id: "parchment-dark",
    name: "暖羊皮",
    subtitle: "夜读暖暗",
    mode: "dark",
    paper: "#25211c",
    paperWarm: "#302b24",
    paperDeep: "#423b32",
    ink: "#ece5d8",
    inkSoft: "#c2b9aa",
    accent: "#68b584",
    accentMist: "#223328",
    cloud: "#1e1b17",
  },
  {
    id: "pine-ink",
    name: "松烟墨",
    subtitle: "深邃暗黑",
    mode: "dark",
    paper: "#191b1d",
    paperWarm: "#222528",
    paperDeep: "#32363b",
    ink: "#e5e7eb",
    inkSoft: "#b4b9c0",
    accent: "#4faa70",
    accentMist: "#192c21",
    cloud: "#131517",
  },
] as const;

const PAPER_THEME_MAP = new Map<PaperThemeId, PaperThemeMeta>(
  PAPER_THEMES.map((item) => [item.id, item]),
);

export function normalizePaperTheme(value?: string | null): PaperThemeId {
  if (value && PAPER_THEME_MAP.has(value as PaperThemeId)) {
    return value as PaperThemeId;
  }
  return "xuan";
}

export function getPaperThemeMeta(id?: string | null): PaperThemeMeta {
  return PAPER_THEME_MAP.get(normalizePaperTheme(id)) ?? PAPER_THEMES[0];
}

function resolveMode(option: ThemeOption): "light" | "dark" {
  if (option === "system") {
    return typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return option;
}

export function resolvePaperThemeForMode(
  option: ThemeOption,
  paperTheme?: PaperThemeId | string,
): { resolvedMode: "light" | "dark"; resolvedPaper: PaperThemeId } {
  const resolvedMode = resolveMode(option);
  const meta = getPaperThemeMeta(paperTheme);
  if (meta.mode === resolvedMode) {
    return { resolvedMode, resolvedPaper: meta.id };
  }
  return {
    resolvedMode,
    resolvedPaper: resolvedMode === "dark" ? "pine-ink" : "xuan",
  };
}

export function normalizePaperTexture(value?: string | null): PaperTexture {
  if (value === "off" || value === "subtle" || value === "rich") return value;
  return "subtle";
}

export function applyPaperTexture(texture?: PaperTexture | string | null): void {
  const stored =
    texture ??
    (typeof localStorage !== "undefined" ? localStorage.getItem("paper-texture") : null) ??
    "subtle";
  const resolved = normalizePaperTexture(stored);
  try {
    localStorage.setItem("paper-texture", resolved);
  } catch {
    // 忽略无痕或受限环境异常
  }
  document.documentElement.setAttribute("data-paper-texture", resolved);
}

/** v3.0.3：开关瀑布流与列表卡片的「液态玻璃（Liquid Glass）」半透明折射质感。 */
export function applyLiquidGlassCards(enabled?: boolean | null): void {
  const resolved =
    typeof enabled === "boolean"
      ? enabled
      : typeof localStorage !== "undefined" && localStorage.getItem("card-glass") === "on";
  const attr = resolved ? "on" : "off";
  try {
    localStorage.setItem("card-glass", attr);
  } catch {
    // 忽略无痕或受限环境异常
  }
  document.documentElement.setAttribute("data-card-glass", attr);
}

export function applyTheme(
  option: ThemeOption,
  paperTheme?: PaperThemeId | string,
  paperTexture?: PaperTexture | string,
): void {
  const root = document.documentElement;
  const storedPaper =
    paperTheme ??
    (typeof localStorage !== "undefined" ? localStorage.getItem("paper-theme") : null) ??
    "xuan";
  const normalizedPaper = normalizePaperTheme(storedPaper);
  const { resolvedMode, resolvedPaper } = resolvePaperThemeForMode(option, normalizedPaper);
  const meta = getPaperThemeMeta(resolvedPaper);
  applyPaperTexture(paperTexture);

  try {
    localStorage.setItem("theme-option", option);
    localStorage.setItem("theme-resolved", resolvedMode);
    localStorage.setItem("paper-theme", normalizedPaper);
    localStorage.setItem("paper-theme-resolved", resolvedPaper);
  } catch {
    // 无痕或受限环境下忽略 localStorage 异常
  }

  const changed =
    root.getAttribute("data-theme") !== resolvedMode ||
    root.getAttribute("data-paper-theme") !== resolvedPaper;
  if (changed) {
    root.classList.add("theme-transition");
    root.setAttribute("data-theme", resolvedMode);
    root.setAttribute("data-paper-theme", resolvedPaper);
    setTimeout(() => root.classList.remove("theme-transition"), 400);
  } else if (!root.hasAttribute("data-paper-theme")) {
    root.setAttribute("data-paper-theme", resolvedPaper);
  }

  if (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)) {
    root.style.backgroundColor = meta.paper;
  }

  syncFloatingCardTheme({
    paper: meta.paper,
    paperWarm: meta.paperWarm,
    paperDeep: meta.paperDeep,
    ink: meta.ink,
    inkSoft: meta.inkSoft,
    accent: meta.accent,
    accentMist: meta.accentMist,
    isDark: meta.mode === "dark",
  });
  syncNativeThemeMode(option);
}

let systemListener: (() => void) | null = null;

export function watchSystemTheme(
  option: ThemeOption,
  paperTheme?: PaperThemeId | string,
): () => void {
  if (systemListener) {
    systemListener();
    systemListener = null;
  }

  if (option !== "system") return () => {};

  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = () => applyTheme("system", paperTheme);
  mql.addEventListener("change", handler);

  const cleanup = () => {
    mql.removeEventListener("change", handler);
    // 仅当自己仍是当前单例时才清空全局引用；否则会把后来者
    // （如设置面板刚注册的监听）的注销入口抹掉，造成监听泄漏
    if (systemListener === cleanup) {
      systemListener = null;
    }
  };
  systemListener = cleanup;
  return cleanup;
}
