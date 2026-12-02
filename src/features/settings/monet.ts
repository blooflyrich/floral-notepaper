import { invoke } from "@tauri-apps/api/core";
import { getNativeMonetSeedHex } from "../platform/floatingBubble";

export interface OrientalMonetPalette {
  mode: "light" | "dark";
  seedHex: string;
  paper: string;
  paperWarm: string;
  paperDeep: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  inkGhost: string;
  bamboo: string;
  bambooLight: string;
  bambooMist: string;
  cloud: string;
  /** 供液态玻璃焦散、边沿折射与暗匣氛围使用的 "r, g, b" 字符串 */
  accentRgb: string;
  /** 暖/冷互补微光（用于无封面图卡片顶部天光与底部折射形成真实棱镜色温差） */
  prismWarmRgb: string;
  prismCoolRgb: string;
}

const DEFAULT_SEED_HEX = "#2d5a3d";
const STORAGE_KEY = "suji-monet-seed-hex";
const MANUAL_STORAGE_KEY = "suji-monet-manual-seed-hex";

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function normalizeHexColor(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^[0-9a-f]{6}$/.test(trimmed)) return `#${trimmed}`;
  return null;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex) ?? DEFAULT_SEED_HEX;
  const n = Number.parseInt(normalized.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (c: number) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** RGB (0–255) -> HSL (h: 0–360, s: 0–100, l: 0–100) */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l * 100];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [(h * 60 + 360) % 360, s * 100, l * 100];
}

/** HSL (h: 0–360, s: 0–100, l: 0–100) -> RGB (0–255) */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return [v, v, v];
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const hUnit = hn / 360;
  return [
    Math.round(hue2rgb(hUnit + 1 / 3) * 255),
    Math.round(hue2rgb(hUnit) * 255),
    Math.round(hue2rgb(hUnit - 1 / 3) * 255),
  ];
}

function hslHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return rgbToHex(r, g, b);
}

function hslRgbStr(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return `${r}, ${g}, ${b}`;
}

/**
 * v3.1.1「彩笺莫奈」东方低饱和矿物护栏算法：
 * - 提取系统壁纸莫奈主色相 Hue，避免 Material You 原生刺眼高饱和荧光色破坏宣纸观感；
 * - 浅色模式锁定 96% 高明度 + 极轻壁纸气韵（淡彩宣纸），深色模式锁定 12% 静谧暗墨底；
 * - 若系统壁纸为纯黑白灰（饱和度极低），温柔回退至温润竹青色相（144°）。
 */
export function buildOrientalMonetPalette(
  seedHex: string | null | undefined,
  mode: "light" | "dark",
): OrientalMonetPalette {
  const normalized = normalizeHexColor(seedHex) ?? DEFAULT_SEED_HEX;
  const [r, g, b] = parseHexRgb(normalized);
  const [rawH, rawS] = rgbToHsl(r, g, b);
  const effectiveH = rawS < 7 ? 144 : rawH;
  const effectiveS = rawS < 7 ? 32 : rawS;

  // 黄/黄绿色相在浅底上天生偏亮，略降明度保足 WCAG 文字可读性
  const isBrightYellowBand = effectiveH >= 42 && effectiveH <= 98;
  const accentLightL = isBrightYellowBand ? 30 : 34;

  const prismWarmH = (effectiveH + 26) % 360;
  const prismCoolH = (effectiveH + 332) % 360;

  if (mode === "dark") {
    const paperS = clamp(effectiveS * 0.22, 8, 16);
    const accentS = clamp(effectiveS * 0.68, 34, 52);
    return {
      mode: "dark",
      seedHex: normalized,
      paper: hslHex(effectiveH, paperS, 12.2),
      paperWarm: hslHex(effectiveH, clamp(paperS + 2, 9, 18), 16.0),
      paperDeep: hslHex(effectiveH, clamp(paperS + 3, 10, 20), 22.5),
      ink: hslHex(effectiveH, clamp(paperS * 0.7, 5, 12), 91.2),
      inkSoft: hslHex(effectiveH, clamp(paperS * 0.65, 5, 11), 73.5),
      inkFaint: hslHex(effectiveH, clamp(paperS * 0.55, 4, 10), 55.5),
      inkGhost: hslHex(effectiveH, clamp(paperS * 0.45, 4, 9), 41.5),
      bamboo: hslHex(effectiveH, accentS, 64),
      bambooLight: hslHex(effectiveH, clamp(accentS + 4, 38, 56), 73),
      bambooMist: hslHex(effectiveH, clamp(effectiveS * 0.34, 14, 26), 19.0),
      cloud: hslHex(effectiveH, clamp(paperS * 0.9, 7, 14), 9.6),
      accentRgb: hslRgbStr(effectiveH, clamp(accentS + 8, 40, 62), 64),
      prismWarmRgb: hslRgbStr(prismWarmH, clamp(accentS + 6, 36, 56), 62),
      prismCoolRgb: hslRgbStr(prismCoolH, clamp(accentS + 6, 36, 56), 60),
    };
  }

  const paperS = clamp(effectiveS * 0.30, 10, 22);
  const accentS = clamp(effectiveS * 0.70, 28, 48);
  return {
    mode: "light",
    seedHex: normalized,
    paper: hslHex(effectiveH, paperS, 96.4),
    paperWarm: hslHex(effectiveH, clamp(paperS + 3, 12, 25), 93.1),
    paperDeep: hslHex(effectiveH, clamp(paperS + 2, 12, 24), 87.6),
    ink: hslHex(effectiveH, clamp(paperS * 0.7, 7, 15), 11.8),
    inkSoft: hslHex(effectiveH, clamp(paperS * 0.65, 7, 14), 24.5),
    inkFaint: hslHex(effectiveH, clamp(paperS * 0.55, 5, 12), 43.5),
    inkGhost: hslHex(effectiveH, clamp(paperS * 0.45, 5, 10), 60.0),
    bamboo: hslHex(effectiveH, accentS, accentLightL),
    bambooLight: hslHex(effectiveH, clamp(accentS - 2, 26, 46), accentLightL + 8),
    bambooMist: hslHex(effectiveH, clamp(effectiveS * 0.42, 18, 34), 90.6),
    cloud: hslHex(effectiveH, clamp(paperS * 0.6, 6, 14), 99.2),
    accentRgb: hslRgbStr(effectiveH, clamp(accentS + 10, 36, 58), 44),
    prismWarmRgb: hslRgbStr(prismWarmH, clamp(accentS + 8, 34, 54), 50),
    prismCoolRgb: hslRgbStr(prismCoolH, clamp(accentS + 8, 34, 54), 48),
  };
}

