import { describe, expect, test } from "vitest";
import {
  clampImageWidthPercent,
  parseImageWidthPercent,
  updateMarkdownImageWidth,
} from "./imageResize";

describe("imageResize", () => {
  test("clamps and parses percentage widths cleanly", () => {
    expect(clampImageWidthPercent(5)).toBe(20);
    expect(clampImageWidthPercent(145)).toBe(100);
    expect(clampImageWidthPercent(63.6)).toBe(64);
    expect(parseImageWidthPercent("72%")).toBe(72);
    expect(parseImageWidthPercent("400")).toBeNull();
    expect(parseImageWidthPercent(undefined, { width: "55%" })).toBe(55);
  });

  test("converts markdown image to proportional width img tag and resets back cleanly", () => {
    const md = "前文\n\n![走势图](images/n1/a.png)\n\n后文";
    const resized = updateMarkdownImageWidth(md, "images/n1/a.png", 0, 75);
    expect(resized).toBe(
      '前文\n\n<img src="images/n1/a.png" data-floral-image="images/n1/a.png" alt="走势图" width="75%" />\n\n后文',
    );

    const resizedAgain = updateMarkdownImageWidth(resized, "images/n1/a.png", 0, 48);
    expect(resizedAgain).toBe(
      '前文\n\n<img src="images/n1/a.png" data-floral-image="images/n1/a.png" alt="走势图" width="48%" />\n\n后文',
    );

    const reset = updateMarkdownImageWidth(resizedAgain, "images/n1/a.png", 0, null);
    expect(reset).toBe(md);
  });

  test("targets only the specified duplicate occurrence and skips fenced code blocks", () => {
    const md = [
      "```md",
      "![](images/n1/a.png)",
      "```",
      "![](images/n1/a.png)",
      "![](images/n1/a.png)",
    ].join("\n");

    const updated = updateMarkdownImageWidth(md, "images/n1/a.png", 1, 60);
    expect(updated).toBe(
      [
        "```md",
        "![](images/n1/a.png)",
        "```",
        "![](images/n1/a.png)",
        '<img src="images/n1/a.png" data-floral-image="images/n1/a.png" width="60%" />',
      ].join("\n"),
    );
  });
});
