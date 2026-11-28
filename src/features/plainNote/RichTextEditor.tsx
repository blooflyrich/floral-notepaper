import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { convertFileSrc } from "@tauri-apps/api/core";
import { toDisplayHtml, toStoredHtml } from "./html";
import { waitForImageReady } from "./imageDecodeCache";
import "./RichTextEditor.css";

export interface RichTextEditorHandle {
  /** 在当前光标处插入一段 HTML（图片 / 录音），自动转换为可显示的 asset URL。 */
  insertHtml: (fragment: string) => void;
  focus: () => void;
  undo: () => boolean;
  redo: () => boolean;
}

const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/svg+xml",
]);

function extractImageFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];
  const files: File[] = [];
  for (let i = 0; i < dataTransfer.items.length; i += 1) {
    const item = dataTransfer.items[i];
    if (item.kind === "file" && IMAGE_MIME_TYPES.has(item.type)) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

function isEmptyTextNode(node: Node): boolean {
  return node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").replace(/\u200B/g, "") === "";
}

function lastMeaningfulDescendant(node: Node): Node | null {
  if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "IMG") {
    return node;
  }
  let cur = node.lastChild;
  let skippedBr = false;
  while (cur) {
    if (isEmptyTextNode(cur)) {
      cur = cur.previousSibling;
      continue;
    }
    if (!skippedBr && cur.nodeType === Node.ELEMENT_NODE && (cur as Element).tagName === "BR") {
      skippedBr = true;
      cur = cur.previousSibling;
      continue;
    }
    return lastMeaningfulDescendant(cur);
  }
  return null;
}

function firstMeaningfulDescendant(node: Node): Node | null {
  if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "IMG") {
    return node;
  }
  let cur = node.firstChild;
  let skippedBr = false;
  while (cur) {
    if (isEmptyTextNode(cur)) {
      cur = cur.nextSibling;
      continue;
    }
    if (!skippedBr && cur.nodeType === Node.ELEMENT_NODE && (cur as Element).tagName === "BR") {
      skippedBr = true;
      cur = cur.nextSibling;
      continue;
    }
    return firstMeaningfulDescendant(cur);
  }
  return null;
}

/**
 * 解决 contentEditable 在「图片下方还有文字」时，光标停在文字行首按 Backspace
 * 或图片前按 Delete 无法删除相邻 `<img>` 的浏览器原生缺陷。
 */
function findAdjacentImageForDeletion(
  root: HTMLElement,
  range: Range,
  direction: "backward" | "forward",
): HTMLImageElement | null {
  if (!range.collapsed) return null;
  let container: Node = range.startContainer;
  let offset = range.startOffset;

  if (direction === "backward") {
    if (container.nodeType === Node.TEXT_NODE) {
      const before = (container.textContent ?? "").slice(0, offset).replace(/\u200B/g, "");
      if (before.length > 0) return null;
      const parent = container.parentNode;
      if (!parent) return null;
      offset = Array.prototype.indexOf.call(parent.childNodes, container);
      container = parent;
    }

    let curNode: Node = container;
    let curOffset = offset;
    while (curNode && root.contains(curNode)) {
      // 检查 curNode 内 curOffset 之前的兄弟节点（跳过空文本和单个分隔 <br>）
      let idx = curOffset - 1;
      let skippedBr = false;
      while (idx >= 0) {
        const prev = curNode.childNodes[idx];
        if (!prev || isEmptyTextNode(prev)) {
          idx -= 1;
          continue;
        }
        if (!skippedBr && prev.nodeType === Node.ELEMENT_NODE && (prev as Element).tagName === "BR") {
          skippedBr = true;
          idx -= 1;
          continue;
        }
        const leaf = lastMeaningfulDescendant(prev);
        if (leaf && leaf.nodeType === Node.ELEMENT_NODE && (leaf as Element).tagName === "IMG") {
          return leaf as HTMLImageElement;
        }
        return null;
      }
      if (curNode === root) return null;
      const parent = curNode.parentNode;
      if (!parent) return null;
      curOffset = Array.prototype.indexOf.call(parent.childNodes, curNode);
      curNode = parent;
    }
    return null;
  }

  // direction === "forward" (Delete 键)
  if (container.nodeType === Node.TEXT_NODE) {
    const after = (container.textContent ?? "").slice(offset).replace(/\u200B/g, "");
    if (after.length > 0) return null;
    const parent = container.parentNode;
    if (!parent) return null;
    offset = Array.prototype.indexOf.call(parent.childNodes, container) + 1;
    container = parent;
  }

  let curNode: Node = container;
  let curOffset = offset;
  while (curNode && root.contains(curNode)) {
    let idx = curOffset;
    let skippedBr = false;
    while (idx < curNode.childNodes.length) {
      const next = curNode.childNodes[idx];
      if (!next || isEmptyTextNode(next)) {
        idx += 1;
        continue;
      }
      if (!skippedBr && next.nodeType === Node.ELEMENT_NODE && (next as Element).tagName === "BR") {
        skippedBr = true;
        idx += 1;
        continue;
      }
      const leaf = firstMeaningfulDescendant(next);
      if (leaf && leaf.nodeType === Node.ELEMENT_NODE && (leaf as Element).tagName === "IMG") {
        return leaf as HTMLImageElement;
      }
      return null;
    }
    if (curNode === root) return null;
    const parent = curNode.parentNode;
    if (!parent) return null;
    curOffset = Array.prototype.indexOf.call(parent.childNodes, curNode) + 1;
    curNode = parent;
  }
  return null;
}

