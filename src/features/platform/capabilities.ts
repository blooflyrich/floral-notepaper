import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

/**
 * 后端 `runtime_capabilities` 命令的返回结构（Rust serde camelCase）。
 *
 * 这是「当前平台有哪些能力」的唯一事实来源：桌面专属功能（多窗口、全局
 * 快捷键、托盘、应用内更新）在 Android 后端不编译，前端必须据此跳过，
 * 否则会出现 `Command xxx not found` 并打断启动流程。
 */
export interface RuntimeCapabilities {
  platform: "android" | "desktop";
  mobile: boolean;
  desktopFeatures: boolean;
  inAppUpdates: boolean;
}

const DESKTOP_CAPS: RuntimeCapabilities = {
  platform: "desktop",
  mobile: false,
  desktopFeatures: true,
  inAppUpdates: true,
};

const ANDROID_CAPS: RuntimeCapabilities = {
  platform: "android",
  mobile: true,
  desktopFeatures: false,
  inAppUpdates: false,
};

/** 旧后端（尚无该命令）或普通浏览器里的降级判断，绝不把 Android 误判为桌面。 */
function fallbackCapabilities(): RuntimeCapabilities {
  const mobile = typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
  return mobile ? ANDROID_CAPS : DESKTOP_CAPS;
}

function normalize(value: unknown): RuntimeCapabilities {
  if (
    value &&
    typeof value === "object" &&
    typeof (value as RuntimeCapabilities).mobile === "boolean" &&
    typeof (value as RuntimeCapabilities).desktopFeatures === "boolean" &&
    typeof (value as RuntimeCapabilities).inAppUpdates === "boolean"
  ) {
    return value as RuntimeCapabilities;
  }
  return fallbackCapabilities();
}

let cached: Promise<RuntimeCapabilities> | undefined;

/** 全进程只查询一次；失败时安全降级，绝不阻塞启动。 */
export function getRuntimeCapabilities(): Promise<RuntimeCapabilities> {
  // 外面再包一层 Promise，连 invoke 同步抛错（浏览器/测试环境无 Tauri 运行时）
  // 也能安全降级，不会变成未捕获异常。
  cached ??= Promise.resolve()
    .then(() => invoke<RuntimeCapabilities>("runtime_capabilities"))
    .then(normalize)
    .catch(() => fallbackCapabilities());
  return cached;
}

/** 组件内使用；初始值由 UA 立即判定，桌面端不会出现 UI 抖动。 */
export function useRuntimeCapabilities(): RuntimeCapabilities {
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities>(fallbackCapabilities);

  useEffect(() => {
    let active = true;
    void getRuntimeCapabilities().then((value) => {
      if (active) setCapabilities(value);
    });
    return () => {
      active = false;
    };
  }, []);

  return capabilities;
}
