import { describe, expect, it } from "vitest";
import { mediaSnippet, toDisplayHtml, toStoredHtml } from "./html";

const convert = (path: string) => `asset://${path}`;
const base = "/notes";

describe("普通笔记富文本正文", () => {
  it("图片与录音相对路径转 asset URL，读回时精确还原", () => {
    const stored =
      '<p>文字</p><img src="images/_shared/a.png" alt="图"><audio src="audio/n1/r.webm"></audio>';
    const display = toDisplayHtml(stored, base, convert);
    expect(display).toContain('src="asset:///notes/images/_shared/a.png"');
    expect(display).toContain('src="asset:///notes/audio/n1/r.webm"');
    expect(display).toContain('data-floral-src="images/_shared/a.png"');
    expect(display).toContain("controls");

    const back = toStoredHtml(display);
    expect(back).toContain('src="images/_shared/a.png"');
    expect(back).toContain('src="audio/n1/r.webm"');
    expect(back).not.toContain("data-floral-src");
    expect(back).not.toContain("asset://");
  });

  it("缺 imageBaseDir 时保持相对路径，不拼出坏 URL", () => {
    const display = toDisplayHtml('<img src="images/a.png">', undefined, convert);
    expect(display).toContain('src="images/a.png"');
    expect(display).not.toContain("asset://");
  });

  it("丢弃脚本、事件属性与危险 src", () => {
    const evil =
      '<script>alert(3)</script><img src="javascript:alert(1)" onerror="alert(2)">' +
      '<div onclick="evil()">安全文字</div><iframe src="https://x"></iframe>';
    const display = toDisplayHtml(evil, base, convert);
    expect(display).not.toContain("<script");
    expect(display).not.toContain("alert(3)");
    expect(display).not.toContain("onerror");
    expect(display).not.toContain("onclick");
    expect(display).not.toContain("javascript:");
    expect(display).not.toContain("<iframe");
    expect(display).toContain("安全文字");
  });

  it("未知标签只保留子节点，不留外壳属性", () => {
    const display = toDisplayHtml('<custom-tag data-x="1">保留</custom-tag>', base, convert);
    expect(display).not.toContain("custom-tag");
    expect(display).not.toContain("data-x");
    expect(display).toContain("保留");
  });

  it("mediaSnippet 带原始相对路径，可经显示态转换后插入", () => {
    const snippet = mediaSnippet("image", "images/n1/p.png");
    expect(snippet).toContain('data-floral-src="images/n1/p.png"');
    const display = toDisplayHtml(snippet, base, convert);
    expect(display).toContain('src="asset:///notes/images/n1/p.png"');

    const audio = mediaSnippet("audio", "audio/n1/r.webm");
    expect(audio).toContain("<audio");
    expect(audio).toContain("controls");
    expect(audio).toContain('data-floral-src="audio/n1/r.webm"');
  });

  it("toStoredHtml 去掉浏览器附加的 contenteditable / on* 属性", () => {
    const stored = toStoredHtml(
      '<p contenteditable="true" onmouseover="x()">正文</p><img data-floral-src="images/a.png" src="asset:///notes/images/a.png">',
    );
    expect(stored).not.toContain("contenteditable");
    expect(stored).not.toContain("onmouseover");
    expect(stored).toContain('src="images/a.png"');
  });

  it("空正文不引入占位标签", () => {
    expect(toDisplayHtml("", base, convert)).toBe("");
    expect(toStoredHtml("<p><br></p>").trim()).toBe("<p><br></p>");
  });

  it("toStoredHtml 剥除骨架淡入临时 style / loading / decoding，且兼容 asset.localhost 还原", () => {
    const skeletonHtml =
      '<img data-floral-src="images/n1/a.png" src="http://asset.localhost/E%3A%5CY%5Cimages%5Cn1%5Ca.png" style="opacity: 0; min-height: 96px;" loading="eager" decoding="sync">' +
      '<img src="http://asset.localhost/E%3A%5C%E8%8A%B1%E7%AC%BA%5Cattachments%5Cabc.png" style="opacity: 1;">';
    const stored = toStoredHtml(skeletonHtml);
    expect(stored).toBe('<img src="images/n1/a.png"><img src="attachments/abc.png">');
    expect(stored).not.toContain("style=");
    expect(stored).not.toContain("loading=");
    expect(stored).not.toContain("decoding=");
  });
});