interface RichTextEditorProps {
  /** 存储态 HTML（相对路径引用），由父组件负责自动保存。 */
  content: string;
  onChange: (storedHtml: string) => void;
  imageBaseDir?: string;
  fontSize?: number;
  disabled?: boolean;
  onImageClick?: (storedSrc: string) => void;
  /** 粘贴或拖入图片文件时交由外部落盘为独立图片，避免把巨型 base64 塞进正文。 */
  onPasteFiles?: (files: File[]) => void;
  /** 正文写入 DOM 完成首帧后触发，用于撤掉切换遮罩（不再等大图解码）。 */
  onContentReady?: () => void;
  placeholder?: string;
}

/**
 * 「普通笔记」的记事本式编辑器：contenteditable，图片/录音直接内联显示，
 * 用户看不到 `![](images/...)` 这类源码。正文仍以 HTML 片段字符串保存，
 * 对同步层就是一段普通文本，content_hash / 状态表完全不用改。
 *
 * v1.3.9 图片交互升级：
 * - 单击图片选中并弹出独立悬浮操作栏（编辑标注 / 删除），不污染正文 HTML；
 * - 双击图片直接进入图片编辑器；
 * - 选中状态下按 Backspace / Delete，或在图片下方行首按 Backspace、图片前按 Delete，
 *   均能稳定删除该图片，解决「下方还有文字时无法删图」的问题。
 */
