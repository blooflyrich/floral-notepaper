/**
 * 图片编辑画布（需求 3.2 / 3.3）。
 *
 * 交互严格遵循 tools.ts 定义的状态机：
 * - 默认「选择/指针」工具：左键点选/拖动对象、控制点缩放旋转、Shift 多选、空白框选、Delete 删除；
 * - 只有切换到绘制工具后左键才落笔；每次绘制完成自动切回选择工具；
 * - Esc 无条件回选择工具。
 *
 * 底图用 Konva.Image，涂鸦/标注/文字作为可独立操作的对象层。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { Stage, Layer, Image as KImage, Line, Rect, Ellipse, Arrow, Text, Transformer } from "react-konva";
import {
  DEFAULT_TOOL,
  TOOL_ORDER,
  applyObjectSelection,
  canRedo,
  canUndo,
  commitHistory,
  createHistory,
  deleteSelected,
  isDrawingTool,
  marqueeSelect,
  redoHistory,
  toolAfterDraw,
  toolAfterEscape,
  undoHistory,
  type EditorTool,
  type History,
  type Point,
} from "./tools";

export interface EditorObject {
  id: string;
  kind: "brush" | "arrow" | "rect" | "ellipse" | "text";
  points?: number[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  stroke: string;
  strokeWidth: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
}

export interface ImageEditorProps {
  /** 底图 data URL（已由 api.resolveAttachmentSrc / bytesToDataUrl 解析）。 */
  imageSrc: string;
  /** 初始对象（恢复会话时用）。 */
  initialObjects?: EditorObject[];
  /** 保存回调：拿到合成后的 PNG data URL 与对象快照。 */
  onSave: (pngDataUrl: string, objects: EditorObject[]) => void;
  onCancel: () => void;
  /** 恢复原图回调（存在原图时才提供）。 */
  onRestoreOriginal?: () => void;
}

const TOOL_LABELS: Record<EditorTool, string> = {
  select: "选择/指针",
  brush: "画笔",
  arrow: "箭头",
  rect: "矩形",
  ellipse: "椭圆",
  text: "文字",
};

let objectSeq = 0;
function nextId(): string {
  objectSeq += 1;
  return `obj-${Date.now()}-${objectSeq}`;
}

