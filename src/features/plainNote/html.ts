//! 普通笔记（富文本）正文的存储态 / 显示态转换与安全清洗。
//!
//! 存储态：`<img src="images/...">`、`<audio src="audio/...">` —— 相对路径，
//! 与 Markdown 笔记的图片引用共用同一条附件同步通道，跨端不需要任何重写。
//! 显示态：src 换成 Tauri 的 `asset://...`，并在 `data-floral-src` 里留底，
//! 这样从 contenteditable 读回 innerHTML 时能精确还原相对路径，
//! 不依赖不同平台上 asset URL 的具体格式。
//!
//! 刻意不使用 DOMParser / document：前端单测跑在纯 Node 环境，
//! 纯字符串实现既可被完整单测覆盖，也避免为清洗逻辑引入 jsdom 依赖。

import { resolveMarkdownImageSrc } from "../markdown/imageSrc";
import type { FileSrcConverter } from "../markdown/imageSrc";

const ALLOWED_TAGS = new Set([
  "p", "div", "br", "span", "b", "strong", "i", "em", "u", "s", "strike",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote",
  "img", "audio", "source", "a", "table", "thead", "tbody", "tr", "td", "th",
  "hr", "code", "pre", "sub", "sup", "mark", "font", "center",
]);

/** 这些标签连同子树一起丢弃，绝不保留文本，避免把脚本内容当正文。 */
const BLOCKED_TAGS = [
  "script", "style", "iframe", "object", "embed", "form", "button",
  "template", "svg", "math", "video",
];

const ALLOWED_ATTRS: Record<string, Set<string>> = {
  img: new Set(["src", "alt", "width", "height"]),
  audio: new Set(["src", "controls"]),
  source: new Set(["src", "type"]),
  a: new Set(["href", "title"]),
};

const VOID_TAGS = new Set(["img", "br", "hr", "source"]);
const STORED_SRC_ATTR = "data-floral-src";
const LOCAL_SRC_RE = /^\/?(?:images|audio|attachments)\//i;
const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function isSafeExternalSrc(value: string): boolean {
  return /^(https?:\/\/|data:image\/|asset:\/\/|\/attachments\/)/i.test(value);
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseAttrs(raw: string): Array<[string, string]> {
  const attrs: Array<[string, string]> = [];
  const re = new RegExp(ATTR_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    attrs.push([match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ""]);
  }
  return attrs;
}

function stripBlocked(html: string): string {
  let out = html;
  for (const tag of BLOCKED_TAGS) {
    // 成对块连同内部文本一起删除
    out = out.replace(
      new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"),
      "",
    );
    // 单标签 / 未闭合的残留
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>`, "gi"), "");
    out = out.replace(new RegExp(`<\\/${tag}\\s*>`, "gi"), "");
  }
  // input / link / meta 这类绝不允许出现
  for (const tag of ["input", "link", "meta", "base"]) {
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>`, "gi"), "");
  }
  return out;
}

/** 存储态 HTML → 可安全插入 contenteditable 的显示态 HTML。 */
export function toDisplayHtml(
  stored: string,
  imageBaseDir: string | undefined,
  convert: FileSrcConverter | undefined,
): string {
  return stripBlocked(stored).replace(TAG_RE, (full, tagName: string, attrsRaw: string) => {
    if (full.startsWith("</")) {
      const tag = tagName.toLowerCase();
      return ALLOWED_TAGS.has(tag) ? `</${tag}>` : "";
    }
    const tag = tagName.toLowerCase();
    // 未知标签只去掉外壳，文本由 replace 自动保留。
    if (!ALLOWED_TAGS.has(tag)) return "";

    const attrs = parseAttrs(attrsRaw);
    const out: string[] = [];
    for (const [name, value] of attrs) {
      if (!ALLOWED_ATTRS[tag]?.has(name)) continue;
      let v = value;
      if (name === "href" && !isSafeExternalSrc(v)) continue;
      if (name === "src") {
        if (LOCAL_SRC_RE.test(v)) {
          out.push(`${STORED_SRC_ATTR}="${escapeAttr(v)}"`);
          v = imageBaseDir && convert
            ? resolveMarkdownImageSrc(v, imageBaseDir, convert)
            : v;
        } else if (!isSafeExternalSrc(v)) {
          continue;
        }
      }
      out.push(`${name}="${escapeAttr(v)}"`);
    }
    if (tag === "audio" && !attrs.some(([name]) => name === "controls")) {
      out.push('controls=""');
    }
    const suffix = VOID_TAGS.has(tag) ? " /" : "";
    return `<${tag}${out.length > 0 ? ` ${out.join(" ")}` : ""}${suffix}>`;
  });
}

function isAssetProtocolUrl(value: string): boolean {
  return /^(?:asset:\/\/|https?:\/\/asset\.localhost\/)/i.test(value);
}

function recoverRelativeMediaFromAssetUrl(value: string): string | null {
  if (!isAssetProtocolUrl(value)) return null;
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }
  const normalized = decoded.replace(/\\/g, "/");
  const match = normalized.match(/(?:^|\/)((?:images|audio|attachments)\/[^?#]+)$/i);
  return match ? match[1] : null;
}

/**
 * contenteditable 的 innerHTML → 存储态 HTML：还原相对路径、按白名单去掉浏览器
 * 或骨架屏附加的临时属性（style / loading / decoding / class）与所有 on* 事件属性，
 * 避免把不可信 HTML 或半透明骨架态存进笔记正文并污染同步哈希。
 */
export function toStoredHtml(displayHtml: string): string {
  return stripBlocked(displayHtml).replace(TAG_RE, (full, tagName: string, attrsRaw: string) => {
    const tag = tagName.toLowerCase();
    if (full.startsWith("</")) {
      return ALLOWED_TAGS.has(tag) ? `</${tag}>` : "";
    }
    if (!ALLOWED_TAGS.has(tag)) return "";
    const attrs = parseAttrs(attrsRaw);
    const original = attrs.find(([name]) => name === STORED_SRC_ATTR)?.[1];
    const allowedForTag = ALLOWED_ATTRS[tag];
    const kept: string[] = [];
    for (const [name, value] of attrs) {
      if (!allowedForTag?.has(name)) {
        continue;
      }
      if (name === "href" && !isSafeExternalSrc(value)) {
        continue;
      }
      if (name === "src" && original) {
        kept.push(`src="${escapeAttr(original)}"`);
        continue;
      }
      if (name === "src") {
        // 兜底：没有 data-floral-src 时，从 asset:// 或 http(s)://asset.localhost/ 还原相对路径。
        const recovered = recoverRelativeMediaFromAssetUrl(value);
        if (recovered) {
          kept.push(`src="${escapeAttr(recovered)}"`);
          continue;
        }
        if (!LOCAL_SRC_RE.test(value) && !isSafeExternalSrc(value)) {
          continue;
        }
      }
      kept.push(value ? `${name}="${escapeAttr(value)}"` : name);
    }
    return `<${tag}${kept.length > 0 ? ` ${kept.join(" ")}` : ""}>`;
  });
}

/** 构造插入片段（图片 / 录音）。统一带 data-floral-src，保证读回时能还原。 */
export function mediaSnippet(kind: "image" | "audio", relativePath: string): string {
  const escaped = escapeAttr(relativePath);
  if (kind === "image") {
    return `<img ${STORED_SRC_ATTR}="${escaped}" src="${escaped}" alt="" />`;
  }
  return `<audio ${STORED_SRC_ATTR}="${escaped}" src="${escaped}" controls></audio>`;
}
