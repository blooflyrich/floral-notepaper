import { describe, expect, it } from "vitest";
import type { NoteMetadata } from "../notes/types";
import {
  collectTagStats,
  filterNotesByTags,
  getTagPigment,
  normalizeTagList,
  normalizeTagName,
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
});
