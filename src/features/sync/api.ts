// 局域网同步设置 API：封装 M3 注册的 Tauri 同步命令（桌面与 Android 双端通用）。
import { invoke } from "@tauri-apps/api/core";

export interface SyncSettings {
  enabled: boolean;
  debounceMs: number;
  /** 低频兜底轮询间隔（秒）：0 表示关闭（默认，纯事件驱动）；300 表示每 5 分钟兜底。 */
  fallbackPollSecs?: number;
  pairCode?: string | null;
}

export interface DiagEntry {
  at: string;
  phase: string;
  level: string;
  message: string;
}

export interface TrustedDeviceInfo {
  id: string;
  /** 对端握手时自动上报的设备型号/主机名 */
  name: string;
  /** 本机为其设置的自定义备注名（优先展示） */
  alias: string;
}

/** 与 Rust `sync::model::SyncResult` 对齐（serde tag = "status"）。 */
export type SyncResult =
  | { status: "disabled" }
  | { status: "skipped"; reason: string }
  | { status: "no_peer" }
  | { status: "not_trusted"; reason: string }
  | { status: "up_to_date" }
  // 后端 SyncResult 只rename了 status，字段保持 Rust snake_case；v1.2.8 新增的
  // 附件计数带 #[serde(default)]，旧端返回值里没有这两个字段，故标记可选。
  | {
      status: "completed";
      pushed: number;
      pulled: number;
      merged: number;
      conflicts: number;
      attachments_pulled?: number;
      attachments_pushed?: number;
    }
  | { status: "aborted"; reason: string }
  | { status: "failed"; phase: string; reason: string };

/** 把同步结果翻成用户能看懂的一句话（不再只弹「已触发一轮同步」）。 */
export function describeSyncResult(result: SyncResult): string {
  switch (result.status) {
    case "completed": {
      const base = `同步完成：推送 ${result.pushed}、拉取 ${result.pulled}、合并 ${result.merged}、冲突 ${result.conflicts}`;
      const mediaPulled = result.attachments_pulled ?? 0;
      const mediaPushed = result.attachments_pushed ?? 0;
      return mediaPulled > 0 || mediaPushed > 0
        ? `${base}、图片/录音补齐 ${mediaPulled} / 发出 ${mediaPushed}`
        : base;
    }
    case "up_to_date":
      return "两端已一致，无需传输";
    case "no_peer":
      return "暂未发现另一台设备（两台设备需在同一 WiFi 并打开应用）";
    case "disabled":
      return "同步总开关已关闭";
    case "skipped":
      return `上一轮同步尚未结束，本轮跳过（${result.reason}）`;
    case "not_trusted":
      return `连接未建立：${result.reason}`;
    case "aborted":
      return `本轮已安全放弃写入：${result.reason}`;
    case "failed":
      return `同步失败（${result.phase}）：${result.reason}`;
    default:
      return "同步结果未知";
  }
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

export function setSyncFallbackPoll(secs: number): Promise<number> {
  return invoke<number>("sync_set_fallback_poll", { secs });
}

export function notifySyncResume(reason = "foreground"): Promise<boolean> {
  return invoke<boolean>("sync_notify_resume", { reason });
}

export function triggerSync(): Promise<SyncResult> {
  return invoke<SyncResult>("sync_trigger");
}

/** 已配对信任的局域网设备 ID 列表。 */
export function getTrustedDevices(): Promise<string[]> {
  return invoke<string[]>("sync_trusted_devices");
}

/** 已配对信任的局域网设备详情（含设备名与自定义备注）。 */
export function getTrustedDeviceInfos(): Promise<TrustedDeviceInfo[]> {
  return invoke<TrustedDeviceInfo[]>("sync_trusted_device_infos").catch(async () => {
    const ids = await getTrustedDevices();
    return ids.map((id) => ({ id, name: "", alias: "" }));
  });
}

/** 为指定已配对设备设置本地备注名（传空串恢复显示对端自动上报名称）。 */
export function renamePeerDevice(peerId: string, alias: string): Promise<void> {
  return invoke("sync_rename_peer", { peerId, alias });
}

/** 移出指定已配对设备（移出后不再与其自动同步）。 */
export function untrustDevice(peerId: string): Promise<void> {
  return invoke("sync_untrust_device", { peerId });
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

export function getDeviceName(): Promise<string> {
  return invoke<string>("sync_device_name").catch(() => "");
}

export function setDeviceName(name: string): Promise<string> {
  return invoke<string>("sync_set_device_name", { name });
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
