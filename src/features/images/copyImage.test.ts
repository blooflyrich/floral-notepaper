import { afterEach, describe, expect, it, vi } from "vitest";
import { extractCopyableImageSource, isLocalAttachmentRef } from "./copyImage";

describe("copyImage helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("identifies local attachment and image references", () => {
    expect(isLocalAttachmentRef("images/note-1/abc.png")).toBe(true);
    expect(isLocalAttachmentRef("/attachments/deadbeef.webp")).toBe(true);
    expect(isLocalAttachmentRef("attachments/deadbeef.jpg")).toBe(true);
    expect(isLocalAttachmentRef("https://example.com/pic.png")).toBe(false);
    expect(isLocalAttachmentRef("data:image/png;base64,AAAA")).toBe(false);
  });

  it("prefers floral raw src attributes when extracting copyable image source", () => {
    const attrs: Record<string, string> = {
      "data-floral-raw-src": "/attachments/sample.png",
      src: "http://asset.localhost/C%3A/data/attachments/sample.png",
    };
    const fakeImg = {
      getAttribute: (name: string) => attrs[name] ?? null,
      currentSrc: "http://asset.localhost/C%3A/data/attachments/sample.png",
      src: "http://asset.localhost/C%3A/data/attachments/sample.png",
    } as unknown as HTMLImageElement;

    const source = extractCopyableImageSource(fakeImg);
    expect(source.rawSrc).toBe("/attachments/sample.png");
    expect(source.resolvedSrc).toBe("http://asset.localhost/C%3A/data/attachments/sample.png");
    expect(source.imgEl).toBe(fakeImg);
  });
});
