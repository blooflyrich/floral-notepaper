/**
 * v1.3.3：普通笔记内联图片的解缓存。
 *
 * Android WebView 里 `<img>` 的 `load` 事件只代表**数据到达**，不代表位图已经
 * 解码、可以绘制。带 2000px+ 大图的笔记经常是 load 完了、遮罩也撤了，图片才在
 * 下一帧突然画出来 —— 用户看到的就是「点进带图笔记，加载完图片还闪一下」。
 *
 * 这里只保留「预热 / 命中缓存」能力：ensureImageDecoded() 用独立 Image 预先
 * `decode()`，按 src 缓存 Promise，供后台空闲预热使用。
 *
 * v1.3.4 的重要变化：**不再用它阻塞打开笔记**。v1.3.3 让整屏挡板等所有图片
 * 解码完成才撤，且每张图被解码两遍（独立 Image 一遍 + DOM img.decode() 一遍），
 * 用户因此「明显感知加载」。现在文字立即显示，图片自己在占位骨架里淡入。
 *
 * 纯前端优化：不碰正文存储、不改同步数据，失败（文件损坏/格式不支持）也绝不
 * 把界面卡住。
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
 * 等**真正要绘制的那个 DOM `<img>`** 就绪（富文本编辑器仍用）。
 *
 * v1.3.4：不再为每张图额外 `new Image()` 预热。v1.3.3 那会让 2495px 大图
 * 在打开笔记时被解码两遍 —— 独立 Image 一遍、DOM 图片自身 decode() 一遍 ——
 * 正是「打开 Markdown 笔记肉眼可见地慢」的主因。DOM 图片只要 load 完再
 * decode() 一次即可，整张图只解码一次。
 */
export async function waitForImageReady(img: HTMLImageElement): Promise<void> {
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
    // 解码失败（坏图/格式不支持）也放行，绝不能把界面卡住。
  }
}

/** 供单测断言：同一 src 只解码一次。 */
export function decodedCacheSize(): number {
  return cache.size;
}
