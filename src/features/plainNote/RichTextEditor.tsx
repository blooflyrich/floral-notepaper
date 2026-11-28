import { forwardRef, useLayoutEffect, useImperativeHandle, useRef } from "react";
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
 * 光标保护：输入时只把 DOM 内容写回 React state，不重置 innerHTML；
 * 只有当 content 来自外部（切换笔记、同步写回）或 base 目录变化时才重绘。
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
    // 用 ref 持有回调，避免父组件每次渲染传入新函数导致下面这个 effect 反复重跑。
    const contentReadyRef = useRef(onContentReady);
    contentReadyRef.current = onContentReady;

    useLayoutEffect(() => {
      const el = divRef.current;
      if (!el) return;
      if (
        lastEmitted.current?.stored === content &&
        lastEmitted.current?.base === imageBaseDir
      ) {
        return;
      }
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
    }, [content, imageBaseDir]);

    const readBack = () => {
      const el = divRef.current;
      if (!el) return;
      let stored = toStoredHtml(el.innerHTML);
      if (/^(?:<p><br><\/p>|<div><br><\/div>|<br>)$/i.test(stored.trim())) {
        stored = "";
      }
      lastEmitted.current = { stored, base: imageBaseDir };
      onChange(stored);
    };

    useImperativeHandle(
      ref,
      () => ({
        insertHtml(fragment: string) {
          const el = divRef.current;
          if (!el || disabled) return;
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
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [imageBaseDir, disabled, onChange],
    );

    return (
      <div
        ref={divRef}
        className="floral-rich-editor"
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        data-placeholder={placeholder}
        style={{ fontSize: `${fontSize}px` }}
        onInput={readBack}
        onBlur={readBack}
        onClick={(event) => {
          const target = event.target as HTMLElement | null;
          if (target?.tagName?.toLowerCase() !== "img" || !onImageClick) return;
          const stored = target.getAttribute("data-floral-src") ?? target.getAttribute("src") ?? "";
          if (stored) onImageClick(stored);
        }}
        onPaste={(event) => {
          if (disabled) return;
          // 优先拦截截图 / 复制的图片文件，统一走本地独立文件落盘，绝不直接写入几百 KB base64。
          const imageFiles = extractImageFiles(event.clipboardData);
          if (imageFiles.length > 0 && onPasteFiles) {
            event.preventDefault();
            onPasteFiles(imageFiles);
            return;
          }
          // 粘贴网页富文本时先阻止，交给浏览器插入纯文本，避免把任意 HTML
          // （含 on* 事件、远程追踪图片）直接带进笔记正文。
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
    );
  },
);
