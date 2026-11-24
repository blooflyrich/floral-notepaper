#!/usr/bin/env node
/**
 * v1.3.0：把 Android 硬件返回键接进前端 UI 栈。
 *
 * 背景：TauriActivity 把 handleBackNavigation 覆写成 false，系统返回键
 * 因此直接 finish() 回桌面。这里用 WryActivity 官方预留的
 * onWebViewCreate(webView) 钩子拿到 WebView，在 MainActivity 的
 * dispatchKeyEvent() 最上游消费 KEYCODE_BACK，执行前端的
 * window.__floralBack()；只有前端明确返回 false（已在最顶层）才真正退出。
 *
 * 实测 OnBackPressedDispatcher 的回调收不到事件（__floralBack 调用次数为 0），
 * 推测 Tauri 插件注册了更高优先级的返回回调，因此改用 dispatchKeyEvent。
 *
 * v1.3.1：顶层返回由 finish() 改为 moveTaskToBack(true)。finish() 会销毁
 * Activity，但 Tauri 的 Rust runtime / Wry WebView 是进程级单例，用户「退出后
 * 迅速再点进 App」时新 Activity 会在旧 WebView 尚未拆干净的情况下重复初始化，
 * 实测第一次必闪退。moveTaskToBack 只把任务切到后台，Activity / WebView /
 * 进程都保留，再点回来走 onResume，不重建也不会闪退；用户观感仍是回桌面。
 *
 * v1.3.2：新增「原生帧挡板」FrameGuard，专治切换笔记瞬间闪现上一篇带图画面。
 * 关键认知：v1.3.1 的 DOM 遮罩、useLayoutEffect、等图片解码都只保证「新帧」
 * 是对的；用户看到的那 1 帧残影是 WebView 在提交新帧之前复用的旧合成帧 /
 * 系统任务快照，DOM 里的任何元素都属于新帧，根本盖不住旧帧。移动端列表页与
 * 笔记页用 display:none 切换，被隐藏的编辑区合成层瓦片里还留着上一篇的大图，
 * 重新显示时也会被复用一帧。
 * 因此改为在 Activity 视图层级里加一层不透明 View（不属于 WebView 合成树），
 * 由 HWUI 绘制在 WebView surface 之上：
 *   - 切笔记前前端调用 FloralFrameGuard.cover(当前主题纸色)，挡板盖住接下来
 *     3 个 VSYNC（足够跨过旧帧），随后自动撤掉，不影响正常操作；
 *   - onPause / goHome 先亮挡板，系统截取的任务快照就是纯色而不是带图笔记；
 *   - onResume 再盖 4 帧，跨过重进时系统呈现的旧快照；
 *   - 600ms 兜底自动撤罩，任何异常都不会把界面永久盖住。
 * 挡板 isClickable=false，不吞触摸事件，用户迅速点进笔记不会被吃掉。
 *
 * 重要：src-tauri/gen/ 被 .gitignore 忽略，MainActivity.kt 不在版本库里。
 * 本脚本同时写入 gen/ 与实际打包目录，换机或重新 tauri android init 后
 * 必须重跑，否则返回键逻辑会静默丢失（与 Android 权限补丁同款坑）。
 *
 * 用法：FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/patch-android-back.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = process.env.FLORAL_ANDROID_BUILD_DIR || "E:/android-build";
const relative = "app/src/main/java/com/floral_notepaper/app/MainActivity.kt";

const kotlin = `package com.floral_notepaper.app

import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.enableEdgeToEdge

/**
 * JS -> Kotlin 桥。必须是 public 顶层类：WebView.addJavascriptInterface 靠反射
 * 找带 @JavascriptInterface 的 public 方法，private 内部类可能被拒绝。
 * 方法运行在 WebView 的 JavaBridge 线程，所有 View 操作都 post 回主线程。
 */
