import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { AboutPanel } from "./AboutPanel";

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(() => Promise.resolve("2.0.0")),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("../generated/contributors.json", () => ({
  default: [
    {
      login: "TestUser",
      avatar_url: "https://avatars.githubusercontent.com/u/1?v=4",
      html_url: "https://github.com/TestUser",
    },
  ],
}));

describe("AboutPanel", () => {
  test("renders app identity, local-first positioning, and update section placeholder", () => {
    const markup = renderToStaticMarkup(<AboutPanel onClose={vi.fn()} />);

    expect(markup).toContain("关于");
    expect(markup).toContain("素记");
    expect(markup).toContain("纯本地、无账号、无云端");
    expect(markup).toContain("更新");
    expect(markup).toContain("正在读取更新设置");
    expect(markup).not.toContain("检查更新");
    expect(markup).not.toContain("自动检查更新");
  });

  test("renders repository links, upstream credits, and contributors", () => {
    const markup = renderToStaticMarkup(<AboutPanel onClose={vi.fn()} />);

    expect(markup).toContain("GitHub");
    expect(markup).toContain("blooflyrich/floral-notepaper");
    expect(markup).toContain("反馈问题");
    expect(markup).toContain("许可证");
    expect(markup).toContain("Achilng/floral-notepaper");
    expect(markup).toContain("TestUser");
  });
});
