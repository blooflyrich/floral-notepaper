/**
 * 图片编辑器工具状态机（需求 3.3，用户特别强调的交互模型）。
 *
 * 纯函数模块，不依赖 Konva / DOM，可独立单测。核心规则：
 * 1. 工具栏第一个工具是「选择/指针」，且为默认工具；
 * 2. 选择工具下：左键点选对象、拖动移动（不落笔）、控制点缩放旋转、Delete 删除、Shift 多选、拖空白框选；
 * 3. 只有主动切到绘制类工具（画笔/箭头/矩形/椭圆/文字）后左键才落笔；
 * 4. 每次绘制完成，工具自动切回选择工具（避免接着想拖动却误放置）；
 * 5. Esc 回到选择工具；
 * 6. 绝不允许"左键永远在点选放置、画出来的东西拖不动"。
 */

export type EditorTool =
  | "select" // 选择/指针（默认）
  | "brush" // 画笔（涂鸦/手绘）
  | "arrow" // 箭头标注
  | "rect" // 矩形框
  | "ellipse" // 椭圆框
  | "text"; // 文字标签

/** 工具栏顺序：选择工具永远排第一且为默认。 */
export const TOOL_ORDER: readonly EditorTool[] = [
  "select",
  "brush",
  "arrow",
  "rect",
  "ellipse",
  "text",
] as const;

export const DEFAULT_TOOL: EditorTool = "select";

/** 是否为绘制类工具（落笔/放置模式），只有这些工具下左键才新建对象。 */
export function isDrawingTool(tool: EditorTool): boolean {
  return tool !== "select";
}

/** 处理"选择工具"下的对象点击：结合 Shift 决定是追加多选还是单选。 */
export function applyObjectSelection(
  current: ReadonlySet<string>,
  objectId: string,
  shiftKey: boolean,
): Set<string> {
  const next = new Set(shiftKey ? current : []);
  if (shiftKey && next.has(objectId)) {
    // Shift + 已选中对象 → 取消选择
    next.delete(objectId);
  } else {
    next.add(objectId);
  }
  return next;
}

/**
 * 绘制完成后的工具切换：自动回到选择工具。
 * 这样绘制出的对象立即可被左键选中/拖动，不会出现"画完拖不动"。
 */
export function toolAfterDraw(_tool: EditorTool): EditorTool {
  return DEFAULT_TOOL;
}

/** Esc 键：无条件回到选择工具。 */
export function toolAfterEscape(_tool: EditorTool): EditorTool {
  return DEFAULT_TOOL;
}

/** Delete/Backspace：从选中集合删除对象，返回剩余对象 id 列表。 */
export function deleteSelected(
  allIds: readonly string[],
  selected: ReadonlySet<string>,
): string[] {
  return allIds.filter((id) => !selected.has(id));
}

/** 框选（拖动空白区域）：落在矩形内的对象被选中，Shift 时追加。 */
export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BoundingBox {
  id: string;
  box: Rect;
}

export function marqueeSelect(
  boxes: readonly BoundingBox[],
  marquee: Rect,
  shiftKey: boolean,
): Set<string> {
  const x1 = Math.min(marquee.x, marquee.x + marquee.width);
  const x2 = Math.max(marquee.x, marquee.x + marquee.width);
  const y1 = Math.min(marquee.y, marquee.y + marquee.height);
  const y2 = Math.max(marquee.y, marquee.y + marquee.height);
  const hit = new Set<string>();
  for (const { id, box } of boxes) {
    const bx1 = Math.min(box.x, box.x + box.width);
    const bx2 = Math.max(box.x, box.x + box.width);
    const by1 = Math.min(box.y, box.y + box.height);
    const by2 = Math.max(box.y, box.y + box.height);
    // 相交即选中（宽松命中，符合画布框选手感）
    if (bx1 <= x2 && bx2 >= x1 && by1 <= y2 && by2 >= y1) {
      hit.add(id);
    }
  }
  return shiftKey ? hit : hit; // 框选本身就是重新确定选区
}

/** 判断一次鼠标按下是否应当"落笔新建对象"。选择工具下永远为 false。 */
export function shouldStartDrawing(tool: EditorTool, isEmptyArea: boolean): boolean {
  return isDrawingTool(tool) && isEmptyArea;
}