export function ImageEditor({
  imageSrc,
  initialObjects = [],
  onSave,
  onCancel,
  onRestoreOriginal,
}: ImageEditorProps) {
  const [tool, setTool] = useState<EditorTool>(DEFAULT_TOOL);
  // 所有对象变更都必须经过 history，撤销/重做才能覆盖新建、删除、拖动、
  // 缩放与文字修改，而不是只有其中一部分可回退。
  const [history, setHistory] = useState<History<EditorObject[]>>(() =>
    createHistory(initialObjects),
  );
  const objects = history.present;
  const commitObjects = useCallback((next: EditorObject[]) => {
    setHistory((h) => commitHistory(h, next));
  }, []);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [stroke, setStroke] = useState("#c0392b");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [drawing, setDrawing] = useState<EditorObject | null>(null);
  const [marquee, setMarquee] = useState<{
    start: Point;
    current: Point;
    shiftKey: boolean;
    baseSelection: Set<string>;
  } | null>(null);
  const [crop, setCrop] = useState(false);
  const [cropRect, setCropRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [rotation, setRotation] = useState(0);

  /** 文字输入浮层：新建时 id 为空，双击已有文字时带上对象 id。 */
  const [textEdit, setTextEdit] = useState<
    { x: number; y: number; value: string; id?: string } | null
  >(null);
  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const stageRef = useRef<Konva.Stage>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const imageNodeRef = useRef<Konva.Image>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const cropLayerRef = useRef<Konva.Layer>(null);
  const cropRectRef = useRef<Konva.Rect>(null);
  const cropTrRef = useRef<Konva.Transformer>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [drawSize, setDrawSize] = useState({ width: 720, height: 520 });
  const [stageSize, setStageSize] = useState({ width: 720, height: 520 });

  /** 弹出文字输入框；x/y 只用于新建对象，浮层本身固定在视口居中。 */
  const openTextEdit = (x: number, y: number, value = "", id?: string) => {
    // v1.3.4：v1.3.3 按 stage 坐标把浮层贴在点击处，桌面端窗口尺寸 / 滚动
    // 容器变化时仍可能落进被裁剪的位置（用户反馈「没有弹出文字输入框」）。
    // 统一 portal 到 body 并居中，彻底摆脱坐标系与容器裁剪。
    setTextEdit({ x, y, value, id });
  };

  const textEditOpen = textEdit !== null;
  useEffect(() => {
    // 只在浮层打开时聚焦一次；输入过程中不重复 focus/select，否则光标会跳。
    if (textEditOpen) {
      textInputRef.current?.focus();
      textInputRef.current?.select();
    }
  }, [textEditOpen]);

  /** accept=false 表示放弃（Esc / 取消按钮）。 */
  const finishTextEdit = (accept: boolean) => {
    if (!textEdit) return;
    const value = textEdit.value.trim();
    // 取消（Esc / 「取消」按钮）必须完全不改动对象，包括双击编辑已有文字。
    if (!accept) {
      setTextEdit(null);
      // v1.3.3：文字工具完成后保持原工具，方便连续标注；否则用户输完一次
      // 再点画布会毫无反应，容易误判成「文字编辑没有输入框」。
      setTool(tool === "text" ? "text" : toolAfterDraw(tool));
      return;
    }
    if (textEdit.id) {
      if (value) {
        commitObjects(
          objects.map((o) => (o.id === textEdit.id ? { ...o, text: value } : o)),
        );
        setSelected(new Set([textEdit.id]));
      } else {
        // 把已有文字清空视为删除该标注。
        commitObjects(objects.filter((o) => o.id !== textEdit.id));
        setSelected(new Set());
      }
    } else if (value) {
      const obj: EditorObject = {
        id: nextId(),
        kind: "text",
        x: textEdit.x,
        y: textEdit.y,
        width: 220,
        height: 28,
        text: value,
        stroke,
        strokeWidth,
      };
      commitObjects([...objects, obj]);
      setSelected(new Set([obj.id]));
    }
    setTextEdit(null);
    // 与取消分支一致：文字工具完成后保持，方便连续标注，也避免用户
    // 输完一次后再点画布毫无反应、误判成「没有输入框」。
    setTool(tool === "text" ? "text" : toolAfterDraw(tool));
  };

  // 加载底图
  useEffect(() => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      setImage(img);
    };
    img.src = imageSrc;
  }, [imageSrc]);

  // 根据底图原始宽高与当前旋转角度计算外接盒与画布尺寸，杜绝 90°/270° 旋转裁边
  useEffect(() => {
    if (!image) return;
    const rad = (rotation * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));
    const rawW = Math.max(1, image.width);
    const rawH = Math.max(1, image.height);
    const boundW = rawW * absCos + rawH * absSin;
    const boundH = rawW * absSin + rawH * absCos;
    const maxW = 720;
    const maxH = 480;
    const scale = Math.min(maxW / boundW, maxH / boundH, 1);
    const nextDrawW = Math.max(1, Math.round(rawW * scale));
    const nextDrawH = Math.max(1, Math.round(rawH * scale));
    const nextStageW = Math.max(320, Math.round(boundW * scale));
    const nextStageH = Math.max(240, Math.round(boundH * scale));
    setDrawSize({
      width: image.width >= 320 || image.height >= 240 ? nextDrawW : Math.max(nextDrawW, Math.round(nextStageW * (rawW / boundW))),
      height: image.width >= 320 || image.height >= 240 ? nextDrawH : Math.max(nextDrawH, Math.round(nextStageH * (rawH / boundH))),
    });
    setStageSize({ width: nextStageW, height: nextStageH });
  }, [image, rotation]);

  // 裁剪框初始化与画布尺寸夹紧
  useEffect(() => {
    if (!crop) {
      setCropRect(null);
      return;
    }
    setCropRect((prev) => {
      if (!prev) {
        const x = Math.round(stageSize.width * 0.1);
        const y = Math.round(stageSize.height * 0.1);
        return {
          x,
          y,
          width: Math.max(32, stageSize.width - x * 2),
          height: Math.max(32, stageSize.height - y * 2),
        };
      }
      const x = Math.min(Math.max(0, prev.x), Math.max(0, stageSize.width - 32));
      const y = Math.min(Math.max(0, prev.y), Math.max(0, stageSize.height - 32));
      return {
        x,
        y,
        width: Math.min(Math.max(32, prev.width), stageSize.width - x),
        height: Math.min(Math.max(32, prev.height), stageSize.height - y),
      };
    });
  }, [crop, stageSize.width, stageSize.height]);

  useEffect(() => {
    if (!crop || !cropTrRef.current || !cropRectRef.current) return;
    cropTrRef.current.nodes([cropRectRef.current]);
    cropTrRef.current.getLayer()?.batchDraw();
  }, [crop, cropRect]);

  // Transformer 跟随选中的对象节点
  useEffect(() => {
    if (!trRef.current || !layerRef.current) return;
    if (crop) {
      trRef.current.nodes([]);
      trRef.current.getLayer()?.batchDraw();
      return;
    }
    const nodes = layerRef.current
      .find((node: Konva.Node) => typeof node.id() === "string" && selected.has(node.id()))
      .filter((node) => node.getClassName() !== "Transformer");
    trRef.current.nodes(nodes);
    trRef.current.getLayer()?.batchDraw();
  }, [selected, objects, crop]);

  const pointerPos = useCallback((): Point => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const p = stage.getPointerPosition();
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  }, []);

  const objectBoxes = useMemo(
    () =>
      objects.map((o) => {
        if ((o.kind === "brush" || o.kind === "arrow") && o.points && o.points.length >= 2) {
          const ox = o.x ?? 0;
          const oy = o.y ?? 0;
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (let i = 0; i + 1 < o.points.length; i += 2) {
            const px = ox + o.points[i];
            const py = oy + o.points[i + 1];
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
          return {
            id: o.id,
            box: {
              x: minX,
              y: minY,
              width: Math.max(4, maxX - minX),
              height: Math.max(4, maxY - minY),
            },
          };
        }
        return {
          id: o.id,
          box: {
            x: o.x ?? 0,
            y: o.y ?? 0,
            width: o.width ?? 10,
            height: o.height ?? 10,
          },
        };
      }),
    [objects],
  );

  const handleMouseDown = (e: KonvaEventObject<MouseEvent>) => {
    // 文字输入浮层或裁剪框调整期间画布不响应普通落笔/点选。
    if (textEdit || crop) return;
    const pos = pointerPos();
    const targetIsStage = e.target === e.target.getStage() || e.target === imageNodeRef.current;
    const shift = e.evt.shiftKey;

    if (tool === "select") {
      const id = e.target.id();
      const cls = e.target.getClassName();
      const parentCls = e.target.getParent()?.getClassName?.() ?? "";
      // v1.3.4：Transformer 的边框 / 锚点没有业务 id，点它们也要当「点空白」，
      // 否则空 id 或旧选中集合会被保留，蓝色选框永远消不掉。
      if (targetIsStage || !id || cls === "Transformer" || parentCls === "Transformer") {
        const baseSelection = shift ? new Set(selected) : new Set<string>();
        setSelected(baseSelection);
        setMarquee({ start: pos, current: pos, shiftKey: shift, baseSelection });
      } else {
        setSelected(applyObjectSelection(selected, id, shift));
      }
      return;
    }

    // 绘制类工具：左键落笔/放置
    if (tool === "brush") {
      setDrawing({
        id: nextId(),
        kind: "brush",
        points: [pos.x, pos.y],
        stroke,
        strokeWidth,
      });
    } else if (tool === "text") {
      // v1.3.5：真实鼠标按下会把焦点从即将聚焦的 textarea 抢到画布 / body，
      // 触发 onBlur 立刻把浮层关掉（实测浮层只存活 1ms，用户看到「没弹出
      // 输入框」）。阻止 mousedown 默认行为，让浮层的 focus() 能真正生效。
      e.evt?.preventDefault?.();
      // 不再直接写死一个「标注」：先弹出文本框，用户输入后才创建对象。
      // 输入完成（或取消）时统一切回选择工具。
      openTextEdit(pos.x, pos.y);
    } else {
      setDrawing({
        id: nextId(),
        kind: tool,
        x: pos.x,
        y: pos.y,
        width: 0,
        height: 0,
        points: [pos.x, pos.y],
        stroke,
        strokeWidth,
      });
    }
  };

  const handleMouseMove = () => {
    const pos = pointerPos();
    if (marquee) {
      setMarquee({ ...marquee, current: pos });
      setSelected(
        marqueeSelect(
          objectBoxes,
          {
            x: marquee.start.x,
            y: marquee.start.y,
            width: pos.x - marquee.start.x,
            height: pos.y - marquee.start.y,
          },
          marquee.shiftKey,
          marquee.baseSelection,
        ),
      );
      return;
    }
    if (!drawing) return;
    if (drawing.kind === "brush") {
      setDrawing({ ...drawing, points: [...(drawing.points ?? []), pos.x, pos.y] });
    } else if (drawing.kind === "arrow") {
      setDrawing({ ...drawing, points: [drawing.x ?? 0, drawing.y ?? 0, pos.x, pos.y] });
    } else {
      setDrawing({
        ...drawing,
        width: pos.x - (drawing.x ?? 0),
        height: pos.y - (drawing.y ?? 0),
      });
    }
  };

  const handleMouseUp = () => {
    if (marquee) {
      setMarquee(null);
      return;
    }
    if (drawing) {
      const valid =
        (drawing.kind === "brush" && (drawing.points?.length ?? 0) >= 4) ||
        (drawing.kind === "arrow" && (drawing.points?.length ?? 0) === 4) ||
        (drawing.kind === "rect" && Math.abs(drawing.width ?? 0) > 3 && Math.abs(drawing.height ?? 0) > 3) ||
        (drawing.kind === "ellipse" && Math.abs(drawing.width ?? 0) > 3 && Math.abs(drawing.height ?? 0) > 3);
      if (valid) {
        commitObjects([...objects, drawing]);
        // v1.3.4：画完不再自动套蓝色 Transformer 框（用户反馈「框无法消失」）。
        // 对象在 select 工具下仍可直接拖动，需要缩放/旋转时左键点它即可。
        setSelected(new Set());
      }
      setDrawing(null);
      // 关键：绘制完成后自动切回选择工具，画出的对象立即可拖动。
      setTool(toolAfterDraw(tool));
    }
  };

  // 键盘：Ctrl/Cmd+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做；
  // Esc 回选择工具；Delete/Backspace 删除选中对象。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 文字输入框打开时，只有 Esc 由全局处理，其余交给 textarea 自身。
      if (textEdit) {
        if (e.key === "Escape") {
          e.preventDefault();
          finishTextEdit(false);
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return; // 颜色/粗细/旋转控件聚焦时不劫持快捷键
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        setHistory((h) => (e.shiftKey ? redoHistory(h) : undoHistory(h)));
        setSelected(new Set());
        return;
      }
      if (mod && key === "y") {
        e.preventDefault();
        setHistory((h) => redoHistory(h));
        setSelected(new Set());
        return;
      }
      if (e.key === "Escape") {
        setTool(toolAfterEscape(tool));
        setSelected(new Set());
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selected.size > 0) {
          e.preventDefault();
          const remaining = deleteSelected(objects.map((o) => o.id), selected);
          if (remaining.length !== objects.length) {
            commitObjects(objects.filter((o) => !selected.has(o.id)));
          }
          setSelected(new Set());
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, selected, objects, textEdit, stroke, strokeWidth]);

  const commitTransform = () => {
    const layer = layerRef.current;
    if (!layer) return;
    // 拖动 / 控制点缩放旋转结束后提交一份快照，撤销可回到变换前的位置。
    commitObjects(
      objects.map((o) => {
        const node = layer.findOne(`#${o.id}`) as Konva.Node | undefined;
        if (!node) return o;
        // Konva Ellipse 的 (x, y) 是中心点，而数据模型存左上角 (x, y)；
        // 不还原会造成每次拖动后向右下偏移半个宽高。
        const nextX = o.kind === "ellipse" ? node.x() - (o.width ?? 0) / 2 : node.x();
        const nextY = o.kind === "ellipse" ? node.y() - (o.height ?? 0) / 2 : node.y();
        return {
          ...o,
          x: nextX,
          y: nextY,
          rotation: node.rotation(),
          scaleX: node.scaleX(),
          scaleY: node.scaleY(),
        };
      }),
    );
  };

  const handleSave = () => {
    const stage = stageRef.current;
    if (!stage) return;
    // 导出前同步隐藏选中控制点与裁剪遮罩层，避免把蓝色选框或锚点画进成品 PNG。
    trRef.current?.nodes([]);
    cropLayerRef.current?.visible(false);
    layerRef.current?.draw();
    cropLayerRef.current?.draw();
    const exportConfig: Parameters<Konva.Stage["toDataURL"]>[0] =
      crop && cropRect
        ? {
            x: Math.round(cropRect.x),
            y: Math.round(cropRect.y),
            width: Math.max(1, Math.round(cropRect.width)),
            height: Math.max(1, Math.round(cropRect.height)),
            pixelRatio: 2,
          }
        : { pixelRatio: 2 };
    const dataUrl = stage.toDataURL(exportConfig);
    cropLayerRef.current?.visible(true);
    cropLayerRef.current?.draw();
    onSave(dataUrl, objects);
  };

  return (
    <div className="image-editor" role="dialog" aria-label="图片编辑器">
      <div className="image-editor-toolbar">
        <div className="image-editor-tools" role="toolbar" aria-label="编辑工具">
          {TOOL_ORDER.map((t) => (
            <button
              type="button"
              key={t}
              className={`image-editor-tool ${tool === t ? "active" : ""}`}
              onClick={() => setTool(t)}
              title={TOOL_LABELS[t]}
            >
              {TOOL_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="image-editor-options">
          <button
            type="button"
            className="image-editor-history-btn"
            title="撤销上一步（Ctrl+Z）"
            disabled={!canUndo(history)}
            onClick={() => {
              setHistory((h) => undoHistory(h));
              setSelected(new Set());
            }}
          >
            撤销
          </button>
          <button
            type="button"
            className="image-editor-history-btn"
            title="重做（Ctrl+Shift+Z / Ctrl+Y）"
            disabled={!canRedo(history)}
            onClick={() => {
              setHistory((h) => redoHistory(h));
              setSelected(new Set());
            }}
          >
            重做
          </button>
          <label>
            颜色
            <input type="color" value={stroke} onChange={(e) => setStroke(e.target.value)} />
          </label>
          <label>
            粗细
            <input
              type="range"
              min={1}
              max={20}
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
            />
            <span>{strokeWidth}px</span>
          </label>
          <label>
            旋转
            <input
              type="range"
              min={-180}
              max={180}
              value={rotation}
              onChange={(e) => setRotation(Number(e.target.value))}
            />
            <span>{rotation}°</span>
          </label>
          <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)}>
            旋转90°
          </button>
          <button type="button" className={crop ? "active" : ""} onClick={() => setCrop((c) => !c)}>
            裁剪
          </button>
          {onRestoreOriginal && (
            <button type="button" onClick={onRestoreOriginal}>
              恢复原图
            </button>
          )}
        </div>
        <div className="image-editor-actions">
          <button type="button" onClick={onCancel}>取消</button>
          <button type="button" className="primary" onClick={handleSave}>保存</button>
        </div>
      </div>

      {crop && (
        <div className="image-editor-crop-hint">
          裁剪模式：拖动选择区域的八个控制点调整范围（保存时应用）
        </div>
      )}

      <div className="image-editor-canvas-wrap" ref={wrapRef}>
        <Stage
          ref={stageRef}
          width={stageSize.width}
          height={stageSize.height}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          style={{ cursor: isDrawingTool(tool) ? "crosshair" : "default" }}
        >
          <Layer>
            {image && (
              <KImage
                ref={imageNodeRef}
                image={image}
                width={drawSize.width}
                height={drawSize.height}
                rotation={rotation}
                offsetX={drawSize.width / 2}
                offsetY={drawSize.height / 2}
                x={stageSize.width / 2}
                y={stageSize.height / 2}
              />
            )}
          </Layer>
          <Layer ref={layerRef}>
            {objects.map((o) => {
              const common = {
                id: o.id,
                // v1.3.4：Line/Arrow 用绝对 points，拖动后 commitTransform 写回的
                // x/y 必须真正传给节点，否则 React 重渲染会把笔迹拉回原位，
                // 表现为「画出来的笔迹只能移动一次」。
                x: o.x ?? 0,
                y: o.y ?? 0,
                stroke: o.stroke,
                strokeWidth: o.strokeWidth,
                rotation: o.rotation ?? 0,
                scaleX: o.scaleX ?? 1,
                scaleY: o.scaleY ?? 1,
                draggable: tool === "select", // 只有选择工具下才可拖动，绝不误放置
                onClick: (e: KonvaEventObject<MouseEvent>) => {
                  if (tool !== "select") return;
                  e.cancelBubble = true;
                  setSelected(applyObjectSelection(selected, o.id, e.evt.shiftKey));
                },
                onTransformEnd: commitTransform,
                onDragEnd: commitTransform,
              };
              if (o.kind === "brush") {
                return <Line key={o.id} {...common} points={o.points ?? []} lineCap="round" lineJoin="round" tension={0.4} />;
              }
              if (o.kind === "arrow") {
                return <Arrow key={o.id} {...common} points={o.points ?? [0, 0, 10, 10]} pointerLength={10} pointerWidth={10} />;
              }
              if (o.kind === "rect") {
                return <Rect key={o.id} {...common} x={o.x} y={o.y} width={o.width} height={o.height} />;
              }
              if (o.kind === "ellipse") {
                return <Ellipse key={o.id} {...common} x={(o.x ?? 0) + (o.width ?? 0) / 2} y={(o.y ?? 0) + (o.height ?? 0) / 2} radiusX={Math.abs((o.width ?? 0) / 2)} radiusY={Math.abs((o.height ?? 0) / 2)} />;
              }
              return (
                <Text
                  key={o.id}
                  {...common}
                  x={o.x}
                  y={o.y}
                  width={o.width}
                  text={o.text ?? ""}
                  fontSize={20}
                  fill={o.stroke}
                  onDblClick={() => {
                    if (tool !== "select") return;
                    openTextEdit(o.x ?? 0, o.y ?? 0, o.text ?? "", o.id);
                  }}
                  onDblTap={() => {
                    if (tool !== "select") return;
                    openTextEdit(o.x ?? 0, o.y ?? 0, o.text ?? "", o.id);
                  }}
                />
              );
            })}
            {drawing && drawing.kind === "brush" && (
              <Line points={drawing.points ?? []} stroke={drawing.stroke} strokeWidth={drawing.strokeWidth} lineCap="round" tension={0.4} />
            )}
            {drawing && drawing.kind === "arrow" && (
              <Arrow points={drawing.points ?? []} stroke={drawing.stroke} strokeWidth={drawing.strokeWidth} pointerLength={10} pointerWidth={10} />
            )}
            {drawing && (drawing.kind === "rect" || drawing.kind === "ellipse") &&
              (drawing.kind === "rect" ? (
                <Rect x={drawing.x} y={drawing.y} width={drawing.width} height={drawing.height} stroke={drawing.stroke} strokeWidth={drawing.strokeWidth} />
              ) : (
                <Ellipse x={(drawing.x ?? 0) + (drawing.width ?? 0) / 2} y={(drawing.y ?? 0) + (drawing.height ?? 0) / 2} radiusX={Math.abs((drawing.width ?? 0) / 2)} radiusY={Math.abs((drawing.height ?? 0) / 2)} stroke={drawing.stroke} strokeWidth={drawing.strokeWidth} />
              ))}
            {marquee && (
              <Rect
                x={Math.min(marquee.start.x, marquee.current.x)}
                y={Math.min(marquee.start.y, marquee.current.y)}
                width={Math.abs(marquee.current.x - marquee.start.x)}
                height={Math.abs(marquee.current.y - marquee.start.y)}
                stroke="#3b82f6"
                strokeWidth={1}
                dash={[4, 4]}
                fill="rgba(59,130,246,0.08)"
              />
            )}
            <Transformer
              ref={trRef}
              rotateEnabled
              enabledAnchors={["top-left", "top-right", "bottom-left", "bottom-right", "middle-left", "middle-right", "top-center", "bottom-center"]}
              boundBoxFunc={(oldBox, newBox) =>
                newBox.width < 8 || newBox.height < 8 ? oldBox : newBox
              }
            />
          </Layer>
          {crop && cropRect && (
            <Layer ref={cropLayerRef}>
              {/* 四周半透明遮罩突出保留区 */}
              <Rect x={0} y={0} width={stageSize.width} height={cropRect.y} fill="rgba(0,0,0,0.42)" listening={false} />
              <Rect
                x={0}
                y={cropRect.y + cropRect.height}
                width={stageSize.width}
                height={Math.max(0, stageSize.height - cropRect.y - cropRect.height)}
                fill="rgba(0,0,0,0.42)"
                listening={false}
              />
              <Rect x={0} y={cropRect.y} width={cropRect.x} height={cropRect.height} fill="rgba(0,0,0,0.42)" listening={false} />
              <Rect
                x={cropRect.x + cropRect.width}
                y={cropRect.y}
                width={Math.max(0, stageSize.width - cropRect.x - cropRect.width)}
                height={cropRect.height}
                fill="rgba(0,0,0,0.42)"
                listening={false}
              />
              <Rect
                ref={cropRectRef}
                x={cropRect.x}
                y={cropRect.y}
                width={cropRect.width}
                height={cropRect.height}
                stroke="#ffffff"
                strokeWidth={1.5}
                dash={[6, 4]}
                draggable
                dragBoundFunc={(pos) => ({
                  x: Math.min(Math.max(0, pos.x), Math.max(0, stageSize.width - cropRect.width)),
                  y: Math.min(Math.max(0, pos.y), Math.max(0, stageSize.height - cropRect.height)),
                })}
                onDragEnd={(e) => {
                  const nx = Math.min(Math.max(0, e.target.x()), Math.max(0, stageSize.width - cropRect.width));
                  const ny = Math.min(Math.max(0, e.target.y()), Math.max(0, stageSize.height - cropRect.height));
                  setCropRect((prev) => (prev ? { ...prev, x: nx, y: ny } : prev));
                }}
                onTransformEnd={() => {
                  const node = cropRectRef.current;
                  if (!node) return;
                  const rawW = node.width() * node.scaleX();
                  const rawH = node.height() * node.scaleY();
                  node.scaleX(1);
                  node.scaleY(1);
                  const nx = Math.min(Math.max(0, node.x()), Math.max(0, stageSize.width - 32));
                  const ny = Math.min(Math.max(0, node.y()), Math.max(0, stageSize.height - 32));
                  const nw = Math.min(Math.max(32, rawW), stageSize.width - nx);
                  const nh = Math.min(Math.max(32, rawH), stageSize.height - ny);
                  node.position({ x: nx, y: ny });
                  node.size({ width: nw, height: nh });
                  setCropRect({ x: nx, y: ny, width: nw, height: nh });
                }}
              />
              <Transformer
                ref={cropTrRef}
                rotateEnabled={false}
                keepRatio={false}
                enabledAnchors={[
                  "top-left",
                  "top-center",
                  "top-right",
                  "middle-left",
                  "middle-right",
                  "bottom-left",
                  "bottom-center",
                  "bottom-right",
                ]}
                boundBoxFunc={(oldBox, newBox) => {
                  if (newBox.width < 32 || newBox.height < 32) return oldBox;
                  if (
                    newBox.x < 0 ||
                    newBox.y < 0 ||
                    newBox.x + newBox.width > stageSize.width ||
                    newBox.y + newBox.height > stageSize.height
                  ) {
                    return oldBox;
                  }
                  return newBox;
                }}
              />
            </Layer>
          )}
        </Stage>
      </div>
      {/* v1.3.4：文字输入浮层挂到 body 并在视口居中，彻底脱离画布坐标系、
          overflow:auto 裁剪与桌面/移动端窗口差异，任何位置点击都完整可见。 */}
      {textEdit
        ? createPortal(
            <div className="image-editor-text-overlay">
              {/* v1.3.5：去掉 onBlur 自动确认。真实点击画布打开浮层时，
                  浏览器会把焦点移走并立刻 blur，输入框一闪就没；
                  统一由「确定 / 取消 / Enter / Esc」收口。 */}
              <textarea
                ref={textInputRef}
                className="image-editor-text-input"
                value={textEdit.value}
                placeholder="输入标注文字…"
                spellCheck={false}
                onChange={(e) =>
                  setTextEdit((prev) =>
                    prev ? { ...prev, value: e.target.value } : prev,
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    finishTextEdit(true);
                  }
                }}
              />
              <div className="image-editor-text-actions">
                {/* 阻止 mousedown 默认行为，避免 textarea 先 blur 触发确认 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => finishTextEdit(true)}
                >
                  确定
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => finishTextEdit(false)}
                >
                  取消
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
      <div className="image-editor-hint">
        当前工具：<strong>{TOOL_LABELS[tool]}</strong>
        {textEdit
          ? " · 输入文字后按 Enter 或点「确定」，Shift+Enter 换行，Esc 取消"
          : tool === "select"
            ? " · 左键选中/拖动对象，Shift 多选，拖空白处框选，双击文字可修改，Delete 删除，Ctrl+Z 撤销，Esc 保持选择工具"
            : tool === "text"
              ? " · 在画布上点击要放文字的位置，会弹出输入框"
              : " · 左键落笔/放置，完成后自动切回选择工具，按 Esc 立即返回"}
      </div>
    </div>
  );
}
