import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import {
  bytesToDataUrl,
  extensionFromSource,
  getAttachment,
} from "../imageEditor/api";
import { getPaperThemeMeta, type PaperThemeMeta } from "../settings/theme";
import type { PaperThemeId } from "../settings/types";
import { shareNativePosterImage } from "../platform/floatingBubble";

export interface PosterNoteInput {
  title: string;
  content: string;
  kind: "markdown" | "plain";
  category?: string;
  updatedAt?: string;
  wordCount: number;
}

type PosterBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; prefix: string; text: string; checked?: boolean }
  | { type: "code"; text: string }
  | { type: "divider" }
  | { type: "image"; src: string; alt?: string };

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/_(.+?)_/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

/** 将 Markdown 或普通笔记 HTML 解析为适合长图排版的块序列。 */
export function parsePosterBlocks(content: string, kind: "markdown" | "plain"): PosterBlock[] {
  const blocks: PosterBlock[] = [];

  if (kind === "plain") {
    // 把 HTML 拆分为图片与文本段落，保持图文交错顺序
    const normalized = content
      .replace(/<audio\b[^>]*>[\s\S]*?<\/audio>|<audio\b[^>]*>/gi, "\n[语音录音]\n")
      .replace(/<hr\b[^>]*\/?>/gi, "\n__FLORAL_HR__\n")
      .replace(/<\/(?:div|p|li|h[1-6]|blockquote)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n");

    const tokenRegex = /<img\b[^>]*>/gi;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    const pushTextChunk = (raw: string) => {
      const cleaned = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ""));
      for (const line of cleaned.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed === "__FLORAL_HR__") {
          blocks.push({ type: "divider" });
        } else {
          blocks.push({ type: "paragraph", text: trimmed });
        }
      }
    };

    while ((match = tokenRegex.exec(normalized)) !== null) {
      if (match.index > lastIdx) {
        pushTextChunk(normalized.slice(lastIdx, match.index));
      }
      const tag = match[0];
      const srcMatch =
        tag.match(/data-floral-src=["']([^"']+)["']/i) ??
        tag.match(/data-floral-image=["']([^"']+)["']/i) ??
        tag.match(/\bsrc=["']([^"']+)["']/i);
      if (srcMatch?.[1]) {
        blocks.push({ type: "image", src: srcMatch[1].trim() });
      }
      lastIdx = match.index + tag.length;
    }
    if (lastIdx < normalized.length) {
      pushTextChunk(normalized.slice(lastIdx));
    }
    return blocks;
  }

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  let codeLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      if (inCode) {
        blocks.push({ type: "code", text: codeLines.join("\n") });
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }
    if (!trimmed) continue;

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "divider" });
      continue;
    }

    const mdImg = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (mdImg) {
      blocks.push({ type: "image", src: mdImg[2], alt: mdImg[1] });
      continue;
    }

    const htmlImg = trimmed.match(/<img\b[^>]*\b(?:data-floral-src|data-floral-image|src)=["']([^"']+)["'][^>]*>/i);
    if (htmlImg) {
      blocks.push({ type: "image", src: htmlImg[1] });
      continue;
    }

    if (/^<audio\b/i.test(trimmed)) {
      blocks.push({ type: "paragraph", text: "[语音录音]" });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: stripInlineMarkdown(headingMatch[2]),
      });
      continue;
    }

    const taskMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === "x";
      blocks.push({
        type: "list",
        prefix: checked ? "☑" : "☐",
        text: stripInlineMarkdown(taskMatch[2]),
        checked,
      });
      continue;
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      blocks.push({ type: "list", prefix: "•", text: stripInlineMarkdown(ulMatch[1]) });
      continue;
    }

    const olMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
    if (olMatch) {
      blocks.push({ type: "list", prefix: olMatch[1], text: stripInlineMarkdown(olMatch[2]) });
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s*(.*)$/);
    if (quoteMatch) {
      const qText = quoteMatch[1].replace(/^\[![A-Z]+\]\s*/i, "").trim();
      if (qText) blocks.push({ type: "quote", text: stripInlineMarkdown(qText) });
      continue;
    }

    // 处理行内混排图片：提取图片并保留文字
    const inlineImgRegex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m: RegExpExecArray | null;
    const foundImgs: string[] = [];
    while ((m = inlineImgRegex.exec(trimmed)) !== null) {
      foundImgs.push(m[2]);
    }
    const cleanText = stripInlineMarkdown(trimmed);
    if (cleanText) {
      blocks.push({ type: "paragraph", text: cleanText });
    }
    for (const src of foundImgs) {
      blocks.push({ type: "image", src });
    }
  }

  if (inCode && codeLines.length > 0) {
    blocks.push({ type: "code", text: codeLines.join("\n") });
  }
  return blocks;
}

