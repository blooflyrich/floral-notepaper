/**
 * v1.3.3：普通笔记内联图片的解缓存。
 *
 * Android WebView 里 `<img>` 的 `load` 事件只代表**数据到达**，不代表位图已经
 * 解码、可以绘制。带 2000px+ 大图的笔记经常是 load 完了、遮罩也撤了，图片才在
 * 下一帧突然画出来 —— 用户看到的就是「点进带图笔记，加载完图片还闪一下」。
 *
 * 这里用独立的 Image 预先 `decode()`，并按 src 缓存 Promise：
 * - 首次打开：等真正解码完成再通知父组件撤遮罩，用户看到的是一次成型的完整画面；
 * - 再次打开：命中缓存 + Blink 的解码位图缓存，几乎瞬时，不再有可感知的加载。
 *
 * 纯前端优化：不碰正文存储、不改同步数据，失败（文件损坏/格式不支持）也绝不
 * 把遮罩卡住。
 */
const cache = new Map<string, Promise<void>>();
/** 只缓存最近打开过的图片，避免长时间使用后位图占满内存。 */
const MAX_ENTRIES = 32;

export function ensureImageDecoded(src: string): Promise<void> {
  if (!src) return Promise.resolve();
  const hit = cache.get(src);
  if (hit) return hit;

  const task = (async () => {
    const img = new Image();
    img.decoding = "sync";
    img.loading = "eager";
    img.src = src;
    try {
      if (typeof img.decode === "function") {
        await img.decode();
      } else {
        // 老 WebView 没有 decode()：退回 load/error，但至少不永久挂起。
        await new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        });
      }
    } catch {
      // 解码失败也放行：遮罩由父组件的超时兜底收口，不能卡住编辑器。
    }
  })();

  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(src, task);
  return task;
}

/**
 * 等**真正要绘制的那个 DOM `<img>`** 就绪：
 * 先用独立 Image 预热/命中位图缓存，再等元素自身 load，最后 decode()。
 * 只等独立 Image 是不够的 —— 实测它 82ms 就 resolve，而 DOM 里的图片
 * 因为延迟预览重建、eager 加载等原因还要更久，过早撤罩就会「闪一下」。
 */
export async function waitForImageReady(img: HTMLImageElement): Promise<void> {
  await ensureImageDecoded(img.currentSrc || img.src);
  if (!img.complete || img.naturalWidth === 0) {
    await new Promise<void>((resolve) => {
      if (img.complete && img.naturalWidth > 0) {
        resolve();
        return;
      }
      img.addEventListener("load", () => resolve(), { once: true });
      img.addEventListener("error", () => resolve(), { once: true });
    });
  }
  try {
    if (typeof img.decode === "function") await img.decode();
  } catch {
    // 解码失败（坏图/格式不支持）也放行，遮罩由父组件超时兜底。
  }
}

/** 供单测断言：同一 src 只解码一次。 */
export function decodedCacheSize(): number {
  return cache.size;
}
