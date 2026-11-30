import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { MarkdownPreview } from "./MarkdownPreview";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

describe("MarkdownPreview", () => {
  test("marks rendered Markdown content as selectable", () => {
    const markup = renderToStaticMarkup(<MarkdownPreview content="# 花笺\n\n正文" />);

    expect(markup).toContain("markdown-selectable");
    expect(markup).toContain("<h1");
    expect(markup).toContain("花笺");
    expect(markup).toContain("正文");
  });

  test("renders legacy HTML image tags as real images instead of literal code", () => {
    const content =
      '<img src="images/_shared/a.png" data-floral-image="images/_shared/a.png" style="width:240px">';
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={content} renderHtml imageBaseDir="/notes" />,
    );

    expect(markup).not.toContain("&lt;img");
    expect(markup).toContain("<img");
    expect(markup).toContain("asset:///notes/images/_shared/a.png");
  });

  test("renders local images surrounded by legacy HTML when they are isolated paragraphs", () => {
    // 旧笔记把图片夹在 <div> 里。迁移时必须把 ![]() 拆成独立段落，
    // 否则 CommonMark 把整行当 HTML 块，图片引用会退化成纯文本。
    const content = "<div>有效区间</div>\n\n![](images/_shared/a.png)\n\n<div>尾</div>";
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={content} renderHtml imageBaseDir="/notes" />,
    );

    expect(markup).toContain("<div>有效区间</div>");
    expect(markup).toContain("<img");
    expect(markup).toContain("asset:///notes/images/_shared/a.png");
    expect(markup).not.toContain("![](images/_shared/a.png)");
  });

  test("keeps inline data URIs on image src", () => {
    const data = "data:image/png;base64,AAAA";
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={`![](${data})`} renderHtml imageBaseDir="/notes" />,
    );

    expect(markup).toContain(data);
  });

  test("keeps code block controls outside the horizontally scrollable pre", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={"```text\nvery long code line\n```"} />,
    );

    const preCloseIndex = markup.indexOf("</pre>");
    const buttonIndex = markup.indexOf("<button");

    expect(markup).toContain("markdown-code-block");
    expect(markup).toContain("markdown-code-scroll");
    expect(preCloseIndex).toBeGreaterThan(-1);
    expect(buttonIndex).toBeGreaterThan(preCloseIndex);
  });

  test("preserves single line breaks inside paragraphs as <br/> while keeping alerts intact", () => {
    const content = "1.第一行\n2.第二行\n3.第三行\n\n> [!NOTE]\n> 提示行1\n> 提示行2";
    const markup = renderToStaticMarkup(<MarkdownPreview content={content} />);

    expect(markup).toMatch(/1\.第一行<br\/>\s*2\.第二行<br\/>\s*3\.第三行/);
    expect(markup).toContain("markdown-alert-note");
    expect(markup).toMatch(/提示行1<br\/>\s*提示行2/);
  });

  test("renders default images adaptively and preserves custom percentage width after sanitize", () => {
    const defaultMarkup = renderToStaticMarkup(
      <MarkdownPreview content="![](images/n1/a.png)" imageBaseDir="/notes" />,
    );
    expect(defaultMarkup).toContain("max-w-full");
    expect(defaultMarkup).toContain("max-h-[62vh]");
    expect(defaultMarkup).not.toContain("w-[50%]");

    const resizedMarkup = renderToStaticMarkup(
      <MarkdownPreview
        content='<img src="images/n1/a.png" data-floral-image="images/n1/a.png" width="72%" />'
        renderHtml
        imageBaseDir="/notes"
      />,
    );
    expect(resizedMarkup).toContain('width="72%"');
    expect(resizedMarkup).toContain("width:72%");
    expect(resizedMarkup).toContain("asset:///notes/images/n1/a.png");
  });

  test("renders task list checkboxes with aligned task list classes", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={"- [ ] 待办事项\n- [x] 已完成事项"} />,
    );
    expect(markup).toContain("floral-task-list");
    expect(markup).toContain("floral-task-item");
    expect(markup).toContain("floral-task-checkbox");
  });
});
