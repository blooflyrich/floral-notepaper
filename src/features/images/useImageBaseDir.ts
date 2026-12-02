import { useState, useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getImagesBaseDir } from "./api";

const IMAGE_BASE_DIR_CACHE_KEY = "suji-image-base-dir-v1";

function loadCachedImageBaseDir(): string | null {
  try {
    const cached = localStorage.getItem(IMAGE_BASE_DIR_CACHE_KEY);
    return cached && cached.trim().length > 0 ? cached : null;
  } catch {
    return null;
  }
}

export function useImageBaseDir(): string | null {
  const [dir, setDir] = useState<string | null>(() => loadCachedImageBaseDir());
  useEffect(() => {
    let active = true;
    const refresh = () => {
      getImagesBaseDir()
        .then((next) => {
          if (!active) return;
          setDir(next);
          try {
            if (next) localStorage.setItem(IMAGE_BASE_DIR_CACHE_KEY, next);
          } catch {
            // 忽略受限存储环境
          }
        })
        .catch(() => {});
    };
    refresh();
    const unlistenPromise = listen("config-changed", refresh);
    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  return dir;
}
