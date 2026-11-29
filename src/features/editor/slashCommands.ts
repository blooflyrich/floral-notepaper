export interface SlashTrigger {
  start: number;
  end: number;
  query: string;
}

export type MarkdownSlashAction =
  | "image"
  | "pasteImage"
  | "audio"
  | "todo"
  | "tip"
  | "warning"
  | "table"
  | "code"
  | "math"
  | "hr";

export type PlainSlashAction =
  | "image"
  | "pasteImage"
  | "audio"
  | "h2"
  | "quote"
  | "ul"
  | "hr";

export interface SlashCommandItem<T extends string = string> {
  id: T;
  icon: string;
  label: string;
  hint: string;
  keywords: string;
}

export const MARKDOWN_SLASH_COMMANDS: readonly SlashCommandItem<MarkdownSlashAction>[] = [
  { id: "image", icon: "图", label: "插入图片", hint: "从本地相册或文件选图", keywords: "image img pic photo 图 图片 相册" },
  { id: "pasteImage", icon: "贴", label: "粘贴剪贴板图片", hint: "直接粘贴刚截好的图", keywords: "paste clipboard screenshot 粘贴 截图 剪贴板" },
  { id: "audio", icon: "录", label: "开始 / 停止录音", hint: "现场录制语音并插入正文", keywords: "audio voice mic record 录音 语音 麦克风" },
  { id: "todo", icon: "☑", label: "待办清单", hint: "- [ ] 可勾选任务项", keywords: "todo task check 待办 清单 任务" },
  { id: "tip", icon: "💡", label: "提示块 (TIP)", hint: "柔和竹青提示卡片", keywords: "tip callout alert note 提示 卡片 备注" },
  { id: "warning", icon: "⚠", label: "注意块 (WARNING)", hint: "醒目警示说明卡片", keywords: "warning warn caution 注意 警告 提醒" },
  { id: "table", icon: "表", label: "Markdown 表格", hint: "插入 2×2 标准表格模板", keywords: "table grid 表格" },
  { id: "code", icon: "<>", label: "代码块", hint: "插入围栏代码区块", keywords: "code fence snippet 代码" },
  { id: "math", icon: "∫", label: "块级公式", hint: "插入 LaTeX 数学公式块", keywords: "math latex formula 公式 数学" },
  { id: "hr", icon: "—", label: "分割线", hint: "插入柔和宣纸分隔横线", keywords: "hr divider line 分割线 横线" },
];

export const PLAIN_SLASH_COMMANDS: readonly SlashCommandItem<PlainSlashAction>[] = [
  { id: "image", icon: "图", label: "插入图片", hint: "从本地相册或文件选图", keywords: "image img pic photo 图 图片 相册" },
  { id: "pasteImage", icon: "贴", label: "粘贴剪贴板图片", hint: "直接粘贴刚截好的图", keywords: "paste clipboard screenshot 粘贴 截图 剪贴板" },
  { id: "audio", icon: "录", label: "开始 / 停止录音", hint: "现场录制语音并插入正文", keywords: "audio voice mic record 录音 语音 麦克风" },
  { id: "h2", icon: "H", label: "小节标题", hint: "插入大号标题段落", keywords: "heading title h2 标题" },
  { id: "quote", icon: "❝", label: "引用块", hint: "插入竹青竖线引用", keywords: "quote blockquote 引用" },
  { id: "ul", icon: "•", label: "项目符号列表", hint: "插入无序要点列表", keywords: "list bullet ul 列表 要点" },
  { id: "hr", icon: "—", label: "分割线", hint: "插入水平分隔线", keywords: "hr divider line 分割线 横线" },
];

/**
 * 检测光标处是否正在输入 `/` 斜杠命令：
 * - `/` 必须位于文本开头、行首或空白字符之后（避免误触发 `https://`、`images/...`、`2026/11/29`）；
 * - `/` 后最多 20 个字母/数字/汉字/连字符，不能含空白或第二个 `/`。
 */
export function detectSlashTrigger(text: string, caret: number): SlashTrigger | null {
  if (caret <= 0 || caret > text.length) return null;
  const searchStart = Math.max(0, caret - 22);
  let slashPos = -1;
  for (let i = caret - 1; i >= searchStart; i -= 1) {
    const ch = text[i];
    if (ch === "/") {
      slashPos = i;
      break;
    }
    if (/\s/.test(ch)) {
      return null;
    }
  }
  if (slashPos < 0) return null;
  if (slashPos > 0 && !/\s/.test(text[slashPos - 1])) {
    return null;
  }
  const query = text.slice(slashPos + 1, caret);
  if (!/^[\w\u4e00-\u9fa5-]{0,20}$/.test(query)) {
    return null;
  }
  return { start: slashPos, end: caret, query };
}

export function filterSlashCommands<T extends string>(
  commands: readonly SlashCommandItem<T>[],
  query: string,
): SlashCommandItem<T>[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  return commands.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.hint.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q),
  );
}

/** 计算 `<textarea>` 指定字符下标在视口中的像素坐标，供浮动格式条与斜杠菜单精准锚定。 */
export function measureTextareaCaret(
  textarea: HTMLTextAreaElement,
  position: number,
): { top: number; left: number; height: number } {
  const rect = textarea.getBoundingClientRect();
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  mirror.style.position = "fixed";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.overflowWrap = "break-word";
  mirror.style.boxSizing = style.boxSizing;
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.style.fontFamily = style.fontFamily;
  mirror.style.fontSize = style.fontSize;
  mirror.style.fontWeight = style.fontWeight;
  mirror.style.lineHeight = style.lineHeight;
  mirror.style.letterSpacing = style.letterSpacing;
  mirror.style.paddingTop = style.paddingTop;
  mirror.style.paddingRight = style.paddingRight;
  mirror.style.paddingBottom = style.paddingBottom;
  mirror.style.paddingLeft = style.paddingLeft;
  mirror.style.tabSize = style.tabSize;

  const before = textarea.value.slice(0, position);
  mirror.textContent = before;
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);

  const left = rect.left + marker.offsetLeft - textarea.scrollLeft;
  const top = rect.top + marker.offsetTop - textarea.scrollTop;
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6 || 22;
  document.body.removeChild(mirror);

  return {
    top: Math.max(rect.top, Math.min(rect.bottom - lineHeight, top)),
    left: Math.max(rect.left + 8, Math.min(rect.right - 8, left)),
    height: lineHeight,
  };
}
