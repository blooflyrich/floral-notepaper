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

export interface SlashUsageEntry {
  count: number;
  lastUsedAt: number;
}

export type SlashUsageMap = Record<string, SlashUsageEntry>;
export type SlashCommandScope = "markdown" | "plain";

const SLASH_USAGE_STORAGE_PREFIX = "floral-slash-usage-v1:";

export function loadSlashUsage(scope: SlashCommandScope): SlashUsageMap {
  try {
    const raw = localStorage.getItem(`${SLASH_USAGE_STORAGE_PREFIX}${scope}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: SlashUsageMap = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof (entry as SlashUsageEntry).count === "number" &&
        Number.isFinite((entry as SlashUsageEntry).count) &&
        (entry as SlashUsageEntry).count > 0
      ) {
        out[id] = {
          count: Math.floor((entry as SlashUsageEntry).count),
          lastUsedAt:
            typeof (entry as SlashUsageEntry).lastUsedAt === "number" &&
            Number.isFinite((entry as SlashUsageEntry).lastUsedAt)
              ? (entry as SlashUsageEntry).lastUsedAt
              : 0,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function applySlashUsage(
  prev: SlashUsageMap,
  id: string,
  now = Date.now(),
): SlashUsageMap {
  const existing = prev[id];
  return {
    ...prev,
    [id]: {
      count: (existing?.count ?? 0) + 1,
      lastUsedAt: now,
    },
  };
}

export function recordSlashUsage(
  scope: SlashCommandScope,
  id: string,
  prev?: SlashUsageMap,
  now = Date.now(),
): SlashUsageMap {
  const base = prev ?? loadSlashUsage(scope);
  const next = applySlashUsage(base, id, now);
  try {
    localStorage.setItem(`${SLASH_USAGE_STORAGE_PREFIX}${scope}`, JSON.stringify(next));
  } catch {
    // 忽略受限存储异常
  }
  return next;
}

/**
 * 按「使用频次降序 → 最近使用时间降序 → 原始顺序」动态排序斜杠指令：
 * - 首次选过「待办清单」后（count=1），下次输入 `/` 立刻排在第 1 位；
 * - 多条指令有相同使用次数时，最近刚用过的排在最前。
 */
export function sortSlashCommandsByUsage<T extends string>(
  commands: readonly SlashCommandItem<T>[],
  usage?: SlashUsageMap | null,
): SlashCommandItem<T>[] {
  if (!usage || Object.keys(usage).length === 0) {
    return [...commands];
  }
  return commands
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ua = usage[a.item.id];
      const ub = usage[b.item.id];
      const countDiff = (ub?.count ?? 0) - (ua?.count ?? 0);
      if (countDiff !== 0) return countDiff;
      const recencyDiff = (ub?.lastUsedAt ?? 0) - (ua?.lastUsedAt ?? 0);
      if (recencyDiff !== 0) return recencyDiff;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

export function filterSlashCommands<T extends string>(
  commands: readonly SlashCommandItem<T>[],
  query: string,
  usage?: SlashUsageMap | null,
): SlashCommandItem<T>[] {
  const q = query.trim().toLowerCase();
  const matched = !q
    ? [...commands]
    : commands.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.hint.toLowerCase().includes(q) ||
          item.keywords.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q),
      );
  return sortSlashCommandsByUsage(matched, usage);
}

let cachedCaretMirror: HTMLDivElement | null = null;
let cachedCaretMarker: HTMLSpanElement | null = null;

/** 计算 `<textarea>` 指定字符下标在视口中的像素坐标，复用离屏镜像节点减少 DOM 抖动。 */
export function measureTextareaCaret(
  textarea: HTMLTextAreaElement,
  position: number,
): { top: number; left: number; height: number } {
  const rect = textarea.getBoundingClientRect();
  const style = window.getComputedStyle(textarea);

  if (!cachedCaretMirror || !cachedCaretMirror.isConnected) {
    cachedCaretMirror = document.createElement("div");
    cachedCaretMirror.style.position = "fixed";
    cachedCaretMirror.style.top = "-9999px";
    cachedCaretMirror.style.left = "-9999px";
    cachedCaretMirror.style.visibility = "hidden";
    cachedCaretMirror.style.pointerEvents = "none";
    cachedCaretMirror.style.whiteSpace = "pre-wrap";
    cachedCaretMirror.style.wordWrap = "break-word";
    cachedCaretMirror.style.overflowWrap = "break-word";
    cachedCaretMarker = document.createElement("span");
    cachedCaretMarker.textContent = "\u200b";
    document.body.appendChild(cachedCaretMirror);
  }
  const mirror = cachedCaretMirror;
  const marker = cachedCaretMarker!;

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

  mirror.textContent = textarea.value.slice(0, position);
  mirror.appendChild(marker);

  const left = rect.left + marker.offsetLeft - textarea.scrollLeft;
  const top = rect.top + marker.offsetTop - textarea.scrollTop;
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6 || 22;

  return {
    top: Math.max(rect.top, Math.min(rect.bottom - lineHeight, top)),
    left: Math.max(rect.left + 8, Math.min(rect.right - 8, left)),
    height: lineHeight,
  };
}