async function loadImageUntainted(src: string): Promise<HTMLImageElement | null> {
  try {
    let dataUrl = src;
    if (!/^data:image\//i.test(src) && !/^https?:\/\//i.test(src)) {
      const bytes = await getAttachment(src);
      const ext = extensionFromSource(src);
      dataUrl = bytesToDataUrl(
        new Uint8Array(bytes),
        `image/${ext === "jpg" ? "jpeg" : ext}`,
      );
    }
    return await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  } catch {
    return null;
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const rawParagraph of text.split("\n")) {
    if (!rawParagraph) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const ch of Array.from(rawParagraph)) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCornerMarks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
) {
  const offset = 14;
  const len = 12;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const drawCorner = (cx: number, cy: number, dx: number, dy: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * len);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * len, cy);
    ctx.stroke();
  };
  drawCorner(x + offset, y + offset, 1, 1);
  drawCorner(x + w - offset, y + offset, -1, 1);
  drawCorner(x + offset, y + h - offset, 1, -1);
  drawCorner(x + w - offset, y + h - offset, -1, -1);
  ctx.restore();
}

function formatPosterDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export async function renderNotePoster(
  note: PosterNoteInput,
  paperThemeId: PaperThemeId,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const theme: PaperThemeMeta = getPaperThemeMeta(paperThemeId);
  const logicalWidth = 750;
  const outerPad = 28;
  const cardX = outerPad;
  const cardW = logicalWidth - outerPad * 2;
  const innerPadX = 48;
  const contentW = cardW - innerPadX * 2;
  const scale = 2;

  const serifFont = '"Source Han Serif SC", "Songti SC", "Noto Serif CJK SC", Georgia, serif';
  const bodyFont = '"HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  const monoFont = '"JetBrains Mono", "SF Mono", Consolas, monospace';

  const blocks = parsePosterBlocks(note.content, note.kind);

  // 预加载文中所有图片（转为 untainted dataUrl，避免 canvas 污染）
  const loadedImages = new Map<string, HTMLImageElement>();
  const uniqueSrcs = Array.from(
    new Set(blocks.filter((b): b is Extract<PosterBlock, { type: "image" }> => b.type === "image").map((b) => b.src)),
  );
  await Promise.all(
    uniqueSrcs.map(async (src) => {
      const img = await loadImageUntainted(src);
      if (img) loadedImages.set(src, img);
    }),
  );

  // 第一遍：测量精确总高度
  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = logicalWidth;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) throw new Error("无法创建长图渲染画布");

  const displayTitle = note.title.trim() || "无标题笔记";
  mctx.font = `700 30px ${serifFont}`;
  const titleLines = wrapTextLines(mctx, displayTitle, contentW);

  type LayoutItem =
    | { kind: "heading"; level: number; lines: string[]; lineHeight: number; fontSize: number; y: number; h: number }
    | { kind: "paragraph"; lines: string[]; y: number; h: number }
    | { kind: "quote"; lines: string[]; y: number; h: number }
    | { kind: "list"; prefix: string; lines: string[]; checked?: boolean; y: number; h: number }
    | { kind: "code"; lines: string[]; y: number; h: number }
    | { kind: "divider"; y: number; h: number }
    | { kind: "image"; img: HTMLImageElement; drawW: number; drawH: number; y: number; h: number };

  const headerTop = outerPad + 54;
  let y = headerTop + 18 + titleLines.length * 44 + 26 + 28;
  const layoutItems: LayoutItem[] = [];

  for (const block of blocks) {
    if (block.type === "heading") {
      const fontSize = block.level === 1 ? 23 : block.level === 2 ? 20 : 18;
      const lineHeight = Math.round(fontSize * 1.55);
      mctx.font = `700 ${fontSize}px ${serifFont}`;
      const lines = wrapTextLines(mctx, block.text, contentW);
      y += 10;
      const h = lines.length * lineHeight;
      layoutItems.push({ kind: "heading", level: block.level, lines, lineHeight, fontSize, y, h });
      y += h + 14;
    } else if (block.type === "paragraph") {
      mctx.font = `400 17px ${bodyFont}`;
      const lines = wrapTextLines(mctx, block.text, contentW);
      const h = lines.length * 31;
      layoutItems.push({ kind: "paragraph", lines, y, h });
      y += h + 16;
    } else if (block.type === "quote") {
      mctx.font = `400 16px ${bodyFont}`;
      const lines = wrapTextLines(mctx, block.text, contentW - 32);
      const h = lines.length * 29 + 20;
      layoutItems.push({ kind: "quote", lines, y, h });
      y += h + 16;
    } else if (block.type === "list") {
      mctx.font = `400 17px ${bodyFont}`;
      const lines = wrapTextLines(mctx, block.text, contentW - 28);
      const h = lines.length * 30;
      layoutItems.push({ kind: "list", prefix: block.prefix, lines, checked: block.checked, y, h });
      y += h + 10;
    } else if (block.type === "code") {
      mctx.font = `400 13.5px ${monoFont}`;
      const lines = wrapTextLines(mctx, block.text, contentW - 28);
      const h = lines.length * 23 + 24;
      layoutItems.push({ kind: "code", lines, y, h });
      y += h + 16;
    } else if (block.type === "divider") {
      layoutItems.push({ kind: "divider", y, h: 24 });
      y += 24;
    } else if (block.type === "image") {
      const img = loadedImages.get(block.src);
      if (!img || !img.naturalWidth || !img.naturalHeight) continue;
      const drawW = Math.min(contentW, img.naturalWidth);
      const drawH = Math.min(820, Math.round((drawW / img.naturalWidth) * img.naturalHeight));
      const finalW = Math.round((drawH / img.naturalHeight) * img.naturalWidth);
      layoutItems.push({ kind: "image", img, drawW: finalW, drawH, y, h: drawH });
      y += drawH + 20;
    }
  }

  if (layoutItems.length === 0) {
    layoutItems.push({ kind: "paragraph", lines: ["（空白笔记）"], y, h: 31 });
    y += 47;
  }

  const footerTop = y + 22;
  const footerHeight = 76;
  const cardBottom = footerTop + footerHeight;
  const totalHeight = Math.min(12000, Math.max(460, cardBottom + outerPad));

  // 第二遍：高分渲染到目标画布
  const canvas = document.createElement("canvas");
  canvas.width = logicalWidth * scale;
  canvas.height = totalHeight * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建高清长图上下文");
  ctx.scale(scale, scale);

  // 1. 宣纸桌台底色
  ctx.fillStyle = theme.paperDeep;
  ctx.fillRect(0, 0, logicalWidth, totalHeight);

  // 2. 纸卡主体 + 柔和投影 + 细边框 + 四角裁切标
  ctx.save();
  ctx.shadowColor = theme.mode === "dark" ? "rgba(0,0,0,0.45)" : "rgba(26,26,24,0.10)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, outerPad, cardW, totalHeight - outerPad * 2, 18);
  ctx.fillStyle = theme.paper;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, outerPad, cardW, totalHeight - outerPad * 2, 18);
  ctx.strokeStyle = theme.paperDeep;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  drawCornerMarks(ctx, cardX, outerPad, cardW, totalHeight - outerPad * 2, `${theme.accent}66`);

  const contentX = cardX + innerPadX;

  // 3. 顶部竹青细装饰条 + 思源宋体标题 + 元信息
  ctx.fillStyle = theme.accent;
  drawRoundedRect(ctx, contentX, headerTop, 36, 3, 2);
  ctx.fill();

  ctx.fillStyle = theme.ink;
  ctx.font = `700 30px ${serifFont}`;
  ctx.textBaseline = "top";
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, contentX, headerTop + 18 + idx * 44);
  });

  const metaY = headerTop + 18 + titleLines.length * 44 + 6;
  const metaParts: string[] = [];
  const dateText = formatPosterDate(note.updatedAt);
  if (dateText) metaParts.push(dateText);
  if (note.category) metaParts.push(note.category);
  metaParts.push(`${note.wordCount} 字`);

  ctx.fillStyle = theme.mode === "dark" ? "#918c83" : "#8a8a80";
  ctx.font = `400 12.5px ${monoFont}`;
  ctx.fillText(metaParts.join("  ·  "), contentX, metaY);

  // 标题底部分隔线
  ctx.strokeStyle = theme.paperDeep;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(contentX, metaY + 30);
  ctx.lineTo(contentX + contentW, metaY + 30);
  ctx.stroke();

  // 4. 正文与图片排版
  for (const item of layoutItems) {
    if (item.kind === "heading") {
      ctx.fillStyle = theme.ink;
      ctx.font = `700 ${item.fontSize}px ${serifFont}`;
      item.lines.forEach((line, idx) => {
        ctx.fillText(line, contentX, item.y + idx * item.lineHeight);
      });
    } else if (item.kind === "paragraph") {
      ctx.fillStyle = theme.inkSoft;
      ctx.font = `400 17px ${bodyFont}`;
      item.lines.forEach((line, idx) => {
        ctx.fillText(line, contentX, item.y + idx * 31);
      });
    } else if (item.kind === "quote") {
      drawRoundedRect(ctx, contentX, item.y, contentW, item.h, 10);
      ctx.fillStyle = theme.paperWarm;
      ctx.fill();
      ctx.fillStyle = theme.accent;
      drawRoundedRect(ctx, contentX, item.y, 4, item.h, 2);
      ctx.fill();
      ctx.fillStyle = theme.inkSoft;
      ctx.font = `400 16px ${bodyFont}`;
      item.lines.forEach((line, idx) => {
        ctx.fillText(line, contentX + 18, item.y + 10 + idx * 29);
      });
    } else if (item.kind === "list") {
      ctx.fillStyle = item.checked ? theme.accent : theme.inkSoft;
      ctx.font = `600 16px ${bodyFont}`;
      ctx.fillText(item.prefix, contentX, item.y + 1);
      ctx.save();
      if (item.checked) ctx.globalAlpha = 0.58;
      ctx.fillStyle = theme.inkSoft;
      ctx.font = `400 17px ${bodyFont}`;
      item.lines.forEach((line, idx) => {
        ctx.fillText(line, contentX + 26, item.y + idx * 30);
      });
      ctx.restore();
    } else if (item.kind === "code") {
      drawRoundedRect(ctx, contentX, item.y, contentW, item.h, 10);
      ctx.fillStyle = theme.paperWarm;
      ctx.fill();
      ctx.strokeStyle = theme.paperDeep;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = theme.inkSoft;
      ctx.font = `400 13.5px ${monoFont}`;
      item.lines.forEach((line, idx) => {
        ctx.fillText(line, contentX + 14, item.y + 12 + idx * 23);
      });
    } else if (item.kind === "divider") {
      ctx.strokeStyle = theme.paperDeep;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(contentX + 40, item.y + 12);
      ctx.lineTo(contentX + contentW - 40, item.y + 12);
      ctx.stroke();
    } else if (item.kind === "image") {
      const imgX = contentX + Math.round((contentW - item.drawW) / 2);
      ctx.save();
      drawRoundedRect(ctx, imgX, item.y, item.drawW, item.drawH, 10);
      ctx.clip();
      ctx.drawImage(item.img, imgX, item.y, item.drawW, item.drawH);
      ctx.restore();
      drawRoundedRect(ctx, imgX, item.y, item.drawW, item.drawH, 10);
      ctx.strokeStyle = theme.paperDeep;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // 5. 底部花笺印章落款
  ctx.strokeStyle = theme.paperDeep;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(contentX, footerTop);
  ctx.lineTo(contentX + contentW, footerTop);
  ctx.stroke();

  ctx.fillStyle = theme.mode === "dark" ? "#8d887e" : "#8a8a80";
  ctx.font = `400 12px ${bodyFont}`;
  ctx.fillText("由 花笺 · 纯本地笔记 排版生成", contentX, footerTop + 26);

  // 朱砂/竹青双框小印章「花笺」
  const sealW = 54;
  const sealH = 26;
  const sealX = contentX + contentW - sealW;
  const sealY = footerTop + 20;
  drawRoundedRect(ctx, sealX, sealY, sealW, sealH, 6);
  ctx.fillStyle = theme.accentMist;
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = theme.accent;
  ctx.font = `700 13px ${serifFont}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("花笺", sealX + sealW / 2, sealY + sealH / 2 + 0.5);

  return {
    dataUrl: canvas.toDataURL("image/png"),
    width: logicalWidth * scale,
    height: totalHeight * scale,
  };
}

export async function savePosterPng(
  dataUrl: string,
  title: string,
  isMobile: boolean,
): Promise<string | null> {
  let targetPath: string | null = null;
  if (!isMobile) {
    const safeTitle = (title.trim() || "花笺长图").replace(/[\\/:*?"<>|]/g, "_").slice(0, 32);
    const chosen = await save({
      defaultPath: `${safeTitle}.png`,
      filters: [{ name: "PNG 长图", extensions: ["png"] }],
    });
    if (!chosen) return null;
    targetPath = chosen;
  }

  const savedPath = await invoke<string>("poster_export_png", {
    pngBase64: dataUrl,
    targetPath,
  });

  if (isMobile) {
    shareNativePosterImage(savedPath);
  }
  return savedPath;
}

export async function copyPosterToClipboard(dataUrl: string): Promise<void> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("当前环境不支持直接复制图片，请点击保存长图");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
