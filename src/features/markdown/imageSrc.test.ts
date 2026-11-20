import { beforeEach, describe, expect, test, vi } from "vitest";
import { resolveMarkdownImageSrc } from "./imageSrc";

describe("resolveMarkdownImageSrc", () => {
  const convertFileSrc = vi.fn((path: string) => `asset://${path}`);

  beforeEach(() => {
    convertFileSrc.mockClear();
  });

  test("resolves note image paths under the images directory", () => {
    expect(resolveMarkdownImageSrc("images/photo.png", "/notes/note-1", convertFileSrc)).toBe(
      "asset:///notes/note-1/images/photo.png",
    );
    expect(convertFileSrc).toHaveBeenCalledWith("/notes/note-1/images/photo.png");
  });

  test("normalizes Windows-style separators before resolving note images", () => {
    expect(resolveMarkdownImageSrc("images\\photo.png", "C:/notes/note-1", convertFileSrc)).toBe(
      "asset://C:/notes/note-1/images/photo.png",
    );
    expect(convertFileSrc).toHaveBeenCalledWith("C:/notes/note-1/images/photo.png");
  });

  test("keeps non-note image paths unchanged", () => {
    expect(
      resolveMarkdownImageSrc("https://example.com/photo.png", "/notes/note-1", convertFileSrc),
    ).toBe("https://example.com/photo.png");
    expect(resolveMarkdownImageSrc("./photo.png", "/notes/note-1", convertFileSrc)).toBe(
      "./photo.png",
    );
    expect(convertFileSrc).not.toHaveBeenCalled();
  });

  test("keeps image paths unchanged when the base directory is unavailable", () => {
    expect(resolveMarkdownImageSrc("images/photo.png", undefined, convertFileSrc)).toBe(
      "images/photo.png",
    );
    expect(convertFileSrc).not.toHaveBeenCalled();
  });

  test("returns an empty string for missing sources", () => {
    expect(resolveMarkdownImageSrc(undefined, "/notes/note-1", convertFileSrc)).toBe("");
  });

  test("resolves M2 attachment references with or without a leading slash", () => {
    expect(resolveMarkdownImageSrc("/attachments/abc.png", "/notes", convertFileSrc)).toBe(
      "asset:///notes/attachments/abc.png",
    );
    expect(resolveMarkdownImageSrc("attachments/abc.webp", "/notes", convertFileSrc)).toBe(
      "asset:///notes/attachments/abc.webp",
    );
  });

  test("rejects directory traversal in attachment references", () => {
    const bad = "/attachments/../secret.png";
    expect(resolveMarkdownImageSrc(bad, "/notes", convertFileSrc)).toBe(bad);
    expect(convertFileSrc).not.toHaveBeenCalled();
  });

  test("keeps inline data URIs untouched for the preview renderer", () => {
    const data = "data:image/png;base64,AAAA";
    expect(resolveMarkdownImageSrc(data, "/notes", convertFileSrc)).toBe(data);
  });

  test("resolves legacy shared-image references from old HTML notes", () => {
    const src = "images/_shared/c647dba2d09c5088360efb6b0d4694fa63a8c7fd654192544815c12d11b3b6fa.png";
    expect(resolveMarkdownImageSrc(src, "E:/Y/Documents/花笺", convertFileSrc)).toBe(
      `asset://E:/Y/Documents/花笺/${src}`,
    );
    expect(convertFileSrc).toHaveBeenCalledWith(`E:/Y/Documents/花笺/${src}`);
  });
});
