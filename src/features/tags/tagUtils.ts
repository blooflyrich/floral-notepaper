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

export type TagSortMode = "frequency" | "hierarchy" | "name";

export interface TagHierarchyGroup {
  /** 根前缀名（例如 `交易`） */
  root: string;
  /** 若存在与根前缀同名的独立印签，则保存其统计项 */
  rootStat: TagStat | null;
  /** 该根前缀下的全部子印签（如 `交易/早盘`、`交易/复盘`） */
  children: TagStat[];
  /** 组内各印签频次之和（供组排序） */
  totalMentions: number;
  /** 组内是否包含置顶印签 */
  hasPinned: boolean;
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
    const noteTags = (note.tags ?? [])
      .map((t) => normalizeTagName(t).toLowerCase())
      .filter(Boolean);
    if (noteTags.length === 0) return false;
    return wanted.every((target) =>
      noteTags.some((nt) => nt === target || nt.startsWith(`${target}/`)),
    );
  });
}

/**
 * 主页单行筛选轨智能三段排序：
 * 1) 当前已选印签（永不滚出视野，一眼可取消）；
 * 2) 用户置顶常用印签（严格按置顶先后顺序，仅提权当前作用域内真实存在的印签，零暗匣泄露）；
 * 3) 其余印签（保持原频次降序 → 自然序）。
 */
export function orderTagsForRibbon(
  stats: readonly TagStat[],
  activeTags: readonly string[],
  pinnedTags: readonly string[],
): TagStat[] {
  const byKey = new Map<string, TagStat>();
  for (const s of stats) {
    byKey.set(s.tag.toLowerCase(), s);
  }
  const used = new Set<string>();
  const ordered: TagStat[] = [];

  for (const raw of activeTags) {
    const key = normalizeTagName(raw).toLowerCase();
    const hit = byKey.get(key);
    if (hit && !used.has(key)) {
      used.add(key);
      ordered.push(hit);
    }
  }
  for (const raw of pinnedTags) {
    const key = normalizeTagName(raw).toLowerCase();
    const hit = byKey.get(key);
    if (hit && !used.has(key)) {
      used.add(key);
      ordered.push(hit);
    }
  }
  for (const s of stats) {
    const key = s.tag.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      ordered.push(s);
    }
  }
  return ordered;
}

/** 提取当前作用域内真实存在的置顶印签（保留跨设备同步顺序）。 */
export function resolveScopedPinnedStats(
  stats: readonly TagStat[],
  pinnedTags: readonly string[],
): TagStat[] {
  const byKey = new Map<string, TagStat>();
  for (const s of stats) {
    byKey.set(s.tag.toLowerCase(), s);
  }
  const out: TagStat[] = [];
  const seen = new Set<string>();
  for (const raw of pinnedTags) {
    const key = normalizeTagName(raw).toLowerCase();
    if (!key || seen.has(key)) continue;
    const hit = byKey.get(key);
    if (hit) {
      seen.add(key);
      out.push(hit);
    }
  }
  return out;
}

