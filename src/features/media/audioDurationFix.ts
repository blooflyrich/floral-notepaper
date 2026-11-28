//! 修复历史已保存的 Chromium MediaRecorder WebM 录音在 `<audio controls>` 中
//! `duration === Infinity`，导致点击播放后进度条先跳到末尾再弹回的问题。
//!
//! 原理：在音频加载元数据后若发现 `duration` 为 `Infinity` 且处于暂停态，
//! 静默把 `currentTime` 探测到极大值促使浏览器解析真实总时长，解析完成立即归零，
//! 用户真正点击播放时进度条从 `0:00` 平稳前进，不再先跳尾再弹回。

const ATTACHED = new WeakSet<HTMLAudioElement>();

export function attachAudioDurationFix(audio: HTMLAudioElement): void {
  if (ATTACHED.has(audio)) return;
  ATTACHED.add(audio);

  let probing = false;

  const finishProbe = () => {
    if (!probing) return;
    if (!Number.isFinite(audio.duration)) return;
    probing = false;
    audio.removeEventListener("durationchange", finishProbe);
    audio.removeEventListener("seeked", finishProbe);
    audio.removeEventListener("timeupdate", finishProbe);
    // 仅在仍处于未播放状态时归零，绝不打断用户已手动开始的播放。
    if (audio.paused) {
      try {
        audio.currentTime = 0;
      } catch {
        // 忽略个别 WebView 尚未可 seek 时的异常
      }
    }
  };

  const probeIfInfinite = () => {
    if (probing) return;
    if (!audio.paused) return;
    if (audio.readyState < 1) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) return;

    probing = true;
    audio.addEventListener("durationchange", finishProbe);
    audio.addEventListener("seeked", finishProbe);
    audio.addEventListener("timeupdate", finishProbe);
    try {
      audio.currentTime = 1e7;
    } catch {
      probing = false;
      audio.removeEventListener("durationchange", finishProbe);
      audio.removeEventListener("seeked", finishProbe);
      audio.removeEventListener("timeupdate", finishProbe);
    }
  };

  if (audio.readyState >= 1) {
    probeIfInfinite();
  }
  audio.addEventListener("loadedmetadata", probeIfInfinite);
  audio.addEventListener("durationchange", () => {
    if (probing) finishProbe();
    else probeIfInfinite();
  });
}
