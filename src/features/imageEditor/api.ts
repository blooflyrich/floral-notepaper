/** 图片编辑器与后端的桥接：全部走 M2 已注册的附件命令，走同一条同步通道。 */
import { invoke } from "@tauri-apps/api/core";
import { convertFileSrc } from "@tauri-apps/api/core";

/** 保存编辑结果（独立文件，content-hash 命名去重）。返回相对引用如 /attachments/xxx.webp */
export function saveAttachment(data: Uint8Array, extension: string): Promise<string> {
  return invoke("attachments_save", { data: Array.from(data), extension });
}

/** 读取附件字节。reference 为正文中的相对引用。 */
export function getAttachment(reference: string): Promise<number[]> {
  return invoke("attachments_get", { reference });
}

/** 编辑前保存原图到 originals/，供"恢复原图"使用。 */
export function saveOriginal(name: string, data: Uint8Array): Promise<string> {
  return invoke("attachments_save_original", { name, data: Array.from(data) });
}

/** 恢复原图字节。 */
export function restoreOriginal(name: string): Promise<number[]> {
  return invoke("attachments_restore_original", { name });
}

/** 把指定笔记正文里的 base64 图片迁移为独立附件引用，返回迁移后的正文。 */
export function migrateImages(noteId: string): Promise<string> {
  return invoke<{ content: string }>("notes_migrate_images", { id: noteId }).then(
    (note) => note.content,
  );
}

/** 把附件引用解析为可在 <img>/Konva.Image 中加载的 src。 */
export function resolveAttachmentSrc(reference: string, imageBaseDir?: string): string {
  if (/^data:/.test(reference)) return reference; // 旧 base64 兼容
  if (/^https?:\/\//i.test(reference)) return reference;
  const name = reference.split("/").pop() ?? reference;
  if (imageBaseDir) {
    return convertFileSrc(`${imageBaseDir.replace(/[\\/]+$/, "")}/attachments/${name}`);
  }
  return reference;
}

/** Uint8Array → data URL（Konva 加载图片用）。 */
export function bytesToDataUrl(bytes: Uint8Array, mime = "image/png"): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:${mime};base64,${btoa(binary)}`;
}

/** 从 data URL / 文件路径提取扩展名。 */
export function extensionFromSource(src: string): string {
  if (/^data:image\/(\w+)/.test(src)) {
    const m = src.match(/^data:image\/(\w+)/);
    if (m) return m[1] === "jpeg" ? "jpg" : m[1];
  }
  const m = src.match(/\.(\w{3,4})(?:$|\?)/);
  return m ? m[1].toLowerCase() : "png";
}
