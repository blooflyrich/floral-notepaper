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

/** 用 6 位配对码配对；省略 peerId 时后端自动从局域网发现取对端真实设备 ID。 */
export function pairDevice(code: string, peerId?: string): Promise<string> {
  return invoke<string>("sync_pair", { code, peerId });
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

/** 前端把关键错误上报到全局应用日志（落盘），便于用户导出排障。 */
export function logError(message: string, level = "error"): Promise<void> {
  return invoke("log_error", { message, level });
}

/** 生成完整诊断报告文本（含系统信息/数据目录/同步日志/应用日志）。 */
export function getDiagnosticsReport(): Promise<string> {
  return invoke("diagnostics_report");
}
