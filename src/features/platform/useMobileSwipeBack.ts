import { useEffect, useRef } from "react";
import type { RefObject } from "react";

interface UseMobileSwipeBackOptions {
  /** 是否启用手势（通常为 isMobile && open）。 */
  enabled: boolean;
  /** 面板容器 ref：拖拽期间直接驱动 GPU transform + opacity，不触发每帧 React 重渲染。 */
  panelRef: RefObject<HTMLElement | null>;
  /** 达到滑出阈值并完成退场动画后调用的关闭回调。 */
  onClose: () => void;
}

/**
 * v2.3.0：移动端全屏子页面（回收站 / 设置 / 关于 / 分类浏览）统一的 1:1 跟手左滑返回手势。
 * - 左滑为主（兼容右滑），松手达到距离或速度阈值后 185ms GPU 丝滑滑出并关闭，绝无闪回；
 * - 自动避让滑块（<input type="range">）、文本输入框、多指手势、文字选区与横向可滚动区域，
 *   且优先保障上下纵向滚动流畅不误触。
 */
export function useMobileSwipeBack({ enabled, panelRef, onClose }: UseMobileSwipeBackOptions) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!enabled) return;
    const panel = panelRef.current;
    if (!panel) return;

    let active = false;
    let animating = false;
    let locked: "none" | "horizontal" | "vertical" = "none";
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let startTime = 0;
    let finishTimer: number | null = null;
    let closingOut = false;

    const clearStyles = () => {
      panel.removeAttribute("data-swiping");
      panel.closest(".floral-mobile")?.removeAttribute("data-panel-swiping");
      panel.style.transition = "";
      panel.style.transform = "";
      panel.style.opacity = "";
      panel.style.boxShadow = "";
      panel.style.pointerEvents = "";
    };

    const onTouchStart = (event: globalThis.TouchEvent) => {
      if (animating || event.touches.length !== 1) return;
      const selection = window.getSelection?.()?.toString();
      if (selection && selection.length > 0) return;

      let el = event.target as HTMLElement | null;
      while (el && el !== panel) {
        const tag = el.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
          return;
        }
        if (el.getAttribute("data-no-swipe-back") === "true") {
          return;
        }
        if (el.scrollWidth > el.clientWidth + 6) {
          return;
        }
        el = el.parentElement;
      }

      const touch = event.touches[0];
      active = true;
      locked = "none";
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      startTime = performance.now();
    };

    const onTouchMove = (event: globalThis.TouchEvent) => {
      if (!active || animating) return;
      if (event.touches.length !== 1) {
        if (locked === "horizontal") {
          clearStyles();
        }
        active = false;
        locked = "none";
        return;
      }

      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (locked === "none") {
        if (Math.hypot(dx, dy) < 10) return;
        if (Math.abs(dx) >= Math.abs(dy) * 1.25) {
          locked = "horizontal";
          (document.activeElement as HTMLElement | null)?.blur?.();
          window.dispatchEvent(new Event("suji-dismiss-floating-menus"));
        } else {
          locked = "vertical";
          return;
        }
      }

      if (locked !== "horizontal") return;
      event.preventDefault();
      lastX = touch.clientX;
      panel.setAttribute("data-swiping", "true");
      panel.closest(".floral-mobile")?.setAttribute("data-panel-swiping", "true");

      const width = panel.offsetWidth || window.innerWidth || 390;
      const progress = Math.min(1, Math.abs(dx) / width);
      panel.style.transition = "none";
      panel.style.transform = `translate3d(${dx}px, 0, 0)`;
      panel.style.opacity = String(1 - 0.14 * progress);
      // 仅向左右两侧投射轻柔侧边阴影（负扩展 -8px 消除上下边界溢出黑影）
      panel.style.boxShadow =
        "-12px 0 20px -8px rgba(0, 0, 0, 0.10), 12px 0 20px -8px rgba(0, 0, 0, 0.10)";
    };

    const finishSwipe = () => {
      if (!active) return;
      const wasHorizontal = locked === "horizontal";
      active = false;
      locked = "none";
      if (!wasHorizontal) return;

      const dx = lastX - startX;
      const elapsed = Math.max(1, performance.now() - startTime);
      const velocity = Math.abs(dx) / elapsed;
      const shouldClose = Math.abs(dx) >= 56 || (Math.abs(dx) >= 24 && velocity >= 0.3);

      animating = true;
      if (shouldClose) {
        const sign = dx < 0 ? -1 : 1;
        closingOut = true;
        panel.style.transition =
          "transform 185ms cubic-bezier(0.22, 1, 0.36, 1), opacity 175ms ease-out";
        panel.style.transform = `translate3d(${sign * 100}%, 0, 0)`;
        panel.style.opacity = "0";
        panel.style.pointerEvents = "none";
        finishTimer = window.setTimeout(() => {
          finishTimer = null;
          animating = false;
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          onCloseRef.current();
          // 等待 React 把关闭态类名（opacity-0）提交后再清内联样式，避免面板在退场尾帧突然闪回
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              closingOut = false;
              clearStyles();
            });
          });
        }, 190);
      } else {
        panel.style.transition =
          "transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out";
        panel.style.transform = "translate3d(0, 0, 0)";
        panel.style.opacity = "1";
        finishTimer = window.setTimeout(() => {
          finishTimer = null;
          animating = false;
          clearStyles();
        }, 205);
      }
    };

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", finishSwipe, { passive: true });
    panel.addEventListener("touchcancel", finishSwipe, { passive: true });

    return () => {
      if (finishTimer !== null) window.clearTimeout(finishTimer);
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", finishSwipe);
      panel.removeEventListener("touchcancel", finishSwipe);
      // 若正在由滑出退场触发关闭（closingOut === true），把 clearStyles 留给上述 2-rAF 收口，绝不提前打回原点造成闪现
      if (!closingOut) {
        clearStyles();
      }
    };
  }, [enabled, panelRef]);
}
