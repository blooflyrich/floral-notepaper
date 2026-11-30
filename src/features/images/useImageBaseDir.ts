import { useState, useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getImagesBaseDir } from "./api";

export function useImageBaseDir(): string | null {
  const [dir, setDir] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      getImagesBaseDir()
        .then((next) => {
          if (active) setDir(next);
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
