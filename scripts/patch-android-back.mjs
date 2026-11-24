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
 * 重要：`src-tauri/gen/` 被 .gitignore 忽略，MainActivity.kt 不在版本库里。
 * 本脚本同时写入 gen/ 与实际打包目录，换机或重新 `tauri android init` 后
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

import android.os.Bundle
import android.view.KeyEvent
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

/**
 * v1.3.0：系统返回键退回上一级，而不是直接退出到桌面。
 * 前端按「弹层 → 设置/关于 → 回收站/分类 → 编辑器 → 列表」逐级弹栈，
 * 到最顶层后返回 false，此处才回到桌面。
 *
 * 不用 OnBackPressedDispatcher：Tauri 插件会注册更高优先级的返回回调，
 * 实测该回调收不到事件（__floralBack 调用次数为 0）。dispatchKeyEvent
 * 是 Activity 最上游入口，先于所有返回回调，这里直接消费 KEYCODE_BACK。
 * 软键盘弹出时系统会把 BACK 先交给输入法，Activity 收不到，行为不受影响。
 *
 * v1.3.1：顶层不再 finish()（会销毁 Activity，快速重进时 Tauri runtime
 * 重复初始化导致首次闪退），改为 moveTaskToBack(true) 把整个任务切后台。
 *
 * 本文件由 scripts/patch-android-back.mjs 生成，请勿只在编辑器里手改。
 */
class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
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
    moveTaskToBack(true)
  }

  override fun onDestroy() {
    super.onDestroy()
    appWebView = null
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