export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    {
      content,
      onChange,
      imageBaseDir,
      fontSize = 14,
      disabled,
      onImageClick,
      onPasteFiles,
      onContentReady,
      placeholder,
    },
    ref,
  ) {
    const divRef = useRef<HTMLDivElement>(null);
    const lastEmitted = useRef<{ stored: string; base?: string } | null>(null);
    const contentReadyRef = useRef(onContentReady);
    contentReadyRef.current = onContentReady;

    const selectedImgRef = useRef<HTMLImageElement | null>(null);
    const [selectedImgOverlay, setSelectedImgOverlay] = useState<{
      src: string;
      top: number;
      left: number;
    } | null>(null);

    const clearSelectedImage = useCallback(() => {
      if (selectedImgRef.current) {
        selectedImgRef.current.classList.remove("floral-rich-img-selected");
        selectedImgRef.current = null;
      }
      setSelectedImgOverlay(null);
    }, []);

    const positionToolbarForImg = useCallback((img: HTMLImageElement) => {
      if (!img.isConnected) {
        clearSelectedImage();
        return;
      }
      const rect = img.getBoundingClientRect();
      // 若图片已滚出视口，收起悬浮条避免浮在无关区域
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setSelectedImgOverlay(null);
        return;
      }
      const stored = img.getAttribute("data-floral-src") ?? img.getAttribute("src") ?? "";
      const barWidth = 156;
      const top = Math.max(12, Math.min(window.innerHeight - 48, rect.top + 8));
      const left = Math.max(12, Math.min(window.innerWidth - barWidth - 12, rect.right - barWidth - 8));
      setSelectedImgOverlay({ src: stored, top, left });
    }, [clearSelectedImage]);

    const selectImageElement = useCallback(
      (img: HTMLImageElement) => {
        if (selectedImgRef.current && selectedImgRef.current !== img) {
          selectedImgRef.current.classList.remove("floral-rich-img-selected");
        }
        selectedImgRef.current = img;
        img.classList.add("floral-rich-img-selected");
        positionToolbarForImg(img);
      },
      [positionToolbarForImg],
    );

    const readBack = useCallback(() => {
      const el = divRef.current;
      if (!el) return;
      let stored = toStoredHtml(el.innerHTML);
      if (/^(?:<p><br><\/p>|<div><br><\/div>|<br>)$/i.test(stored.trim())) {
        stored = "";
      }
      lastEmitted.current = { stored, base: imageBaseDir };
      onChange(stored);
    }, [imageBaseDir, onChange]);

    const removeImageElement = useCallback(
      (img: HTMLImageElement) => {
        if (!img.isConnected) return;
        const parent = img.parentElement;
        img.remove();
        // 若删完图片后父级块元素完全为空且不是根容器，移除空残留防止多余空行卡光标
        if (
          parent &&
          parent !== divRef.current &&
          parent.childNodes.length === 0 &&
          (parent.tagName === "DIV" || parent.tagName === "P")
        ) {
          parent.remove();
        }
        clearSelectedImage();
        readBack();
      },
      [clearSelectedImage, readBack],
    );

    useEffect(() => {
      if (!selectedImgOverlay) return;
      const syncPosition = () => {
        if (selectedImgRef.current) {
          positionToolbarForImg(selectedImgRef.current);
        }
      };
      const handleGlobalPointerDown = (event: globalThis.MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target === selectedImgRef.current) return;
        if (target.closest(".floral-rich-img-toolbar")) return;
        clearSelectedImage();
      };
      window.addEventListener("scroll", syncPosition, true);
      window.addEventListener("resize", syncPosition);
      document.addEventListener("mousedown", handleGlobalPointerDown);
      return () => {
        window.removeEventListener("scroll", syncPosition, true);
        window.removeEventListener("resize", syncPosition);
        document.removeEventListener("mousedown", handleGlobalPointerDown);
      };
    }, [selectedImgOverlay, positionToolbarForImg, clearSelectedImage]);

    useLayoutEffect(() => {
      const el = divRef.current;
      if (!el) return;
      if (
        lastEmitted.current?.stored === content &&
        lastEmitted.current?.base === imageBaseDir
      ) {
        return;
      }
      clearSelectedImage();
      // v1.3.1：用 layout effect 保证浏览器首帧绘制前正文已经写进 DOM，
      // 否则 Android WebView 会先合成一个空白/旧帧，表现为切换笔记时闪现上一篇。
      el.innerHTML = toDisplayHtml(content, imageBaseDir, convertFileSrc);
      lastEmitted.current = null;

      // v1.3.4：正文（文字）写入后首帧就通知撤挡板，不再让整屏为一张大图陪等。
      // 图片改为「骨架占位 → 位图就绪淡入」的独立异步任务，不阻塞 onContentReady。
      // style 属性在 html.ts 白名单外，toStoredHtml() 会剥掉，绝不污染同步正文。
      const images = Array.from(el.querySelectorAll("img"));
      let cancelled = false;
      for (const img of images) {
        img.decoding = "sync";
        img.loading = "eager";
        if (img.complete && img.naturalWidth > 0) continue; // 已缓存，直接可见
        img.style.opacity = "0";
        img.style.minHeight = "96px";
        img.style.background = "rgba(90,125,90,0.06)";
        img.style.transition = "opacity 120ms ease-out";
        void waitForImageReady(img).then(() => {
          if (!cancelled && img.isConnected) img.style.opacity = "1";
        });
      }
      requestAnimationFrame(() => {
        if (!cancelled) contentReadyRef.current?.();
      });
      return () => {
        cancelled = true;
      };
    }, [content, imageBaseDir, clearSelectedImage]);

    useImperativeHandle(
      ref,
      () => ({
        insertHtml(fragment: string) {
          const el = divRef.current;
          if (!el || disabled) return;
          clearSelectedImage();
          el.focus();
          const display = toDisplayHtml(fragment, imageBaseDir, convertFileSrc);
          let inserted = false;
          try {
            inserted = document.execCommand("insertHTML", false, display);
          } catch {
            inserted = false;
          }
          if (!inserted) {
            // Android WebView 的 execCommand 可能不可用，回退到末尾追加。
            el.innerHTML = (el.innerHTML || "") + display;
          }
          readBack();
        },
        focus() {
          divRef.current?.focus();
        },
        undo() {
          const el = divRef.current;
          if (!el || disabled) return false;
          clearSelectedImage();
          el.focus();
          let ok = false;
          try {
            ok = document.execCommand("undo");
          } catch {
            ok = false;
          }
          if (ok) readBack();
          return ok;
        },
        redo() {
          const el = divRef.current;
          if (!el || disabled) return false;
          clearSelectedImage();
          el.focus();
          let ok = false;
          try {
            ok = document.execCommand("redo");
          } catch {
            ok = false;
          }
          if (ok) readBack();
          return ok;
        },
      }),
      [imageBaseDir, disabled, clearSelectedImage, readBack],
    );

    return (
      <>
        <div
          ref={divRef}
          className="floral-rich-editor"
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck={false}
          data-placeholder={placeholder}
          style={{ fontSize: `${fontSize}px` }}
          onInput={() => {
            if (selectedImgRef.current && !selectedImgRef.current.isConnected) {
              clearSelectedImage();
            }
            readBack();
          }}
          onBlur={readBack}
          onKeyDown={(event) => {
            if (disabled) return;
            if (event.key === "Escape" && selectedImgRef.current) {
              event.preventDefault();
              clearSelectedImage();
              return;
            }
            if (event.key === "Backspace" || event.key === "Delete") {
              if (selectedImgRef.current && selectedImgRef.current.isConnected) {
                event.preventDefault();
                removeImageElement(selectedImgRef.current);
                return;
              }
              const root = divRef.current;
              const sel = window.getSelection();
              if (root && sel && sel.rangeCount > 0) {
                const range = sel.getRangeAt(0);
                const adjacentImg = findAdjacentImageForDeletion(
                  root,
                  range,
                  event.key === "Backspace" ? "backward" : "forward",
                );
                if (adjacentImg) {
                  event.preventDefault();
                  removeImageElement(adjacentImg);
                  return;
                }
              }
            }
          }}
          onClick={(event) => {
            const target = event.target as HTMLElement | null;
            if (target?.tagName?.toLowerCase() === "img") {
              event.stopPropagation();
              selectImageElement(target as HTMLImageElement);
              return;
            }
            if (selectedImgRef.current) {
              clearSelectedImage();
            }
          }}
          onDoubleClick={(event) => {
            const target = event.target as HTMLElement | null;
            if (target?.tagName?.toLowerCase() !== "img" || !onImageClick) return;
            const stored =
              target.getAttribute("data-floral-src") ?? target.getAttribute("src") ?? "";
            clearSelectedImage();
            if (stored) onImageClick(stored);
          }}
          onPaste={(event) => {
            if (disabled) return;
            const imageFiles = extractImageFiles(event.clipboardData);
            if (imageFiles.length > 0 && onPasteFiles) {
              event.preventDefault();
              onPasteFiles(imageFiles);
              return;
            }
            const html = event.clipboardData.getData("text/html");
            if (!html) return;
            event.preventDefault();
            const text = event.clipboardData.getData("text/plain");
            try {
              document.execCommand("insertText", false, text);
            } catch {
              const el = divRef.current;
              if (el) el.textContent = (el.textContent ?? "") + text;
            }
            readBack();
          }}
          onDragOver={(event) => {
            if (disabled || !onPasteFiles) return;
            const hasImage = Array.from(event.dataTransfer.items).some(
              (item) => item.kind === "file" && IMAGE_MIME_TYPES.has(item.type),
            );
            if (hasImage) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (disabled || !onPasteFiles) return;
            const imageFiles = extractImageFiles(event.dataTransfer);
            if (imageFiles.length > 0) {
              onPasteFiles(imageFiles);
            }
          }}
        />
        {selectedImgOverlay
          ? createPortal(
              <div
                className="floral-rich-img-toolbar"
                style={{ top: `${selectedImgOverlay.top}px`, left: `${selectedImgOverlay.left}px` }}
                onMouseDown={(e) => e.preventDefault()}
              >
                {onImageClick ? (
                  <button
                    type="button"
                    onClick={() => {
                      const src = selectedImgOverlay.src;
                      clearSelectedImage();
                      if (src) onImageClick(src);
                    }}
                    title="编辑或标注图片"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                    </svg>
                    <span>编辑标注</span>
                  </button>
                ) : null}
                {!disabled ? (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      if (selectedImgRef.current) {
                        removeImageElement(selectedImgRef.current);
                      }
                    }}
                    title="删除此图片（Backspace / Delete）"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6M14 11v6" />
                    </svg>
                    <span>删除</span>
                  </button>
                ) : null}
              </div>,
              document.body,
            )
          : null}
      </>
    );
  },
);
