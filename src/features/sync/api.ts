// 局域网同步设置 API：封装 M3 注册的 Tauri 同步命令（桌面与 Android 双端通用）。
import { invoke } from "@tauri-apps/api/core";

export interface SyncSettings {
  enabled: boolean;
  debounceMs: number;
  pairCode?: string | null;
}

export interface DiagEntry {
  at: string;
  phase: string;
  level: string;
  message: string;
}

export function getSyncSettings(): Promise<SyncSettings> {
  return invoke("sync_get_settings");
}

export function setSyncEnabled(enabled: boolean): Promise<void> {
  return invoke("sync_set_enabled", { enabled });
}

export function setSyncDebounce(ms: number): Promise<void> {
  return invoke("sync_set_debounce", { ms });
}

export function triggerSync(): Promise<void> {
  return invoke("sync_trigger");
}

export function generatePairCode(): Promise<string> {
  return invoke("sync_generate_pair_code");
}

export function pairDevice(code: string, peerId: string): Promise<void> {
  return invoke("sync_pair", { code, peerId });
}

export function isPaired(): Promise<boolean> {
  return invoke("sync_is_paired");
}

export function getDeviceId(): Promise<string> {
  return invoke("sync_device_id");
}

export function getRecentLogs(n: number): Promise<DiagEntry[]> {
  return invoke("sync_recent_logs", { n });
}
