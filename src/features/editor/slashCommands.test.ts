import { describe, expect, test } from "vitest";
import {
  MARKDOWN_SLASH_COMMANDS,
  applySlashUsage,
  detectSlashTrigger,
  filterSlashCommands,
  sortSlashCommandsByUsage,
} from "./slashCommands";

describe("slashCommands", () => {
  test("detects slash at start of line or after space", () => {
    expect(detectSlashTrigger("/", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(detectSlashTrigger("你好\n/img", 7)).toEqual({ start: 3, end: 7, query: "img" });
    expect(detectSlashTrigger("说明 /图", 5)).toEqual({ start: 3, end: 5, query: "图" });
  });

  test("ignores slashes inside URLs, image paths, and dates", () => {
    expect(detectSlashTrigger("https://example.com", 19)).toBeNull();
    expect(detectSlashTrigger("images/abc.png", 10)).toBeNull();
    expect(detectSlashTrigger("2026/11/29", 8)).toBeNull();
    expect(detectSlashTrigger("/todo 买菜", 8)).toBeNull();
  });

  test("filters markdown slash commands by Chinese or English keywords", () => {
    const imgHits = filterSlashCommands(MARKDOWN_SLASH_COMMANDS, "图片");
    expect(imgHits.some((item) => item.id === "image")).toBe(true);
    const todoHits = filterSlashCommands(MARKDOWN_SLASH_COMMANDS, "todo");
    expect(todoHits.map((item) => item.id)).toEqual(["todo"]);
  });

  test("dynamically boosts selected commands by frequency with recency tie-breaker", () => {
    let usage = applySlashUsage({}, "todo", 1000);
    // 选过一次待办后，待办立刻跃升第一位
    expect(sortSlashCommandsByUsage(MARKDOWN_SLASH_COMMANDS, usage)[0]?.id).toBe("todo");

    // 同为 1 次使用时，最近刚选的排最前
    usage = applySlashUsage(usage, "table", 2000);
    expect(
      sortSlashCommandsByUsage(MARKDOWN_SLASH_COMMANDS, usage)
        .slice(0, 2)
        .map((i) => i.id),
    ).toEqual(["table", "todo"]);

    // 再选一次待办（count=2），待办稳居第一
    usage = applySlashUsage(usage, "todo", 3000);
    expect(
      sortSlashCommandsByUsage(MARKDOWN_SLASH_COMMANDS, usage)
        .slice(0, 2)
        .map((i) => i.id),
    ).toEqual(["todo", "table"]);

    // 过滤查询同样遵循动态频次排序
    const filtered = filterSlashCommands(MARKDOWN_SLASH_COMMANDS, "t", usage);
    expect(filtered[0]?.id).toBe("todo");
    expect(filtered[1]?.id).toBe("table");
  });
});
