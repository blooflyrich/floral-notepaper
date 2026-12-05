import { describe, expect, it } from "vitest";
import type { NoteMetadata } from "../notes/types";
import {
  buildGroupedTagName,
  collectExistingTagGroups,
  collectTagStats,
  countAffectedNotesForTag,
  countChildTags,
  filterNotesByTags,
  filterTagStats,
  getTagPigment,
  groupTagStatsByHierarchy,
  movePinnedTag,
  normalizeTagList,
  normalizeTagName,
  orderTagsForRibbon,
  remapActiveTagsAfterDelete,
  remapActiveTagsAfterRename,
  resolveScopedPinnedStats,
  splitTagGroupAndLeaf,
  togglePinnedTagList,
} from "./tagUtils";

function makeNote(id: string, tags: string[]): NoteMetadata {
  return {
    id,
    title: `Note ${id}`,
    fileName: `${id}.md`,
    category: "",
    createdAt: "2026-11-29T00:00:00Z",
    updatedAt: "2026-11-29T00:00:00Z",
    wordCount: 10,
    preview: "body",
    tags,
  };
}

describe("东方印签工具库（tagUtils）", () => {
  it("清洗并去重标签，保留首次大小写并支持层级路径", () => {
    expect(normalizeTagName("  ##交易//早盘/ ")).toBe("交易/早盘");
    expect(normalizeTagList(["#复盘", "灵感", "复盘", "交易/早盘", "  "])).toEqual([
      "复盘",
      "灵感",
      "交易/早盘",
    ]);
  });

  it("层级标签与根标签共享同一矿物雅色家族", () => {
    expect(getTagPigment("交易/早盘").id).toBe(getTagPigment("交易").id);
    expect(getTagPigment("交易/复盘").id).toBe(getTagPigment("交易").id);
  });

  it("按频次降序汇总标签并支持多标签交集与父级前缀筛选", () => {
    const notes = [
      makeNote("1", ["交易/早盘", "复盘"]),
      makeNote("2", ["复盘", "灵感"]),
      makeNote("3", ["交易", "灵感"]),
    ];
    const stats = collectTagStats(notes);
    expect(stats[0]?.count).toBe(2);
    expect(stats.map((s) => s.tag)).toContain("交易/早盘");

    // 选「交易」同时命中「交易」与「交易/早盘」
    expect(filterNotesByTags(notes, ["交易"]).map((n) => n.id)).toEqual(["1", "3"]);
    // 多标签交集：同时满足「交易」与「复盘」
    expect(filterNotesByTags(notes, ["交易", "复盘"]).map((n) => n.id)).toEqual(["1"]);
    // 空标签筛选返回全部
    expect(filterNotesByTags(notes, []).length).toBe(3);
  });

  it("单行轨按「已选 → 置顶顺序 → 其余频次」前置排序且过滤非当前作用域置顶", () => {
    const notes = [
      makeNote("1", ["高频", "常用B"]),
      makeNote("2", ["高频", "常用A"]),
      makeNote("3", ["高频", "选中"]),
    ];
    const stats = collectTagStats(notes);
    const ordered = orderTagsForRibbon(stats, ["选中"], ["私密未出现", "常用B", "常用A"]);
    expect(ordered.map((s) => s.tag)).toEqual(["选中", "常用B", "常用A", "高频"]);
    expect(resolveScopedPinnedStats(stats, ["私密未出现", "常用B"]).map((s) => s.tag)).toEqual([
      "常用B",
    ]);
  });

  it("支持层级归族、搜索过滤、置顶排序移动与改名/删除后的激活态同步", () => {
    const notes = [
      makeNote("1", ["交易", "交易/早盘", "日常"]),
      makeNote("2", ["交易/复盘", "灵感"]),
    ];
    const stats = collectTagStats(notes);
    expect(countChildTags(stats, "交易")).toBe(2);
    expect(countAffectedNotesForTag(notes, "交易", true)).toBe(2);
    expect(countAffectedNotesForTag(notes, "交易", false)).toBe(1);
    expect(filterTagStats(stats, "#早盘").map((s) => s.tag)).toEqual(["交易/早盘"]);

    const groups = groupTagStatsByHierarchy(stats, ["日常"]);
    expect(groups[0]?.root).toBe("日常");
    const tradeGroup = groups.find((g) => g.root === "交易");
    expect(tradeGroup?.rootStat?.tag).toBe("交易");
    expect(tradeGroup?.children.map((c) => c.tag).sort()).toEqual(["交易/复盘", "交易/早盘"]);

    let pinned = togglePinnedTagList([], "复盘");
    pinned = togglePinnedTagList(pinned, "灵感");
    expect(movePinnedTag(pinned, "灵感", -1)).toEqual(["灵感", "复盘"]);
    expect(togglePinnedTagList(pinned, "复盘")).toEqual(["灵感"]);

    expect(remapActiveTagsAfterRename(["交易", "交易/早盘", "日常"], "交易", "投资", true)).toEqual(
      ["投资", "投资/早盘", "日常"],
    );
    expect(remapActiveTagsAfterDelete(["投资", "投资/早盘", "日常"], "投资", true)).toEqual([
      "日常",
    ]);

    expect(splitTagGroupAndLeaf("工作/周报")).toEqual({ group: "工作", leaf: "周报" });
    expect(buildGroupedTagName("周报", "工作")).toBe("工作/周报");
    expect(buildGroupedTagName("旧组/周报", "工作")).toBe("工作/周报");
    expect(buildGroupedTagName("工作/周报", "")).toBe("周报");
    expect(collectExistingTagGroups(stats)).toEqual(["交易"]);
  });
});
