//! 普通笔记内联 `<audio>` 元素的水合修复（v3.0.0）：
//!
//! 彻底移除旧版 `currentTime = 1e7` 探测逻辑（在 Android WebView + `asset://` 下会触发
//! HTTP Range 越界请求并导致播放器永久卡死在 0:00）。改为把本地 `audio/...` 引用
//! 静默切换为内存 Blob URL，保证普通笔记与 Markdown 预览都可秒播、自由拖拽进度。

import { loadLocalAudioBlob, normalizeLocalAudioRef } from "./audioBlobCache";

const HYDRATED = new WeakSet<HTMLAudioElement>();

export function attachAudioDurationFix(audio: HTMLAudioElement): void {
  if (HYDRATED.has(audio)) return;
  HYDRATED.add(audio);

  const rawRef =
    audio.getAttribute("data-floral-src") ||
    audio.getAttribute("data-floral-audio") ||
    audio.getAttribute("src") ||
    "";
  const normalized = normalizeLocalAudioRef(rawRef);
  if (!normalized) return;

  // 保留原始相对引用供序列化写回 Markdown/HTML 时无损还原
  if (!audio.getAttribute("data-floral-src")) {
    audio.setAttribute("data-floral-src", normalized);
  }

  void loadLocalAudioBlob(normalized).then((entry) => {
    if (!entry || !audio.isConnected) return;
    if (audio.src !== entry.url) {
      audio.src = entry.url;
      audio.load();
    }
  });
}
