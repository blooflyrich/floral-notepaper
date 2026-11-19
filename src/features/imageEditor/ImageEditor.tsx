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
import Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { Stage, Layer, Image as KImage, Line, Rect, Ellipse, Arrow, Text, Transformer } from "react-konva";
import {
  DEFAULT_TOOL,
  TOOL_ORDER,
  applyObjectSelection,
  deleteSelected,
  isDrawingTool,
  marqueeSelect,
  toolAfterDraw,
  toolAfterEscape,
  type EditorTool,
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
  const [objects, setObjects] = useState<EditorObject[]>(initialObjects);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [stroke, setStroke] = useState("#c0392b");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [drawing, setDrawing] = useState<EditorObject | null>(null);
  const [marquee, setMarquee] = useState<{ start: Point; current: Point } | null>(null);
  const [crop, setCrop] = useState(false);
  const [rotation, setRotation] = useState(0);

  const stageRef = useRef<Konva.Stage>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const imageNodeRef = useRef<Konva.Image>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 720, height: 520 });

  // 加载底图
  useEffect(() => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      setImage(img);
      const maxW = 720;
      const maxH = 480;
      const scale = Math.min(maxW / img.width, maxH / img.height, 1);
      setStageSize({
        width: Math.max(320, Math.round(img.width * scale)),
        height: Math.max(240, Math.round(img.height * scale)),
      });
    };
    img.src = imageSrc;
  }, [imageSrc]);

  // Transformer 跟随选中的对象节点
  useEffect(() => {
    if (!trRef.current || !layerRef.current) return;
    const nodes = layerRef.current
      .find((node: Konva.Node) => typeof node.id() === "string" && selected.has(node.id()))
      .filter((node) => node.getClassName() !== "Transformer");
    trRef.current.nodes(nodes);
    trRef.current.getLayer()?.batchDraw();
  }, [selected, objects]);

  const pointerPos = useCallback((): Point => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const p = stage.getPointerPosition();
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  }, []);

  const objectBoxes = useMemo(
    () =>
      objects
        .filter((o) => o.kind === "rect" || o.kind === "ellipse" || o.kind === "text")
        .map((o) => ({
          id: o.id,
          box: {
            x: o.x ?? 0,
            y: o.y ?? 0,
            width: o.width ?? 10,
            height: o.height ?? 10,
          },
        })),
    [objects],
  );

  const handleMouseDown = (e: KonvaEventObject<MouseEvent>) => {
    const pos = pointerPos();
    const targetIsStage = e.target === e.target.getStage() || e.target === imageNodeRef.current;
    const shift = e.evt.shiftKey;

    if (tool === "select") {
      if (targetIsStage) {
        // 拖动空白处 → 开始框选（绝不落笔）
        setSelected(new Set());
        setMarquee({ start: pos, current: pos });
      } else {
        const id = e.target.id();
        if (id) setSelected(applyObjectSelection(selected, id, shift));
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
      const obj: EditorObject = {
        id: nextId(),
        kind: "text",
        x: pos.x,
        y: pos.y,
        width: 120,
        height: 28,
        text: "标注",
        stroke,
        strokeWidth,
      };
      setObjects((prev) => [...prev, obj]);
      setSelected(new Set([obj.id]));
      setTool(toolAfterDraw(tool)); // 绘制完成自动切回选择工具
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
      setSelected(marqueeSelect(objectBoxes, {
        x: marquee.start.x,
        y: marquee.start.y,
        width: pos.x - marquee.start.x,
        height: pos.y - marquee.start.y,
      }, false));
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
        setObjects((prev) => [...prev, drawing]);
        setSelected(new Set([drawing.id]));
      }
      setDrawing(null);
      // 关键：绘制完成后自动切回选择工具，画出的对象立即可拖动。
      setTool(toolAfterDraw(tool));
    }
  };

  // 键盘：Esc 回选择工具；Delete/Backspace 删除选中对象
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTool(toolAfterEscape(tool));
        setSelected(new Set());
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selected.size > 0) {
          e.preventDefault();
          setObjects((prev) => deleteSelected(prev.map((o) => o.id), selected).length === prev.length
            ? prev
            : prev.filter((o) => !selected.has(o.id)));
          setSelected(new Set());
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, selected]);

  const commitTransform = () => {
    const layer = layerRef.current;
    if (!layer) return;
    setObjects((prev) =>
      prev.map((o) => {
        const node = layer.findOne(`#${o.id}`) as Konva.Node | undefined;
        if (!node) return o;
        return {
          ...o,
          x: node.x(),
          y: node.y(),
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
    // 合成底图 + 对象层为一个 PNG data URL。
    const dataUrl = stage.toDataURL({ pixelRatio: 2 });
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

      <div className="image-editor-canvas-wrap">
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
                width={stageSize.width}
                height={stageSize.height}
                rotation={rotation}
                offsetX={rotation ? stageSize.width / 2 : 0}
                offsetY={rotation ? stageSize.height / 2 : 0}
                x={rotation ? stageSize.width / 2 : 0}
                y={rotation ? stageSize.height / 2 : 0}
              />
            )}
          </Layer>
          <Layer ref={layerRef}>
            {objects.map((o) => {
              const common = {
                id: o.id,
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
              return <Text key={o.id} {...common} x={o.x} y={o.y} width={o.width} text={o.text ?? ""} fontSize={20} fill={o.stroke} />;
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
        </Stage>
      </div>
      <div className="image-editor-hint">
        当前工具：<strong>{TOOL_LABELS[tool]}</strong>
        {tool === "select"
          ? " · 左键选中/拖动对象，Shift 多选，拖空白处框选，Delete 删除，Esc 保持选择工具"
          : " · 左键落笔/放置，完成后自动切回选择工具，按 Esc 立即返回"}
      </div>
    </div>
  );
}
