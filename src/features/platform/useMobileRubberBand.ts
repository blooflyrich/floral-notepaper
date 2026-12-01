import { useEffect } from "react";
import type { RefObject } from "react";

interface MobileRubberBandOptions {
  enabled: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  /** 最大阻尼拉出像素（默认 58px，苹果标准回弹手感） */
  maxPull?: number;
}

/**
 * v3.0.0 移动端瀑布流 / 笔记列表顶部与底部纯手感阻尼回弹：
 * - 纯 GPU `translate3d(0, pullY, 0)`，零 React 逐帧重渲染，零下拉刷新副作用；
 * - 苹果对数阻尼曲线 `d * 0.52 * max / (max + d * 0.52)`，松手 340ms 丝滑回弹并释放 will-change；
 * - 严格轴向判定：横向左滑卡片手势绝不干扰，连续滚动触顶/触底后才从 0 平滑起拉，杜绝跳帧。
 */
export function useMobileRubberBand({
  enabled,
  scrollRef,
  contentRef,
  maxPull = 58,
}: MobileRubberBandOptions): void {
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
        if (currentPull !== 0) {
          currentPull = 0;
          contentEl.style.transform = "translate3d(0, 0, 0)";
        }
        return;
      }

      if (e.cancelable) e.preventDefault();
      const abs = Math.abs(rawOver);
      const damped = (abs * 0.52 * maxPull) / (maxPull + abs * 0.52);
      currentPull = boundaryDir === 1 ? damped : -damped;
      contentEl.style.willChange = "transform";
      contentEl.style.transform = `translate3d(0, ${currentPull.toFixed(2)}px, 0)`;
    };

    const finishPull = () => {
      if (!tracking) return;
      tracking = false;
      axis = "none";
      boundaryDir = 0;
      boundaryAnchorY = null;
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
    };

    scrollEl.addEventListener("touchstart", onTouchStart, { passive: true });
    scrollEl.addEventListener("touchmove", onTouchMove, { passive: false });
    scrollEl.addEventListener("touchend", finishPull, { passive: true });
    scrollEl.addEventListener("touchcancel", finishPull, { passive: true });

    return () => {
      clearCleanupTimer();
      scrollEl.removeEventListener("touchstart", onTouchStart);
      scrollEl.removeEventListener("touchmove", onTouchMove);
      scrollEl.removeEventListener("touchend", finishPull);
      scrollEl.removeEventListener("touchcancel", finishPull);
      resetStylesImmediately();
    };
  }, [enabled, scrollRef, contentRef, maxPull]);
}
