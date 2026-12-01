//! Markdown 正文内图片的等比例缩放持久化工具：
//! - 缩放值以百分比（20%–100%）写入 `<img src="..." data-floral-image="..." width="72%" />`，
//!   既保持附件相对路径与跨端同步完全兼容，又可在任意屏宽下按比例自适应；
//! - 点击「自适应」复位时，自动还原为简洁的 `![alt](src)` Markdown 语法。

export const MIN_IMAGE_WIDTH_PERCENT = 20;
export const MAX_IMAGE_WIDTH_PERCENT = 100;

export function clampImageWidthPercent(pct: number): number {
  if (!Number.isFinite(pct)) return MAX_IMAGE_WIDTH_PERCENT;
  return Math.max(MIN_IMAGE_WIDTH_PERCENT, Math.min(MAX_IMAGE_WIDTH_PERCENT, Math.round(pct)));
}

/** 从 HTML `width` 属性或 inline style 中解析百分比宽度（仅接受 `%` 值）。 */
export function parseImageWidthPercent(
  widthAttr?: string | number | null,
  styleAttr?: unknown,
): number | null {
  if (typeof widthAttr === "string") {
    const m = widthAttr.trim().match(/^(\d+(?:\.\d+)?)%$/);
    if (m) return clampImageWidthPercent(Number(m[1]));
  }
  if (styleAttr && typeof styleAttr === "object" && "width" in styleAttr) {
    const w = (styleAttr as { width?: unknown }).width;
    if (typeof w === "string") {
      const m = w.trim().match(/^(\d+(?:\.\d+)?)%$/);
      if (m) return clampImageWidthPercent(Number(m[1]));
    }
  }
  return null;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescapeHtmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function normalizeImageSrcKey(src: string): string {
  const trimmed = src.trim();
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function extractAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(re);
  if (!match) return null;
  return unescapeHtmlAttr(match[1] ?? match[2] ?? match[3] ?? "");
}

function updateHtmlImgTagWidth(tag: string, widthPercent: number | null): string {
  const src =
    extractAttr(tag, "data-floral-image") ??
    extractAttr(tag, "data-floral-src") ??
    extractAttr(tag, "src") ??
    "";
  const alt = extractAttr(tag, "alt") ?? "";

  if (widthPercent === null && src) {
    return `![${alt}](${src})`;
  }

  // 去掉旧的 width / height 属性及内联 style 中的 width/height，避免残留样式覆盖新比例
  let cleaned = tag
    .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\bstyle\s*=\s*"([^"]*)"/gi, (_m, styleBody: string) => {
      const nextBody = styleBody
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s && !/^(?:width|height|max-height)\s*:/i.test(s))
        .join("; ");
      return nextBody ? `style="${nextBody}"` : "";
    })
    .replace(/\s{2,}/g, " ");

  if (widthPercent !== null) {
    const pct = clampImageWidthPercent(widthPercent);
    if (/\s*\/>$/.test(cleaned)) {
      cleaned = cleaned.replace(/\s*\/>$/, ` width="${pct}%" />`);
    } else {
      cleaned = cleaned.replace(/>$/, ` width="${pct}%">`);
    }
  }
  return cleaned;
}

/**
 * 更新 Markdown 文本中第 `occurrenceIndex`（从 0 起算，按同源 `targetSrc` 计数）张图片的宽度百分比。
 * - `widthPercent` 为 20–100 时写入 `<img ... width="XX%" />`；
 * - `widthPercent` 为 `null` 时重置为自适应 `![alt](src)`。
 * - 自动跳过围栏代码块（``` / ~~~）。
 */
export function updateMarkdownImageWidth(
  markdown: string,
  targetSrc: string,
  occurrenceIndex: number,
  widthPercent: number | null,
): string {
  const targetKey = normalizeImageSrcKey(targetSrc);
  if (!targetKey || occurrenceIndex < 0) return markdown;

  const lines = markdown.split("\n");
  let inFence: string | null = null;
  let seen = 0;
  let replaced = false;

  const tokenRe =
    /!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)|<img\b[^>]*>/gi;

  for (let i = 0; i < lines.length && !replaced; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = marker;
      } else if (inFence === marker) {
        inFence = null;
      }
      continue;
    }
    if (inFence) continue;

    tokenRe.lastIndex = 0;
    let out = "";
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenRe.exec(line)) !== null) {
      const rawToken = match[0];
      let matchedSrc = "";
      let isMarkdownImg = false;
      let mdAlt = "";

      if (rawToken.startsWith("![")) {
        isMarkdownImg = true;
        mdAlt = match[1] ?? "";
        matchedSrc = match[2] ?? match[3] ?? "";
      } else {
        matchedSrc =
          extractAttr(rawToken, "data-floral-image") ??
          extractAttr(rawToken, "data-floral-src") ??
          extractAttr(rawToken, "src") ??
          "";
      }

      if (normalizeImageSrcKey(matchedSrc) === targetKey) {
        if (seen === occurrenceIndex) {
          out += line.slice(lastIdx, match.index);
          if (isMarkdownImg) {
            if (widthPercent === null) {
              out += rawToken;
            } else {
              const pct = clampImageWidthPercent(widthPercent);
              const altAttr = mdAlt ? ` alt="${escapeHtmlAttr(mdAlt)}"` : "";
              const safeSrc = escapeHtmlAttr(matchedSrc);
              out += `<img src="${safeSrc}" data-floral-image="${safeSrc}"${altAttr} width="${pct}%" />`;
            }
          } else {
            out += updateHtmlImgTagWidth(rawToken, widthPercent);
          }
          lastIdx = match.index + rawToken.length;
          replaced = true;
          break;
        }
        seen += 1;
      }
    }

    if (replaced) {
      out += line.slice(lastIdx);
      lines[i] = out;
    }
  }

  return replaced ? lines.join("\n") : markdown;
}