/** 将任意提取到的主色（如封面图平均色或标签色）柔化为适合液态玻璃折射的 "r, g, b"。 */
export function harmonizeGlassTintRgb(
  r: number,
  g: number,
  b: number,
  isDark = false,
): string {
  const [h, s] = rgbToHsl(r, g, b);
  const safeH = s < 8 ? 144 : h;
  const safeS = clamp(s < 8 ? 30 : s * 0.85, 30, 62);
  const safeL = isDark ? 62 : 48;
  return hslRgbStr(safeH, safeS, safeL);
}

/** 按稳定字符串哈希微偏移主题主色相（±18°），让无主图卡片也呈现细腻独特的棱镜色泽。 */
export function deriveCardFallbackPrismRgb(
  seedKey: string,
  baseHex: string,
  isDark = false,
): string {
  let hash = 0;
  for (let i = 0; i < seedKey.length; i += 1) {
    hash = (hash * 31 + seedKey.charCodeAt(i)) | 0;
  }
  const hueOffset = ((Math.abs(hash) % 37) - 18); // -18° ~ +18°
  const [r, g, b] = parseHexRgb(baseHex);
  const [h, s] = rgbToHsl(r, g, b);
  const safeH = ((s < 8 ? 144 : h) + hueOffset + 360) % 360;
  const safeS = clamp(s < 8 ? 34 : s * 0.85, 32, 58);
  const safeL = isDark ? 63 : 47;
  return hslRgbStr(safeH, safeS, safeL);
}

export function getManualMonetSeedHex(): string | null {
  try {
    return normalizeHexColor(localStorage.getItem(MANUAL_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function setManualMonetSeedHex(hex: string | null): void {
  try {
    if (!hex) {
      localStorage.removeItem(MANUAL_STORAGE_KEY);
      return;
    }
    const normalized = normalizeHexColor(hex);
    if (normalized) {
      localStorage.setItem(MANUAL_STORAGE_KEY, normalized);
    }
  } catch {
    // 忽略受限环境
  }
}

export function getCachedMonetSeedHex(): string {
  // 若用户在设置页手动指定了自定义彩笺色，优先尊重用户选择
  const manual = getManualMonetSeedHex();
  if (manual) return manual;
  // Android 原生壁纸取色同步桥优先：首帧就能拿到实时壁纸莫奈色
  const nativeHex = getNativeMonetSeedHex();
  if (nativeHex) {
    setCachedMonetSeedHex(nativeHex);
    return nativeHex;
  }
  try {
    const cached = normalizeHexColor(localStorage.getItem(STORAGE_KEY));
    if (cached) return cached;
  } catch {
    // 忽略受限环境
  }
  return DEFAULT_SEED_HEX;
}

export function setCachedMonetSeedHex(hex: string): void {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return;
  try {
    localStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // 忽略受限环境
  }
}

/** 异步拉取桌面端（Windows DWM）或 Android 原生系统莫奈主色并写入缓存；forceWallpaper=true 时清除手动色覆盖。 */
export async function refreshSystemMonetSeedHex(forceWallpaper = false): Promise<string> {
  if (forceWallpaper) {
    setManualMonetSeedHex(null);
  } else {
    const manual = getManualMonetSeedHex();
    if (manual) return manual;
  }
  const nativeHex = getNativeMonetSeedHex();
  if (nativeHex) {
    setCachedMonetSeedHex(nativeHex);
    return nativeHex;
  }
  try {
    const fromRust = await invoke<string | null>("system_accent_color");
    const normalized = normalizeHexColor(fromRust);
    if (normalized) {
      setCachedMonetSeedHex(normalized);
      return normalized;
    }
  } catch {
    // 非 Tauri 环境或无系统色时保持缓存/默认
  }
  return getCachedMonetSeedHex();
}