class FrameGuardBridge(
  private val onCover: (String?) -> Unit,
  private val onRelease: () -> Unit,
) {
  @JavascriptInterface
  fun cover(paperHex: String?) {
    Log.i(MainActivity.TAG, "cover from js")
    onCover(paperHex)
  }

  /** v1.3.3：前端确认正文与图片都已解码可绘制后，主动撤掉挡板。 */
  @JavascriptInterface
  fun release() {
    Log.i(MainActivity.TAG, "release from js")
    onRelease()
  }
}

/**
 * v1.3.0：系统返回键退回上一级，而不是直接退出到桌面。
 * 前端按「弹层 -> 设置/关于 -> 回收站/分类 -> 编辑器 -> 列表」逐级弹栈，
 * 到最顶层后返回 false，此处才回到桌面。
 *
 * 不用 OnBackPressedDispatcher：Tauri 插件会注册更高优先级的返回回调，
 * 实测该回调收不到事件（__floralBack 调用次数为 0）。dispatchKeyEvent
 * 是 Activity 最上游入口，先于所有返回回调，这里直接消费 KEYCODE_BACK。
 * 软键盘弹出时系统会把 BACK 先交给输入法，Activity 收不到，行为不受影响。
 *
 * v1.3.1：顶层不再 finish()，改为 moveTaskToBack(true) 把整个任务切后台，
 * 避免快速重进时 Tauri runtime 重复初始化导致首次闪退。
 *
 * v1.3.2：FrameGuard 原生不透明挡板，覆盖 WebView 旧合成帧 / 任务快照。
 * DOM 遮罩只能保证新帧，盖不住合成器复用的旧帧，两者必须分层处理。
 *
 * 本文件由 scripts/patch-android-back.mjs 生成，请勿只在编辑器里手改。
 */
