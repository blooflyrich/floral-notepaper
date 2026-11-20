export type FileSrcConverter = (path: string) => string;

const NOTE_IMAGE_PREFIX = "images/";
const ATTACHMENT_DIR = "attachments";
/** M2/M4 附件引用：保存时可能带前导斜杠，也可能不带。 */
const ATTACHMENT_PREFIXES = ["attachments/", "/attachments/"];

/**
 * 把 Markdown 里的图片引用解析成 WebView 能加载的 src。
 *
 * 三种来源：
 * - 旧布局 `images/<noteId>/<file>`（粘贴/拖入，NoteStore::save_image）
 * - 新布局 `/attachments/<sha256>.<ext>`（M2 附件存储、M4 图片编辑器）
 * - 内联 `data:image/...`、http(s) 等外部链接（原样返回）
 */
export function resolveMarkdownImageSrc(
  src: string | undefined,
  imageBaseDir: string | undefined,
  convertFileSrc: FileSrcConverter,
): string {
  if (!src) {
    return "";
  }

  const normalizedSrc = src.replace(/\\/g, "/");
  if (!imageBaseDir) {
    return src;
  }
  const base = imageBaseDir.replace(/[\\/]+$/, "");

  if (normalizedSrc.startsWith(NOTE_IMAGE_PREFIX)) {
    return convertFileSrc(`${base}/${normalizedSrc}`);
  }

  const prefix = ATTACHMENT_PREFIXES.find((candidate) => normalizedSrc.startsWith(candidate));
  if (prefix) {
    const name = normalizedSrc.slice(prefix.length);
    // 附件只能是单层文件名，杜绝 ../ 目录穿越。
    if (!name || name.includes("/") || name.includes("..")) {
      return src;
    }
    return convertFileSrc(`${base}/${ATTACHMENT_DIR}/${name}`);
  }

  return src;
}
