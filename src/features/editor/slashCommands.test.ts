import { describe, expect, test } from "vitest";
import {
  MARKDOWN_SLASH_COMMANDS,
  detectSlashTrigger,
  filterSlashCommands,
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
});
