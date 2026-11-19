import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOOL,
  TOOL_ORDER,
  applyObjectSelection,
  deleteSelected,
  isDrawingTool,
  marqueeSelect,
  shouldStartDrawing,
  toolAfterDraw,
  toolAfterEscape,
} from "./tools";

describe("工具状态机（需求 3.3）", () => {
  it("选择工具排第一且为默认", () => {
    expect(TOOL_ORDER[0]).toBe("select");
    expect(DEFAULT_TOOL).toBe("select");
  });

  it("只有绘制工具左键才落笔，选择工具永不落笔", () => {
    expect(isDrawingTool("select")).toBe(false);
    for (const tool of ["brush", "arrow", "rect", "ellipse", "text"] as const) {
      expect(isDrawingTool(tool)).toBe(true);
    }
    expect(shouldStartDrawing("select", true)).toBe(false);
    expect(shouldStartDrawing("brush", true)).toBe(true);
  });

  it("选择工具下点选对象：普通点击单选，Shift 追加/取消", () => {
    expect(applyObjectSelection(new Set(), "a", false)).toEqual(new Set(["a"]));
    const withA = new Set(["a"]);
    expect(applyObjectSelection(withA, "b", true)).toEqual(new Set(["a", "b"]));
    expect(applyObjectSelection(new Set(["a", "b"]), "a", true)).toEqual(new Set(["b"]));
    expect(applyObjectSelection(new Set(["a", "b"]), "a", false)).toEqual(new Set(["a"]));
  });

  it("每次绘制完成自动切回选择工具（关键体验）", () => {
    for (const tool of ["brush", "arrow", "rect", "ellipse", "text"] as const) {
      expect(toolAfterDraw(tool)).toBe("select");
    }
  });

  it("Esc 无条件回到选择工具", () => {
    for (const tool of TOOL_ORDER) {
      expect(toolAfterEscape(tool)).toBe("select");
    }
  });

  it("Delete 只删除选中对象，保留其余", () => {
    const all = ["a", "b", "c"];
    expect(deleteSelected(all, new Set(["b"]))).toEqual(["a", "c"]);
    expect(deleteSelected(all, new Set(["a", "c"]))).toEqual(["b"]);
    expect(deleteSelected(all, new Set())).toEqual(all);
  });

  it("框选命中相交对象，支持负向拖拽（从右下往左上）", () => {
    const boxes = [
      { id: "in", box: { x: 10, y: 10, width: 20, height: 20 } },
      { id: "out", box: { x: 200, y: 200, width: 20, height: 20 } },
    ];
    expect(marqueeSelect(boxes, { x: 0, y: 0, width: 50, height: 50 }, false)).toEqual(
      new Set(["in"]),
    );
    // 负向框选：起点 (60,60) 拖到 (0,0)
    expect(marqueeSelect(boxes, { x: 60, y: 60, width: -60, height: -60 }, false)).toEqual(
      new Set(["in"]),
    );
  });
});
