import type { CSSProperties } from "react";
import type { NoteMetadata } from "../notes/types";

export interface TagPigment {
  id: string;
  name: string;
  light: string;
  dark: string;
}

/**
 * 东方古彩 8 色矿物颜料盘：
 * 按标签名（层级标签取根段）确定性哈希分配，保证同族标签色系和谐、五套宣纸主题皆清晰雅致。
 */
export const TAG_PIGMENTS: readonly TagPigment[] = [
  { id: "bamboo", name: "竹青", light: "#2d5a3d", dark: "#72bf90" },
  { id: "indigo", name: "黛蓝", light: "#355c7d", dark: "#82b2e0" },
  { id: "ochre", name: "赭石", light: "#9b5536", dark: "#e09978" },
  { id: "rouge", name: "胭脂", light: "#a14354", dark: "#e58797" },
  { id: "gamboge", name: "藤黄", light: "#946b1e", dark: "#dcb863" },
  { id: "turquoise", name: "松石", light: "#226c6a", dark: "#69c0bc" },
  { id: "sandalwood", name: "紫檀", light: "#6b4a7d", dark: "#b895cb" },
  { id: "inkstone", name: "墨韵", light: "#4a5853", dark: "#97aba3" },
] as const;

export const STARTER_TAG_SUGGESTIONS: readonly string[] = [
  "复盘",
  "灵感",
  "待办",
  "摘录",
  "工作",
  "日常",
] as const;

export interface TagStat {
  tag: string;
  count: number;
  pigment: TagPigment;
}

/** 与后端一致的单标签清洗：去前导 `#`、空白、首尾 `/`，合并连续斜杠，限长 32 字符。 */
export function normalizeTagName(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/^#+/, "")
    .trim()
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  let out = "";
  for (const ch of trimmed) {
    if (/[\p{L}\p{N}_\-/]/u.test(ch)) {
      out += ch;
      if (out.length >= 32) break;
    } else {
      break;
    }
  }
  return out.replace(/^\/+|\/+$/g, "");
}

export function normalizeTagList(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = normalizeTagName(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

/** 确定性 FNV-1a 哈希：层级标签 `交易/早盘` 与 `交易/复盘` 共享根段 `交易` 的同色系矿物雅色。 */
export function getTagPigment(tag: string): TagPigment {
  const root = normalizeTagName(tag).split("/")[0]?.toLowerCase() ?? "";
  let hash = 2166136261;
  for (let i = 0; i < root.length; i += 1) {
    hash ^= root.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % TAG_PIGMENTS.length;
  return TAG_PIGMENTS[index] ?? TAG_PIGMENTS[0];
}

export function getTagStyleVars(tag: string): CSSProperties {
  const pigment = getTagPigment(tag);
  return {
    ["--tag-color-light" as string]: pigment.light,
    ["--tag-color-dark" as string]: pigment.dark,
  };
}

/**
 * 统计当前笔记列表中的全部标签频次（频次降序，同频按中文/字母自然序）。
 */
export function collectTagStats(notes: readonly NoteMetadata[]): TagStat[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const note of notes) {
    const tags = note.tags ?? [];
    for (const raw of tags) {
      const clean = normalizeTagName(raw);
      if (!clean) continue;
      const key = clean.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { label: clean, count: 1 });
      }
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"))
    .map((entry) => ({
      tag: entry.label,
      count: entry.count,
      pigment: getTagPigment(entry.label),
    }));
}

/**
 * 按选中的标签列表交集筛选笔记；支持层级前缀匹配（选 `交易` 可命中 `交易` 与 `交易/复盘`）。
 */
export function filterNotesByTags(
  notes: readonly NoteMetadata[],
  activeTags: readonly string[],
): NoteMetadata[] {
  const wanted = activeTags.map((t) => normalizeTagName(t).toLowerCase()).filter(Boolean);
  if (wanted.length === 0) return [...notes];
  return notes.filter((note) => {
    const noteTags = (note.tags ?? []).map((t) => normalizeTagName(t).toLowerCase()).filter(Boolean);
    if (noteTags.length === 0) return false;
    return wanted.every((target) =>
      noteTags.some((nt) => nt === target || nt.startsWith(`${target}/`)),
    );
  });
}