class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null
  private var frameGuard: View? = null
  private val ui = Handler(Looper.getMainLooper())
  private var safetyHide: Runnable? = null

  @Volatile
  private var guardColorHex = "#f6f3ec"
  /** 切笔记期间挡板由前端 release() 收口，VSYNC 回调与 onResume 不得提前撤。 */
  @Volatile
  private var holdingForContent = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    installFrameGuard()
  }

  /** 挡板挂在 Activity 内容视图里，由 HWUI 画在 WebView surface 之上。 */
  private fun installFrameGuard() {
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    val guard = View(this)
    guard.contentDescription = "floral-frame-guard"
    guard.setBackgroundColor(Color.parseColor(guardColorHex))
    // 不吞触摸：挡板亮着的几十毫秒里用户仍然能立刻点进下一条笔记。
    guard.isClickable = false
    guard.isFocusable = false
    guard.visibility = View.GONE
    content.addView(
      guard,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    )
    frameGuard = guard
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    try {
      webView.addJavascriptInterface(
        FrameGuardBridge(::onFrameGuardCover, ::onFrameGuardRelease),
        "FloralFrameGuard",
      )
    } catch (error: Throwable) {
      // 桥不可用时前端 cover() 自动降级为空操作，DOM 遮罩仍然生效。
      Log.w(TAG, "addJavascriptInterface failed", error)
    }
  }

  /** 前端切笔记前调用：同步当前主题纸色，并保持挡板直到正文图片就绪。 */
  private fun onFrameGuardCover(paperHex: String?) {
    val value = paperHex?.trim().orEmpty()
    if (value.startsWith("#")) {
      try {
        Color.parseColor(value)
        guardColorHex = value
      } catch (ignored: IllegalArgumentException) {
        // 非法色值沿用上一次的纸色
      }
    }
    // v1.3.3：以前只盖 4 帧就撤，但 2495px 大图的解码往往晚于首帧，
    // 挡板撤掉后图片才冒出来 → 用户看到「图片闪一下 / 明显感知加载」。
    // 现在保持挡板，直到前端 onContentReady 确认图片 decode 完成后 release()。
    holdingForContent = true
    showGuard()
    armSafetyHide(2500L)
  }

  private fun onFrameGuardRelease() {
    holdingForContent = false
    hideGuard()
  }

  private fun applyShowGuard() {
    safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
    val guard = frameGuard ?: return
    guard.setBackgroundColor(Color.parseColor(guardColorHex))
    if (guard.visibility != View.VISIBLE) {
      guard.visibility = View.VISIBLE
      guard.bringToFront()
    }
    guard.invalidate()
    Log.i(TAG, "guard show")
  }

  private fun showGuard() {
    if (Looper.myLooper() == Looper.getMainLooper()) applyShowGuard()
    else ui.postAtFrontOfQueue { applyShowGuard() }
  }

  private fun applyHideGuard() {
    safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
    frameGuard?.visibility = View.GONE
    Log.i(TAG, "guard hide")
  }

  private fun hideGuard() {
    if (Looper.myLooper() == Looper.getMainLooper()) applyHideGuard()
    else ui.postAtFrontOfQueue { applyHideGuard() }
  }

  /** 等 n 个 VSYNC（WebView 已提交新帧）再撤挡板。 */
  private fun hideAfterFrames(frames: Int) {
    ui.post {
      var left = frames
      val choreographer = Choreographer.getInstance()
      val callback = object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
          left -= 1
          if (left > 0) choreographer.postFrameCallback(this)
          else if (!holdingForContent) hideGuard()
        }
      }
      choreographer.postFrameCallback(callback)
    }
  }

  /** 兜底：即使 Choreographer 卡住，挡板也不会永久盖住界面。 */
  private fun armSafetyHide(delayMs: Long) {
    ui.post {
      val runnable = Runnable {
        // 兜底：前端迟迟不 release（异常/解码失败）也不能永久盖住界面。
        holdingForContent = false
        hideGuard()
      }
      safetyHide = runnable
      ui.postDelayed(runnable, delayMs)
    }
  }

  /** 退到后台前先亮挡板，让系统任务快照是纯色而不是带图笔记。 */
  override fun onPause() {
    showGuard()
    super.onPause()
  }

  /** 重进时再盖 4 帧，跨过系统呈现的旧快照 / WebView 旧 front buffer。 */
  override fun onResume() {
    super.onResume()
    showGuard()
    hideAfterFrames(4)      // holdingForContent 时不会提前撤挡板
    armSafetyHide(2500L)    // showGuard 会取消旧兜底，这里必须重新挂上
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_UP) {
        val view = appWebView
        if (view == null || isFinishing || isDestroyed) {
          goHome()
        } else {
          view.evaluateJavascript(
            "(function(){ try { return window.__floralBack ? (window.__floralBack() === true) : false; } catch (e) { return false; } })()"
          ) { value ->
            // evaluateJavascript 的回调是异步的；期间 Activity 可能已切后台或销毁，
            // 再操作窗口会触发 BadToken / native 崩溃，这里必须再校验一次。
            if (value != "true" && !isFinishing && !isDestroyed) {
              goHome()
            }
          }
        }
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  /**
   * 顶层返回：只把任务移到后台，不销毁 Activity。
   * Tauri Android 的 Rust 事件循环 + Wry WebView 是进程级单例；finish() 之后
   * 用户立刻重新点开 App，新 Activity 会在旧 WebView 尚未拆干净时重复初始化，
   * 实测首次必闪退。moveTaskToBack(true) 保留 Activity / WebView / 进程，
   * 再点回来直接 onResume，用户观感仍是「回到桌面」。需要真正退出由系统回收。
   */
  private fun goHome() {
    showGuard()
    moveTaskToBack(true)
  }

  override fun onDestroy() {
    super.onDestroy()
    appWebView = null
    frameGuard = null
  }

  companion object {
    const val TAG = "FloralFrameGuard"
  }
}
`;

const targets = [
  path.join(root, "src-tauri", "gen", "android", relative),
  path.join(buildDir, relative),
];

let written = 0;
for (const target of targets) {
  if (!fs.existsSync(path.dirname(target))) {
    console.warn(`[android-back] 目录不存在，跳过: ${target}`);
    continue;
  }
  fs.writeFileSync(target, kotlin, "utf8");
  console.log(`[android-back] 已写入 ${target}`);
  written += 1;
}

if (written === 0) {
  console.error("[android-back] 两个目标目录都不存在，请先执行 tauri android init / 准备打包目录");
  process.exit(1);
}