export function filterTagStats(stats: readonly TagStat[], query: string): TagStat[] {
  const q = query.trim().replace(/^#+/, "").toLowerCase();
  if (!q) return [...stats];
  return stats.filter((s) => s.tag.toLowerCase().includes(q));
}

export function sortTagStats(
  stats: readonly TagStat[],
  mode: Exclude<TagSortMode, "hierarchy">,
  pinnedTags: readonly string[] = [],
): TagStat[] {
  const pinOrder = new Map<string, number>();
  pinnedTags.forEach((raw, idx) => {
    const key = normalizeTagName(raw).toLowerCase();
    if (key && !pinOrder.has(key)) pinOrder.set(key, idx);
  });
  return [...stats].sort((a, b) => {
    const pa = pinOrder.get(a.tag.toLowerCase());
    const pb = pinOrder.get(b.tag.toLowerCase());
    if (pa !== undefined && pb !== undefined && pa !== pb) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    if (mode === "name") {
      return a.tag.localeCompare(b.tag, "zh-CN");
    }
    return b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN");
  });
}

/**
 * 按根前缀将印签归族（`交易` + `交易/早盘` + `交易/复盘` 归为同一家族）。
 */
export function groupTagStatsByHierarchy(
  stats: readonly TagStat[],
  pinnedTags: readonly string[] = [],
): TagHierarchyGroup[] {
  const pinSet = new Set(pinnedTags.map((t) => normalizeTagName(t).toLowerCase()).filter(Boolean));
  const groups = new Map<
    string,
    {
      root: string;
      rootStat: TagStat | null;
      children: TagStat[];
      totalMentions: number;
      hasPinned: boolean;
    }
  >();

  for (const stat of stats) {
    const slashIdx = stat.tag.indexOf("/");
    const rootName = slashIdx > 0 ? stat.tag.slice(0, slashIdx) : stat.tag;
    const rootKey = rootName.toLowerCase();
    let entry = groups.get(rootKey);
    if (!entry) {
      entry = {
        root: rootName,
        rootStat: null,
        children: [],
        totalMentions: 0,
        hasPinned: false,
      };
      groups.set(rootKey, entry);
    }
    if (slashIdx > 0) {
      entry.children.push(stat);
    } else {
      entry.rootStat = stat;
      entry.root = stat.tag;
    }
    entry.totalMentions += stat.count;
    if (pinSet.has(stat.tag.toLowerCase())) {
      entry.hasPinned = true;
    }
  }

  return [...groups.values()]
    .map((g) => ({
      root: g.root,
      rootStat: g.rootStat,
      children: [...g.children].sort(
        (a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"),
      ),
      totalMentions: g.totalMentions,
      hasPinned: g.hasPinned,
      pigment: getTagPigment(g.root),
    }))
    .sort((a, b) => {
      if (a.hasPinned !== b.hasPinned) return a.hasPinned ? -1 : 1;
      const aHasChildren = a.children.length > 0 ? 1 : 0;
      const bHasChildren = b.children.length > 0 ? 1 : 0;
      if (aHasChildren !== bHasChildren) return bHasChildren - aHasChildren;
      return b.totalMentions - a.totalMentions || a.root.localeCompare(b.root, "zh-CN");
    });
}

export function togglePinnedTagList(pinnedTags: readonly string[], targetTag: string): string[] {
  const clean = normalizeTagName(targetTag);
  if (!clean) return [...pinnedTags];
  const key = clean.toLowerCase();
  const exists = pinnedTags.some((t) => normalizeTagName(t).toLowerCase() === key);
  if (exists) {
    return pinnedTags.filter((t) => normalizeTagName(t).toLowerCase() !== key);
  }
  return [...pinnedTags, clean];
}

export function movePinnedTag(
  pinnedTags: readonly string[],
  targetTag: string,
  delta: -1 | 1,
): string[] {
  const key = normalizeTagName(targetTag).toLowerCase();
  const idx = pinnedTags.findIndex((t) => normalizeTagName(t).toLowerCase() === key);
  if (idx < 0) return [...pinnedTags];
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= pinnedTags.length) return [...pinnedTags];
  const copy = [...pinnedTags];
  const [item] = copy.splice(idx, 1);
  copy.splice(nextIdx, 0, item);
  return copy;
}

/** 统计某个印签在当前作用域下拥有的子印签种类数（如 `交易` 下有 `交易/早盘`、`交易/复盘` 返回 2）。 */
export function countChildTags(stats: readonly TagStat[], parentTag: string): number {
  const parentLower = normalizeTagName(parentTag).toLowerCase();
  if (!parentLower) return 0;
  const prefix = `${parentLower}/`;
  return stats.filter((s) => s.tag.toLowerCase().startsWith(prefix)).length;
}

/** 统计受重命名/删除影响的笔记篇数（仅计入当前作用域 `scopedNotes`）。 */
export function countAffectedNotesForTag(
  notes: readonly NoteMetadata[],
  targetTag: string,
  includeChildren: boolean,
): number {
  const targetLower = normalizeTagName(targetTag).toLowerCase();
  if (!targetLower) return 0;
  const prefix = `${targetLower}/`;
  let count = 0;
  for (const note of notes) {
    const matched = (note.tags ?? []).some((raw) => {
      const lower = normalizeTagName(raw).toLowerCase();
      return lower === targetLower || (includeChildren && lower.startsWith(prefix));
    });
    if (matched) count += 1;
  }
  return count;
}

/** 重命名印签后同步更新当前激活的筛选标签，避免停留在已失效的旧名。 */
export function remapActiveTagsAfterRename(
  activeTags: readonly string[],
  oldTag: string,
  newTag: string,
  includeChildren: boolean,
): string[] {
  const oldClean = normalizeTagName(oldTag);
  const newClean = normalizeTagName(newTag);
  if (!oldClean || !newClean) return [...activeTags];
  const oldSegs = oldClean.split("/").map((s) => s.toLowerCase());
  const mapped = activeTags.map((raw) => {
    const clean = normalizeTagName(raw);
    if (!clean) return "";
    const segs = clean.split("/");
    if (segs.length < oldSegs.length) return clean;
    const prefixMatches = oldSegs.every((seg, i) => segs[i]?.toLowerCase() === seg);
    if (!prefixMatches) return clean;
    if (segs.length === oldSegs.length) return newClean;
    if (!includeChildren) return clean;
    return `${newClean}/${segs.slice(oldSegs.length).join("/")}`;
  });
  return normalizeTagList(mapped);
}

/** 删除印签后从当前激活的筛选标签中剔除被删项。 */
export function remapActiveTagsAfterDelete(
  activeTags: readonly string[],
  targetTag: string,
  includeChildren: boolean,
): string[] {
  const clean = normalizeTagName(targetTag);
  if (!clean) return [...activeTags];
  const targetSegs = clean.split("/").map((s) => s.toLowerCase());
  return activeTags.filter((raw) => {
    const norm = normalizeTagName(raw);
    if (!norm) return false;
    const segs = norm.split("/");
    if (segs.length < targetSegs.length) return true;
    if (!includeChildren && segs.length !== targetSegs.length) return true;
    return !targetSegs.every((seg, i) => segs[i]?.toLowerCase() === seg);
  });
}

/** 提取印签的叶子名与当前所属分组（如 `工作/周报` → `{ group: "工作", leaf: "周报" }`）。 */
export function splitTagGroupAndLeaf(tag: string): { group: string; leaf: string } {
  const clean = normalizeTagName(tag);
  const slashIdx = clean.lastIndexOf("/");
  if (slashIdx <= 0) return { group: "", leaf: clean };
  return {
    group: clean.slice(0, slashIdx),
    leaf: clean.slice(slashIdx + 1),
  };
}

/** 收集当前作用域内已存在的全部大类/分组前缀（去重并按出现频次降序），供「归入分组…」一键点选。 */
export function collectExistingTagGroups(stats: readonly TagStat[]): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const s of stats) {
    const slashIdx = s.tag.indexOf("/");
    if (slashIdx <= 0) continue;
    const prefix = s.tag.slice(0, s.tag.lastIndexOf("/"));
    const root = s.tag.slice(0, slashIdx);
    for (const candidate of prefix === root ? [root] : [root, prefix]) {
      const key = candidate.toLowerCase();
      const prev = counts.get(key);
      if (prev) prev.count += s.count;
      else counts.set(key, { label: candidate, count: s.count });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"))
    .map((entry) => entry.label);
}

/** 根据目标分组名拼出归组后的完整印签名（`groupName` 为空表示移出分组恢复为叶子名）。 */
export function buildGroupedTagName(tag: string, groupName: string): string {
  const { leaf } = splitTagGroupAndLeaf(tag);
  if (!leaf) return "";
  const cleanGroup = normalizeTagName(groupName);
  if (!cleanGroup) return leaf;
  return normalizeTagName(`${cleanGroup}/${leaf}`);
}
