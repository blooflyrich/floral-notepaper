//! 全量手动备份导出（双端通用）。
//! - 桌面端：先弹出系统「保存文件」对话框选择 `.zip` 路径，再调用 Rust `backup_export`；
//! - Android 端：直接调用 `backup_export(null)` 写到应用缓存目录，随后拉起系统分享/保存面板。

import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import i18n from "../../locales";
import { shareNativeBackupFile } from "../platform/floatingBubble";

export interface BackupExportResult {
  path: string;
  fileCount: number;
  totalBytes: number;
  archiveBytes: number;
}

export function defaultBackupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const prefix = i18n.t("settings.storage.backupFilePrefix", { defaultValue: "素记备份" });
  return `${prefix}-${stamp}.zip`;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 导出全量 ZIP 备份（含全部笔记、图片、附件、录音与分类元数据）。
 * 返回 `null` 表示用户在桌面保存对话框主动取消。
 */
export async function exportFullBackup(isMobile: boolean): Promise<BackupExportResult | null> {
  let targetPath: string | null = null;
  if (!isMobile) {
    const selected = await save({
      defaultPath: defaultBackupFileName(),
      filters: [
        {
          name: i18n.t("settings.storage.backupZipFilter", { defaultValue: "ZIP 备份压缩包" }),
          extensions: ["zip"],
        },
      ],
    });
    if (!selected) return null;
    targetPath = selected;
  }

  const result = await invoke<BackupExportResult>("backup_export", {
    targetPath,
  });

  if (isMobile) {
    shareNativeBackupFile(result.path);
  }
  return result;
}
