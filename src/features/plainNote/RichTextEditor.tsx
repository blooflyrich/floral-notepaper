import { forwardRef, useLayoutEffect, useImperativeHandle, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { toDisplayHtml, toStoredHtml } from "./html";
import { waitForImageReady } from "./imageDecodeCache";
import "./RichTextEditor.css";

export interface RichTextEditorHandle {
  /** 在当前光标处插入一段 HTML（图片 / 录音），自动转换为可显示的 asset URL。 */
  insertHtml: (fragment: string) => void;
  focus: () => void;
}

interface RichTextEditorProps {
  /** 存储态 HTML（相对路径引用），由父组件负责自动保存。 */
  content: string;
  onChange: (storedHtml: string) => void;
  imageBaseDir?: string;
  fontSize?: number;
  disabled?: boolean;
  onImageClick?: (storedSrc: string) => void;
  /** v1.3.1：正文已写入 DOM 且内联图片解码完成后触发，用于撤掉切换遮罩。 */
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

      // v1.3.3：`load` 事件只代表数据到达，不代表位图已解码/可绘制。大图在
      // load 之后还要几十到几百毫秒才画得出来，过早撤遮罩就会「闪一下」。
      // 改为等 Image.decode() 真正完成（按 src 缓存，二次打开近乎瞬时），
      // 再让合成器提交一帧后通知父组件撤遮罩。
      const images = Array.from(el.querySelectorAll("img"));
      for (const img of images) {
        // DOM property，不写进 innerHTML，因此不会污染存储态/同步正文。
        img.decoding = "sync";
        img.loading = "eager";
      }
      const pending = images.map((img) => waitForImageReady(img));
      let cancelled = false;
      void Promise.all(pending).then(() => {
        if (cancelled) return;
        requestAnimationFrame(() => {
          if (!cancelled) contentReadyRef.current?.();
        });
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
        onDrop={(event) => event.preventDefault()}
      />
    );
  },
);
