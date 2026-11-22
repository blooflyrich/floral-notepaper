import { describe, expect, it } from "vitest";
import {
  buildPreview,
  countNoteChars,
  displayPreview,
  filterNotes,
  getDisplayTitle,
  groupNotesByCategory,
  metadataFromNote,
} from "./noteUtils";
import type { Note, NoteMetadata } from "./types";

const notes: NoteMetadata[] = [
  {
    id: "1",
    title: "读书笔记",
    fileName: "1.md",
    category: "",
    createdAt: "2026-04-28T01:00:00Z",
    updatedAt: "2026-04-28T01:00:00Z",
    wordCount: 20,
    preview: "关于月亮与六便士",
  },
  {
    id: "2",
    title: "",
    fileName: "2.md",
    category: "日常",
    createdAt: "2026-04-28T02:00:00Z",
    updatedAt: "2026-04-28T02:00:00Z",
    wordCount: 12,
    preview: "周末采购清单",
  },
];

describe("note utilities", () => {
  it("uses title, preview, then untitled fallback for display title", () => {
    expect(getDisplayTitle(notes[0])).toBe("读书笔记");
    expect(getDisplayTitle(notes[1])).toBe("周末采购清单");
    expect(getDisplayTitle({ ...notes[1], preview: "" })).toBe("无标题笔记");
  });

  it("builds compact previews and counts non-whitespace characters", () => {
    const content = "# 标题\n\n正文 第一行\n第二行";

    expect(buildPreview(content)).toBe("# 标题 正文 第一行 第二行");
    expect(countNoteChars(content)).toBe(11);
  });

  it("keeps image placeholders instead of markdown code in previews", () => {
    const content =
      "![](images/90fdce1d-16d4-48f2-8ec4-8e536a3ac726/ae14119e.png)\n\n哈哈哈哈哈";

    expect(buildPreview(content)).toBe("[图片] 哈哈哈哈哈");
    expect(buildPreview("<p>正文</p><img src=\"images/a.png\">尾部")).toBe("正文尾部");
    expect(displayPreview("![](images/a.png) 哈哈哈哈哈")).toBe("[图片] 哈哈哈哈哈");
    expect(displayPreview("![](images/90fdce1d-16d4-48f2-8ec4")).toBe("[图片]");
    expect(displayPreview("<p>正文</p>")).toBe("正文");
    expect(getDisplayTitle({ title: "", preview: "![](images/a.png) 标题" })).toBe(
      "[图片] 标题",
    );
  });

  it("does not turn [图片] back into code when a note is opened", () => {
    const note: Note = {
      id: "90fdce1d-16d4-48f2-8ec4-8e536a3ac726",
      title: "同步笔记111",
      fileName: "90fdce1d.md",
      category: "",
      createdAt: "2026-11-20T13:23:27.742Z",
      updatedAt: "2026-11-21T14:11:36.835Z",
      wordCount: 94,
      content:
        "![](images/90fdce1d-16d4-48f2-8ec4-8e536a3ac726/ae14119e.png)\n\n哈哈哈哈哈",
    };

    const metadata = metadataFromNote(note);
    expect(metadata.preview).toBe("[图片] 哈哈哈哈哈");
    expect(displayPreview(metadata.preview)).toBe("[图片] 哈哈哈哈哈");
  });

  it("filters notes by title, preview, or file name without case sensitivity", () => {
    expect(filterNotes(notes, "读书").map((note) => note.id)).toEqual(["1"]);
    expect(filterNotes(notes, "采购").map((note) => note.id)).toEqual(["2"]);
    expect(filterNotes(notes, "2.MD").map((note) => note.id)).toEqual(["2"]);
    expect(filterNotes(notes, "   ").map((note) => note.id)).toEqual(["1", "2"]);
  });

  it("includes empty categories from allCategories list", () => {
    const groups = groupNotesByCategory(notes, ["日常", "工作"]);
    const categoryNames = groups.map((g) => g.category);
    expect(categoryNames).toContain("工作");
    const workGroup = groups.find((g) => g.category === "工作");
    expect(workGroup?.notes).toEqual([]);
  });
});
