import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { triggerNativeHaptic } from "./floatingBubble";

interface MobileRubberBandOptions {
  enabled: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  /** 最大阻尼拉出像素（默认 58px，苹果标准回弹手感；开启深拉暗匣时建议 104px） */
  maxPull?: number;
  /** v3.1.1：二段阻尼暗门——手指原始下拉超过此距离后才浮现暗匣提示，轻拉完全静默无干扰 */
  deepPullHintRawPx?: number;
  /** v3.1.1：二段阻尼暗门——手指原始下拉必须达到此深度（如 320px ≈ 40% 屏高）才武装开启暗匣 */
  deepPullTriggerRawPx?: number;
  /** 顶部下拉进度回调（pullPx=阻尼位、rawPx=原始下拉距离、armed=是否已武装） */
  onTopPullProgress?: (pullPx: number, armed: boolean, rawPx: number) => void;
  /** 松手且越过深拉阈值时触发（如唤起指纹/PIN 暗匣锁） */
  onDeepPullTrigger?: () => void;
}

/**
 * v3.0.0 / v3.1.1 移动端瀑布流 / 笔记列表顶部与底部纯手感阻尼回弹 + 二段深拉暗门：
 * - 纯 GPU `translate3d(0, pullY, 0)`，零 React 逐帧重渲染；
 * - 轻拉（rawPx < deepPullHintRawPx）保持纯粹苹果弹性回弹，绝不误闪暗匣提示；
 * - 刻意深拉越过 deepPullTriggerRawPx（~320px）时轻震武装，松手即唤起暗匣。
 */
