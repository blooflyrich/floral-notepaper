import { describe, expect, test } from "vitest";
import { parsePosterBlocks } from "./posterRenderer";

describe("parsePosterBlocks", () => {
  test("parses markdown headings, tasks, quotes, code, and images", () => {
    const md = [
      "# 复盘标题",
      "",
      "这是一段**重点**正文。",
      "- [x] 已完成事项",
      "- [ ] 待完成事项",
      "> [!TIP] 保持纪律",
      "![](images/note1/chart.png)",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const blocks = parsePosterBlocks(md, "markdown");
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "quote",
      "image",
      "code",
    ]);
    expect(blocks[0]).toEqual({ type: "heading", level: 1, text: "复盘标题" });
    expect(blocks[1]).toEqual({ type: "paragraph", text: "这是一段重点正文。" });
    expect(blocks[2]).toEqual({ type: "list", prefix: "☑", text: "已完成事项", checked: true });
    expect(blocks[4]).toEqual({ type: "quote", text: "保持纪律" });
    expect(blocks[5]).toEqual({ type: "image", src: "images/note1/chart.png", alt: "" });
  });

  test("parses plain HTML notes preserving text and images in order", () => {
    const html =
      '<div>第一段文字</div><div><img src="images/n1/a.png" data-floral-src="images/n1/a.png" /></div><div>第二段&nbsp;结尾</div>';
    const blocks = parsePosterBlocks(html, "plain");
    expect(blocks).toEqual([
      { type: "paragraph", text: "第一段文字" },
      { type: "image", src: "images/n1/a.png" },
      { type: "paragraph", text: "第二段 结尾" },
    ]);
  });
});
