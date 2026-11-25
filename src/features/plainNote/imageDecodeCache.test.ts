import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Node 环境没有 Image，用一个最小替身记录解码次数并支持模拟失败。 */
class FakeImage {
  static instances: FakeImage[] = [];
  static failNextDecode = false;
  decoding = "";
  loading = "";
  src = "";
  complete = false;
  naturalWidth = 120;
  addEventListener() {}
  decode: () => Promise<void>;

  constructor() {
    this.decode = vi.fn(async () => {
      if (FakeImage.failNextDecode) throw new Error("decode failed");
    });
    FakeImage.instances.push(this);
  }
}

describe("imageDecodeCache", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("Image", FakeImage);
    FakeImage.instances = [];
    FakeImage.failNextDecode = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("同一个 src 只解码一次，重复打开命中缓存", async () => {
    const { ensureImageDecoded } = await import("./imageDecodeCache");
    await Promise.all([
      ensureImageDecoded("http://asset.localhost/a.png"),
      ensureImageDecoded("http://asset.localhost/a.png"),
      ensureImageDecoded("http://asset.localhost/a.png"),
    ]);
    expect(FakeImage.instances).toHaveLength(1);
    expect(FakeImage.instances[0].decoding).toBe("sync");
    expect(FakeImage.instances[0].loading).toBe("eager");
    expect(FakeImage.instances[0].src).toBe("http://asset.localhost/a.png");
  });

  it("不同图片各自解码，空 src 直接跳过", async () => {
    const { ensureImageDecoded, decodedCacheSize } = await import("./imageDecodeCache");
    await Promise.all([
      ensureImageDecoded("http://asset.localhost/a.png"),
      ensureImageDecoded("http://asset.localhost/b.png"),
      ensureImageDecoded(""),
    ]);
    expect(FakeImage.instances).toHaveLength(2);
    expect(decodedCacheSize()).toBe(2);
  });

  it("waitForImageReady 不再额外 new Image()（大图只解码一次）", async () => {
    const { waitForImageReady, decodedCacheSize } = await import("./imageDecodeCache");
    const img = new FakeImage();
    img.complete = true;
    await waitForImageReady(img as unknown as HTMLImageElement);
    // 只有手工创建的那个 DOM 替身；等待过程不得再创建独立 Image、也不写解码缓存。
    expect(FakeImage.instances).toHaveLength(1);
    expect(img.decode).toHaveBeenCalledTimes(1);
    expect(decodedCacheSize()).toBe(0);
  });

  it("decode 抛错也必须 resolve，不能把切换遮罩卡住", async () => {
    FakeImage.failNextDecode = true;
    const { ensureImageDecoded } = await import("./imageDecodeCache");
    await expect(
      ensureImageDecoded("http://asset.localhost/broken.png"),
    ).resolves.toBeUndefined();
    // 失败结果同样进缓存，避免同一张坏图反复重试拖慢每次打开。
    await ensureImageDecoded("http://asset.localhost/broken.png");
    expect(FakeImage.instances).toHaveLength(1);
  });
});
