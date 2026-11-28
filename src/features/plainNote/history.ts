//! 普通笔记（RichTextEditor）内存撤销 / 重做历史栈。
//!
//! 浏览器原生的 `document.execCommand("undo")` 无法追踪代码直接执行的 DOM 变更
//! （如点击「删除录音」「删除图片」按钮或跨块退格删除紧邻 `<audio>` / `<img>`），
//! 导致删除录音或图片后无法撤销恢复。这里维护纯数据快照栈（存储态 HTML），
//! 连续打字按时间窗口自动合并，删除/插入媒体等结构性操作强制独立入栈，
//! 保证在 Windows WebView2 与 Android WebView 上均可稳定撤销与重做。

export interface RichHistoryState {
  stack: string[];
  index: number;
  lastPushAt: number;
  lastCoalesceable: boolean;
}

export const MAX_RICH_HISTORY = 80;
export const TYPING_COALESCE_MS = 450;

export function createRichHistory(initialHtml: string): RichHistoryState {
  return {
    stack: [initialHtml],
    index: 0,
    lastPushAt: 0,
    lastCoalesceable: false,
  };
}

/**
 * 记录一次新快照。
 * - `coalesce = true`（普通连续打字）：若距上次可合并记录小于 `TYPING_COALESCE_MS`，
 *   替换栈顶快照，避免每打一个字占用一步撤销；
 * - `coalesce = false`（删除录音/图片、插入媒体、格式化、粘贴）：始终独占一步，
 *   确保按一次「撤销」即可完整恢复被删的录音或图片。
 */
export function pushRichHistory(
  state: RichHistoryState,
  html: string,
  options?: { coalesce?: boolean; now?: number; maxEntries?: number },
): RichHistoryState {
  const current = state.stack[state.index];
  if (current === html) {
    return state;
  }
  const now = options?.now ?? Date.now();
  const coalesce = options?.coalesce ?? false;
  const maxEntries = options?.maxEntries ?? MAX_RICH_HISTORY;

  // 若在历史中间位置进行了新编辑，截断前方的 redo 分支
  const base = state.stack.slice(0, state.index + 1);

  if (
    coalesce &&
    state.lastCoalesceable &&
    base.length > 1 &&
    now - state.lastPushAt <= TYPING_COALESCE_MS
  ) {
    const nextStack = base.slice();
    nextStack[nextStack.length - 1] = html;
    return {
      stack: nextStack,
      index: nextStack.length - 1,
      lastPushAt: now,
      lastCoalesceable: true,
    };
  }

  const nextStack = [...base, html];
  if (nextStack.length > maxEntries) {
    nextStack.splice(0, nextStack.length - maxEntries);
  }
  return {
    stack: nextStack,
    index: nextStack.length - 1,
    lastPushAt: now,
    lastCoalesceable: coalesce,
  };
}

export function undoRichHistory(
  state: RichHistoryState,
): { state: RichHistoryState; html: string | null } {
  if (state.index <= 0) {
    return { state, html: null };
  }
  const nextIndex = state.index - 1;
  return {
    state: {
      ...state,
      index: nextIndex,
      lastCoalesceable: false,
    },
    html: state.stack[nextIndex],
  };
}

export function redoRichHistory(
  state: RichHistoryState,
): { state: RichHistoryState; html: string | null } {
  if (state.index >= state.stack.length - 1) {
    return { state, html: null };
  }
  const nextIndex = state.index + 1;
  return {
    state: {
      ...state,
      index: nextIndex,
      lastCoalesceable: false,
    },
    html: state.stack[nextIndex],
  };
}
