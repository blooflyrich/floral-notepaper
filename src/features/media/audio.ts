import { invoke } from "@tauri-apps/api/core";

/** 单个录音文件上限，与后端 20MB 单帧同步上限保持安全距离。 */
export const MAX_AUDIO_SIZE = 20 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/aac": "aac",
  "audio/3gpp": "3gp",
  "audio/amr": "amr",
};

export const AUDIO_EXTENSIONS = new Set([
  "webm", "m4a", "mp3", "wav", "ogg", "oga", "opus", "aac", "3gp", "amr", "mp4",
]);

/** 从文件推断小写扩展名；MIME 优先，其次文件名后缀，最后退回 webm。 */
export function audioExtensionFromFile(file: File): string {
  const byMime = EXT_BY_MIME[file.type.toLowerCase()];
  if (byMime) return byMime;
  const ext = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "";
  return ext && AUDIO_EXTENSIONS.has(ext) ? ext : "webm";
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 保存录音字节到 `audio/<note_id>/`，返回正文可引用的相对路径。 */
export async function saveAudio(
  noteId: string,
  data: Uint8Array,
  extension: string,
): Promise<string> {
  if (data.byteLength > MAX_AUDIO_SIZE) {
    throw new Error("录音文件过大（上限 20 MB），请分段录制或改用较短的音频");
  }
  return invoke<string>("audio_save_base64", {
    noteId,
    extension,
    dataB64: bytesToBase64(data),
  });
}

/** 从本地临时文件路径读取音频并保存到 `audio/<note_id>/`（供 Android 悬浮窗录音/音频文件入库）。 */
export async function saveAudioFromPath(noteId: string, filePath: string): Promise<string> {
  return invoke<string>("audio_save_from_path", {
    noteId,
    filePath,
  });
}

/** 选择 MediaRecorder 可用的容器格式，返回扩展名与 MIME。 */
export function pickRecordingFormat(): { mimeType: string; extension: string } | null {
  const candidates: Array<[string, string]> = [
    ["audio/webm;codecs=opus", "webm"],
    ["audio/webm", "webm"],
    ["audio/ogg;codecs=opus", "ogg"],
    ["audio/mp4", "m4a"],
  ];
  for (const [mimeType, extension] of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mimeType)) {
      return { mimeType, extension };
    }
  }
  // 不指定 mimeType 时浏览器用默认容器（Chromium 一般是 webm）。
  return typeof MediaRecorder !== "undefined"
    ? { mimeType: "", extension: "webm" }
    : null;
}