export function useMobileRubberBand({
  enabled,
  scrollRef,
  contentRef,
  maxPull = 58,
  deepPullHintRawPx = 115,
  deepPullTriggerRawPx,
  onTopPullProgress,
  onDeepPullTrigger,
}: MobileRubberBandOptions): void {
  const onProgressRef = useRef(onTopPullProgress);
  onProgressRef.current = onTopPullProgress;
  const onTriggerRef = useRef(onDeepPullTrigger);
  onTriggerRef.current = onDeepPullTrigger;

  useEffect(() => {
    if (!enabled) return;
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl) return;

    let tracking = false;
    let axis: "none" | "vertical" | "horizontal" = "none";
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let startedAtTop = false;
    let startedAtBottom = false;
    let boundaryAnchorY: number | null = null;
    let boundaryDir: 0 | 1 | -1 = 0; // 1 = top pull down, -1 = bottom pull up
    let currentPull = 0;
    let deepArmed = false;
    let cleanupTimer: number | null = null;

    // v3.0.2：非整数倍高 DPI 设备（如魅族 18s Pro 3.6625x）scrollTop 存在 0.7~1.5px 亚像素误差，
    // 将边界容差放宽至 2px，并记录 touchstart 边界态，在 Chromium 120 合成线程抢占前首帧接管。
    const BOUNDARY_EPS = 2;
    const isAtTop = () => scrollEl.scrollTop <= BOUNDARY_EPS;
    const isAtBottom = () => {
      const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      return scrollEl.scrollTop >= maxScroll - BOUNDARY_EPS;
    };

    const clearCleanupTimer = () => {
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
    };

    const resetStylesImmediately = () => {
      clearCleanupTimer();
      contentEl.style.transition = "";
      contentEl.style.transform = "";
      contentEl.style.willChange = "";
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      tracking = true;
      axis = "none";
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = touch.clientY;
      startedAtTop = isAtTop();
      startedAtBottom = isAtBottom();
      boundaryAnchorY = null;
      boundaryDir = 0;
      if (currentPull !== 0) {
        currentPull = 0;
        resetStylesImmediately();
      } else {
        clearCleanupTimer();
        contentEl.style.transition = "";
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const stepY = touch.clientY - lastY;
      lastY = touch.clientY;

      const atTop = isAtTop();
      const atBottom = isAtBottom();

      // 若起点已贴顶/贴底且首帧即向越界方向拉动，立即在 2px 内锁定纵向阻尼并 preventDefault，
      // 赶在 Android WebView 120 原生滚动合成器接管（发 touchcancel）之前稳稳截获手势。
      if (axis === "none") {
        const dist = Math.hypot(dx, dy);
        const fastBoundaryTrigger =
          ((startedAtTop && atTop && dy > 1.5) || (startedAtBottom && atBottom && dy < -1.5)) &&
          Math.abs(dy) >= Math.abs(dx) * 1.1;
        if (!fastBoundaryTrigger && dist < 5) return;
        axis = Math.abs(dy) >= Math.abs(dx) * 1.05 ? "vertical" : "horizontal";
      }
      if (axis !== "vertical") return;

      // 若尚未进入越界阻尼态，判断这一帧是否触顶下拉或触底上拉
      if (boundaryDir === 0) {
        if (atTop && (stepY > 0 || (startedAtTop && dy > 1.5))) {
          boundaryDir = 1;
          boundaryAnchorY = startedAtTop ? startY : touch.clientY;
        } else if (atBottom && (stepY < 0 || (startedAtBottom && dy < -1.5))) {
          boundaryDir = -1;
          boundaryAnchorY = startedAtBottom ? startY : touch.clientY;
        } else {
          return;
        }
      }

      if (boundaryAnchorY === null) return;
      const rawOver = touch.clientY - boundaryAnchorY;

      // 用户往回推回到正常滚动区：立即退出阻尼态交还原生滚动
      if ((boundaryDir === 1 && rawOver <= 0) || (boundaryDir === -1 && rawOver >= 0)) {
        boundaryDir = 0;
        boundaryAnchorY = null;
        if (deepArmed || currentPull > 0) {
          deepArmed = false;
          onProgressRef.current?.(0, false, 0);
        }
        if (currentPull !== 0) {
          currentPull = 0;
          contentEl.style.transform = "translate3d(0, 0, 0)";
        }
        return;
      }

      if (e.cancelable) e.preventDefault();
      const abs = Math.abs(rawOver);
      const damped = (abs * 0.48 * maxPull) / (maxPull + abs * 0.48);
      currentPull = boundaryDir === 1 ? damped : -damped;
      contentEl.style.willChange = "transform";
      contentEl.style.transform = `translate3d(0, ${currentPull.toFixed(2)}px, 0)`;

      if (boundaryDir === 1 && deepPullTriggerRawPx && deepPullTriggerRawPx > 0) {
        const nextArmed = abs >= deepPullTriggerRawPx;
        if (nextArmed && !deepArmed) {
          triggerNativeHaptic("light");
        }
        deepArmed = nextArmed;
        onProgressRef.current?.(damped, nextArmed, abs >= deepPullHintRawPx ? abs : 0);
      }
    };

    const finishPull = (cancelled = false) => {
      if (!tracking) return;
      tracking = false;
      axis = "none";
      const shouldTriggerVault = !cancelled && boundaryDir === 1 && deepArmed;
      boundaryDir = 0;
      boundaryAnchorY = null;
      deepArmed = false;
      onProgressRef.current?.(0, false, 0);
      if (Math.abs(currentPull) < 0.25) {
        currentPull = 0;
        resetStylesImmediately();
        return;
      }
      currentPull = 0;
      contentEl.style.transition = "transform 340ms cubic-bezier(0.22, 1, 0.36, 1)";
      contentEl.style.transform = "translate3d(0, 0, 0)";
      clearCleanupTimer();
      cleanupTimer = window.setTimeout(() => {
        contentEl.style.transition = "";
        contentEl.style.transform = "";
        contentEl.style.willChange = "";
        cleanupTimer = null;
      }, 360);
      if (shouldTriggerVault) {
        triggerNativeHaptic("confirm");
        onTriggerRef.current?.();
      }
    };

    const onTouchEnd = () => finishPull(false);
    const onTouchCancel = () => finishPull(true);

    scrollEl.addEventListener("touchstart", onTouchStart, { passive: true });
    scrollEl.addEventListener("touchmove", onTouchMove, { passive: false });
    scrollEl.addEventListener("touchend", onTouchEnd, { passive: true });
    scrollEl.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      clearCleanupTimer();
      onProgressRef.current?.(0, false, 0);
      scrollEl.removeEventListener("touchstart", onTouchStart);
      scrollEl.removeEventListener("touchmove", onTouchMove);
      scrollEl.removeEventListener("touchend", onTouchEnd);
      scrollEl.removeEventListener("touchcancel", onTouchCancel);
      resetStylesImmediately();
    };
  }, [enabled, scrollRef, contentRef, maxPull, deepPullHintRawPx, deepPullTriggerRawPx]);
}
