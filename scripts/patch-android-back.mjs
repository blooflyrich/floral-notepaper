#!/usr/bin/env node
/**
 * Android 原生胶水补丁（v1.3.0 返回栈 / v1.3.2 原生帧挡板 / v1.4.1 常驻速记悬浮球 + 拖拽删除 + 全路径返回拦截）。
 *
 * 重要：src-tauri/gen/ 被 .gitignore 忽略，MainActivity.kt 与 FloatingBubbleService.kt
 * 不在版本库里。本脚本同时写入 gen/ 与实际打包目录，换机或重新 tauri android init 后
 * 必须重跑，否则返回键、帧挡板与速记悬浮球会静默丢失。
 *
 * 用法：FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/patch-android-back.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = process.env.FLORAL_ANDROID_BUILD_DIR || "E:/android-build";
const pkgDir = "app/src/main/java/com/floral_notepaper/app";

const mainActivityKotlin = `package com.floral_notepaper.app

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import java.lang.ref.WeakReference

/**
 * JS -> Kotlin 帧挡板桥。必须是 public 顶层类：WebView.addJavascriptInterface 靠反射找方法。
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

  /** v1.3.4：前端确认正文完成首帧后主动撤掉挡板（不再等大图解码）。 */
  @JavascriptInterface
  fun release() {
    Log.i(MainActivity.TAG, "release from js")
    onRelease()
  }
}

/**
 * v1.4.1：JS -> Kotlin 速记悬浮球桥。
 * 支持开关、权限引导、编辑完成后一键「收起为悬浮球」、读取待打开速记请求。
 */
class FloatingBubbleBridge(
  private val activity: MainActivity,
) {
  @JavascriptInterface
  fun isSupported(): Boolean = true

  @JavascriptInterface
  fun hasPermission(): Boolean = FloatingBubbleService.canDrawOverlays(activity)

  @JavascriptInterface
  fun isEnabled(): Boolean = FloatingBubbleService.isEnabled(activity)

  @JavascriptInterface
  fun setEnabled(enabled: Boolean): Boolean {
    return activity.handleFloatingToggle(enabled)
  }

  @JavascriptInterface
  fun requestPermission() {
    activity.openOverlayPermissionSettings(autoEnableAfterGrant = true)
  }

  /** 编辑完成后点击「收起悬浮球」：立刻显现悬浮球并将花笺无缝切回后台，零消失真空期。 */
  @JavascriptInterface
  fun collapseToBubble(): Boolean {
    return activity.collapseToFloatingBubble()
  }

  @JavascriptInterface
  fun takePendingQuickNotes(): String {
    return FloatingBubbleStore.takePendingJson(activity)
  }
}

/**
 * v1.3.0 返回栈 + v1.3.1 moveTaskToBack + v1.3.2 FrameGuard + v1.4.1 常驻速记悬浮球宿主。
 * 本文件由 scripts/patch-android-back.mjs 生成，请勿只在编辑器里手改。
 */
class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null
  private var frameGuard: View? = null
  private val ui = Handler(Looper.getMainLooper())
  private var safetyHide: Runnable? = null

  @Volatile
  private var guardColorHex = "#f6f3ec"
  @Volatile
  private var holdingForContent = false
  @Volatile
  private var pendingEnableOverlay = false
  @Volatile
  private var lastBackHandledMs = 0L

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeInstance = WeakReference(this)
    installFrameGuard()
    installBackDispatcherGuard()
    // 打开软件时自动重新激活悬浮球（即便此前曾通过拖动删除临时关闭）
    reactivateFloatingBubbleIfEnabled(showImmediately = false)
  }

  /**
   * v1.4.1：同时在 OnBackPressedDispatcher 与 dispatchKeyEvent 两条路径拦截返回，
   * 兼容 Android 13+/Flyme 全屏侧滑手势与物理返回键，防止在笔记页面直接退出 App。
   */
  private fun installBackDispatcherGuard() {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        handleSystemBack("dispatcher")
      }
    })
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    // 通过悬浮球或桌面图标重新打开花笺：立即隐藏悬浮球避免遮挡编辑器，并派发速记请求
    FloatingBubbleService.setBubbleVisible(false)
    dispatchPendingQuickNotesToJs()
  }

  private fun installFrameGuard() {
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    val guard = View(this)
    guard.contentDescription = "floral-frame-guard"
    guard.setBackgroundColor(Color.parseColor(guardColorHex))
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
      webView.addJavascriptInterface(
        FloatingBubbleBridge(this),
        "FloralFloating",
      )
    } catch (error: Throwable) {
      Log.w(TAG, "addJavascriptInterface failed", error)
    }
  }

  private fun reactivateFloatingBubbleIfEnabled(showImmediately: Boolean) {
    FloatingBubbleStore.setTemporarilyDismissed(this, false)
    if (FloatingBubbleService.isEnabled(this) && FloatingBubbleService.canDrawOverlays(this)) {
      FloatingBubbleService.start(this, showBubble = showImmediately)
    }
  }

  fun handleFloatingToggle(enabled: Boolean): Boolean {
    if (!enabled) {
      pendingEnableOverlay = false
      FloatingBubbleService.setEnabledPref(this, false)
      FloatingBubbleStore.setTemporarilyDismissed(this, false)
      FloatingBubbleService.stop(this)
      notifyFloatingStateChanged()
      return false
    }
    if (!FloatingBubbleService.canDrawOverlays(this)) {
      openOverlayPermissionSettings(autoEnableAfterGrant = true)
      return false
    }
    FloatingBubbleService.setEnabledPref(this, true)
    FloatingBubbleStore.setTemporarilyDismissed(this, false)
    // 刚开启开关时立即显示悬浮球让用户直观看到效果
    FloatingBubbleService.start(this, showBubble = true)
    notifyFloatingStateChanged()
    return true
  }

  /**
   * 编辑完笔记后一键恢复为悬浮球：
   * 先同步拉起并显示悬浮球，再把花笺切到后台，彻底消除消失真空期。
   */
  fun collapseToFloatingBubble(): Boolean {
    if (!FloatingBubbleService.canDrawOverlays(this)) {
      openOverlayPermissionSettings(autoEnableAfterGrant = true)
      return false
    }
    FloatingBubbleService.setEnabledPref(this, true)
    FloatingBubbleStore.setTemporarilyDismissed(this, false)
    ui.post {
      if (isFinishing || isDestroyed) return@post
      FloatingBubbleService.start(this, showBubble = true)
      FloatingBubbleService.setBubbleVisible(true)
      goHome()
    }
    return true
  }

  fun openOverlayPermissionSettings(autoEnableAfterGrant: Boolean) {
    pendingEnableOverlay = autoEnableAfterGrant
    ui.post {
      if (isFinishing || isDestroyed) return@post
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:$packageName")
          )
          startActivity(intent)
        }
      } catch (error: Throwable) {
        Log.w(TAG, "open overlay settings failed", error)
      }
    }
  }

  fun notifyFloatingStateChanged() {
    ui.post {
      val view = appWebView ?: return@post
      if (isFinishing || isDestroyed) return@post
      view.evaluateJavascript(
        "(function(){ try { window.dispatchEvent(new Event('floral-floating-changed')); } catch(e){} })()",
        null,
      )
    }
  }

  fun dispatchPendingQuickNotesToJs(): Boolean {
    if (appWebView == null || isFinishing || isDestroyed) return false
    ui.post {
      val current = appWebView ?: return@post
      if (isFinishing || isDestroyed) return@post
      current.evaluateJavascript(
        "(function(){ try { if (window.__floralQuickCapture) { window.__floralQuickCapture(); return true; } } catch(e){} return false; })()",
        null,
      )
    }
    return true
  }

  private fun onFrameGuardCover(paperHex: String?) {
    val value = paperHex?.trim().orEmpty()
    if (value.startsWith("#")) {
      try {
        Color.parseColor(value)
        guardColorHex = value
      } catch (ignored: IllegalArgumentException) {
      }
    }
    holdingForContent = true
    showGuard()
    armSafetyHide(900L)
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

  private fun armSafetyHide(delayMs: Long) {
    ui.post {
      val runnable = Runnable {
        holdingForContent = false
        hideGuard()
      }
      safetyHide = runnable
      ui.postDelayed(runnable, delayMs)
    }
  }

  override fun onPause() {
    showGuard()
    // 离开花笺进入后台或其他应用时，立刻确保常驻悬浮球可见（零消失真空期）
    if (
      FloatingBubbleService.isEnabled(this) &&
      !FloatingBubbleStore.isTemporarilyDismissed(this) &&
      FloatingBubbleService.canDrawOverlays(this)
    ) {
      FloatingBubbleService.start(this, showBubble = true)
      FloatingBubbleService.setBubbleVisible(true)
    }
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    activeInstance = WeakReference(this)
    showGuard()
    hideAfterFrames(4)
    armSafetyHide(900L)
    if (pendingEnableOverlay && FloatingBubbleService.canDrawOverlays(this)) {
      pendingEnableOverlay = false
      FloatingBubbleService.setEnabledPref(this, true)
      FloatingBubbleStore.setTemporarilyDismissed(this, false)
      FloatingBubbleService.start(this, showBubble = true)
      notifyFloatingStateChanged()
    } else {
      // 用户重新打开花笺：若此前拖到底部临时关闭了悬浮球，此时自动重新激活（服务就绪、切出即显示）
      reactivateFloatingBubbleIfEnabled(showImmediately = false)
      FloatingBubbleService.setBubbleVisible(false)
      notifyFloatingStateChanged()
    }
    dispatchPendingQuickNotesToJs()
  }

  private fun handleSystemBack(source: String) {
    val now = SystemClock.uptimeMillis()
    if (now - lastBackHandledMs < 120L) return
    lastBackHandledMs = now

    val view = appWebView
    if (view == null || isFinishing || isDestroyed) {
      goHome()
      return
    }
    view.evaluateJavascript(
      "(function(){ try { return window.__floralBack ? (window.__floralBack() === true) : false; } catch (e) { return false; } })()"
    ) { value ->
      Log.i(TAG, "systemBack source=$source jsResult=$value")
      if (value != "true" && !isFinishing && !isDestroyed) {
        goHome()
      }
    }
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_UP) {
        handleSystemBack("keyEvent")
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  @Deprecated("Fallback for Android devices bypassing OnBackPressedDispatcher")
  @Suppress("DEPRECATION")
  override fun onBackPressed() {
    handleSystemBack("onBackPressed")
  }

  private fun goHome() {
    showGuard()
    if (
      FloatingBubbleService.isEnabled(this) &&
      !FloatingBubbleStore.isTemporarilyDismissed(this) &&
      FloatingBubbleService.canDrawOverlays(this)
    ) {
      FloatingBubbleService.start(this, showBubble = true)
      FloatingBubbleService.setBubbleVisible(true)
    }
    moveTaskToBack(true)
  }

  override fun onDestroy() {
    super.onDestroy()
    if (activeInstance?.get() === this) {
      activeInstance = null
    }
    appWebView = null
    frameGuard = null
  }

  companion object {
    const val TAG = "FloralFrameGuard"
    @Volatile
    private var activeInstance: WeakReference<MainActivity>? = null

    fun notifyFloatingStateIfAlive() {
      activeInstance?.get()?.notifyFloatingStateChanged()
    }

    fun tryDispatchPendingQuickNotes(): Boolean {
      return activeInstance?.get()?.dispatchPendingQuickNotesToJs() == true
    }
  }
}
`;

const floatingServiceKotlin = `package com.floral_notepaper.app

import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.hypot

/**
 * 悬浮球偏好、位置记忆、临时关闭标记与速记打开请求队列。
 */
object FloatingBubbleStore {
  private const val PREFS = "floral_floating_bubble"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_TEMP_DISMISSED = "temp_dismissed"
  private const val KEY_POS_X = "pos_x"
  private const val KEY_POS_Y = "pos_y"
  private const val KEY_PENDING = "pending_quick_notes"

  fun isEnabled(context: Context): Boolean {
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getBoolean(KEY_ENABLED, false)
  }

  fun setEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .apply()
  }

  /** 通过拖动到底部删除区关闭时置 true（不改用户总开关），下次打开花笺自动清除并恢复悬浮球。 */
  fun isTemporarilyDismissed(context: Context): Boolean {
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getBoolean(KEY_TEMP_DISMISSED, false)
  }

  fun setTemporarilyDismissed(context: Context, dismissed: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_TEMP_DISMISSED, dismissed)
      .apply()
  }

  fun loadPosition(context: Context, defaultX: Int, defaultY: Int): Pair<Int, Int> {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return Pair(sp.getInt(KEY_POS_X, defaultX), sp.getInt(KEY_POS_Y, defaultY))
  }

  fun savePosition(context: Context, x: Int, y: Int) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putInt(KEY_POS_X, x)
      .putInt(KEY_POS_Y, y)
      .apply()
  }

  @Synchronized
  fun enqueueOpenQuickEditor(context: Context) {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = try {
      JSONArray(sp.getString(KEY_PENDING, "[]") ?: "[]")
    } catch (_: Throwable) {
      JSONArray()
    }
    // 合并连续多次点击，避免重复建多条空白笔记
    if (arr.length() == 0) {
      val item = JSONObject()
      item.put("text", "")
      item.put("openEditor", true)
      item.put("createdAt", System.currentTimeMillis())
      arr.put(item)
      sp.edit().putString(KEY_PENDING, arr.toString()).apply()
    }
  }

  @Synchronized
  fun takePendingJson(context: Context): String {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val raw = sp.getString(KEY_PENDING, "[]") ?: "[]"
    if (raw != "[]") {
      sp.edit().putString(KEY_PENDING, "[]").apply()
    }
    return raw
  }
}

/**
 * 自绘竹青圆形速记悬浮球（参考 EasyFloat / 闪念胶囊极简风格，零外部资源依赖）。
 */
private class BubbleButtonView(context: Context) : View(context) {
  private val dp = context.resources.displayMetrics.density
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.parseColor("#F6F3EC")
    style = Paint.Style.STROKE
    strokeWidth = 2.0f * dp
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val penPath = Path()

  init {
    val bg = GradientDrawable(
      GradientDrawable.Orientation.TL_BR,
      intArrayOf(Color.parseColor("#2D5A3D"), Color.parseColor("#3E7B54"))
    )
    bg.shape = GradientDrawable.OVAL
    bg.setStroke((1.5f * dp).toInt().coerceAtLeast(1), Color.parseColor("#E8F0EB"))
    background = bg
    elevation = 6f * dp
    contentDescription = "花笺速记悬浮球"
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val cx = width / 2f
    val cy = height / 2f
    val r = width * 0.23f
    penPath.reset()
    penPath.moveTo(cx - r * 0.75f, cy + r * 0.75f)
    penPath.lineTo(cx - r * 0.55f, cy + r * 0.15f)
    penPath.lineTo(cx + r * 0.45f, cy - r * 0.85f)
    penPath.lineTo(cx + r * 0.85f, cy - r * 0.45f)
    penPath.lineTo(cx - r * 0.15f, cy + r * 0.55f)
    penPath.close()
    canvas.drawPath(penPath, strokePaint)
    canvas.drawLine(cx + r * 0.1f, cy + r * 0.85f, cx + r * 0.9f, cy + r * 0.85f, strokePaint)
  }
}

/**
 * 底部圆形拖拽删除区（Chat-Head 风格）：拖拽悬浮球时出现，拖入高亮放大并震动反馈，松手临时关闭悬浮球。
 */
private class TrashDropZoneView(context: Context) : LinearLayout(context) {
  private val dp = context.resources.displayMetrics.density
  private val circleBg = GradientDrawable().apply {
    shape = GradientDrawable.OVAL
    setColor(Color.parseColor("#CC3B2B28"))
    setStroke((1.5f * dp).toInt().coerceAtLeast(1), Color.parseColor("#66FFFFFF"))
  }
  private val circleView: TextView
  private val labelView: TextView
  private var armed = false

  init {
    orientation = VERTICAL
    gravity = Gravity.CENTER_HORIZONTAL
    val circleSize = (56f * dp).toInt()
    circleView = TextView(context).apply {
      text = "×"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
      gravity = Gravity.CENTER
      background = circleBg
      elevation = 8f * dp
    }
    labelView = TextView(context).apply {
      text = "拖到此处关闭悬浮球"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setPadding((10f * dp).toInt(), (3f * dp).toInt(), (10f * dp).toInt(), (3f * dp).toInt())
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#991A1A18"))
        cornerRadius = 99f * dp
      }
    }
    addView(circleView, LayoutParams(circleSize, circleSize))
    addView(
      labelView,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
        topMargin = (8f * dp).toInt()
      }
    )
  }

  fun setArmed(next: Boolean) {
    if (armed == next) return
    armed = next
    if (next) {
      circleBg.setColor(Color.parseColor("#E6D94436"))
      circleView.animate().scaleX(1.22f).scaleY(1.22f).setDuration(140L).start()
      labelView.text = "松手关闭悬浮球"
    } else {
      circleBg.setColor(Color.parseColor("#CC3B2B28"))
      circleView.animate().scaleX(1f).scaleY(1f).setDuration(140L).start()
      labelView.text = "拖到此处关闭悬浮球"
    }
  }
}

/**
 * v1.4.1：Android 常驻速记悬浮球服务。
 *
 * - 常驻前台服务（START_STICKY），切到任意应用零真空期立显；
 * - 单击悬浮球直接唤起花笺完整编辑界面（标题 + 富文本 + 图片 + 录音 + 撤销）；
 * - 编辑界面点「收起悬浮球」一键保存并立刻恢复为悬浮球回到原应用；
 * - 拖拽悬浮球到底部删除区即可随时临时关闭，下次打开花笺自动重新激活。
 */
class FloatingBubbleService : Service() {
  private var windowManager: WindowManager? = null
  private var bubbleView: View? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var trashView: TrashDropZoneView? = null
  private val ui = Handler(Looper.getMainLooper())
  private var idleDimRunnable: Runnable? = null
  private var snapAnimator: ValueAnimator? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    activeService = WeakReference(this)
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    startAsForeground()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      FloatingBubbleStore.setEnabled(this, false)
      FloatingBubbleStore.setTemporarilyDismissed(this, false)
      MainActivity.notifyFloatingStateIfAlive()
      stopSelf()
      return START_NOT_STICKY
    }
    if (!canDrawOverlays(this) || !FloatingBubbleStore.isEnabled(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    val showNow = intent?.getBooleanExtra(EXTRA_SHOW_BUBBLE, true) ?: true
    ensureBubbleCreated(initialVisible = showNow)
    if (showNow) {
      applyBubbleVisibility(true)
    }
    return START_STICKY
  }

  private fun startAsForeground() {
    val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(
        CHANNEL_ID,
        "花笺速记悬浮球",
        NotificationManager.IMPORTANCE_LOW,
      )
      ch.description = "保持花笺速记悬浮球常驻，点击即可打开完整速记编辑"
      ch.setShowBadge(false)
      nm.createNotificationChannel(ch)
    }

    val openIntent = Intent(this, MainActivity::class.java).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    }
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val openPi = PendingIntent.getActivity(this, 1, openIntent, piFlags)

    val stopIntent = Intent(this, FloatingBubbleService::class.java).apply {
      action = ACTION_STOP
    }
    val stopPi = PendingIntent.getService(this, 2, stopIntent, piFlags)

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    @Suppress("DEPRECATION")
    val stopAction = Notification.Action.Builder(
      android.R.drawable.ic_menu_close_clear_cancel,
      "关闭悬浮球",
      stopPi,
    ).build()

    val notification = builder
      .setSmallIcon(android.R.drawable.ic_menu_edit)
      .setContentTitle("花笺速记悬浮球常驻中")
      .setContentText("点击悬浮球速记，拖到底部可临时关闭")
      .setContentIntent(openPi)
      .setOngoing(true)
      .addAction(stopAction)
      .build()

    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (error: Throwable) {
      Log.w(TAG, "startForeground fallback", error)
      try {
        startForeground(NOTIFICATION_ID, notification)
      } catch (_: Throwable) {
      }
    }
  }

  private fun dp(v: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

  private fun overlayWindowType(): Int {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }
  }

  private fun applyBubbleVisibility(visible: Boolean) {
    ui.post {
      val v = bubbleView ?: return@post
      if (visible) {
        v.visibility = View.VISIBLE
        v.alpha = 1f
        scheduleIdleDim()
      } else {
        cancelIdleDim()
        hideTrashZone()
        v.visibility = View.GONE
      }
    }
  }

  private fun ensureBubbleCreated(initialVisible: Boolean) {
    if (bubbleView != null) return
    val wm = windowManager ?: return
    val dm = resources.displayMetrics
    val sizePx = dp(48f)
    val marginPx = dp(10f)
    val defaultX = dm.widthPixels - sizePx - marginPx
    val defaultY = (dm.heightPixels * 0.42f).toInt()
    val (savedX, savedY) = FloatingBubbleStore.loadPosition(this, defaultX, defaultY)

    val params = WindowManager.LayoutParams(
      sizePx,
      sizePx,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = savedX.coerceIn(marginPx, (dm.widthPixels - sizePx - marginPx).coerceAtLeast(marginPx))
      y = savedY.coerceIn(dp(48f), (dm.heightPixels - sizePx - dp(72f)).coerceAtLeast(dp(48f)))
    }

    val bubble = BubbleButtonView(this)
    bubble.visibility = if (initialVisible) View.VISIBLE else View.GONE
    val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
    var downRawX = 0f
    var downRawY = 0f
    var startX = 0
    var startY = 0
    var moved = false
    var inTrashZone = false

    bubble.setOnTouchListener { v, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          snapAnimator?.cancel()
          cancelIdleDim()
          v.alpha = 1f
          v.scaleX = 0.94f
          v.scaleY = 0.94f
          downRawX = event.rawX
          downRawY = event.rawY
          startX = params.x
          startY = params.y
          moved = false
          inTrashZone = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - downRawX).toInt()
          val dy = (event.rawY - downRawY).toInt()
          if (!moved && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
            moved = true
            showTrashZone()
          }
          if (moved) {
            val curDm = resources.displayMetrics
            params.x = (startX + dx).coerceIn(0, (curDm.widthPixels - sizePx).coerceAtLeast(0))
            params.y = (startY + dy).coerceIn(dp(28f), (curDm.heightPixels - sizePx - dp(24f)).coerceAtLeast(dp(28f)))
            try {
              wm.updateViewLayout(v, params)
            } catch (_: Throwable) {
            }
            val nowInTrash = isPointInTrashZone(
              params.x + sizePx / 2f,
              params.y + sizePx / 2f,
              curDm.widthPixels.toFloat(),
              curDm.heightPixels.toFloat(),
            )
            if (nowInTrash != inTrashZone) {
              inTrashZone = nowInTrash
              trashView?.setArmed(nowInTrash)
              if (nowInTrash) {
                v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                v.animate().scaleX(0.82f).scaleY(0.82f).setDuration(120L).start()
              } else {
                v.animate().scaleX(0.94f).scaleY(0.94f).setDuration(120L).start()
              }
            }
          }
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          v.animate().scaleX(1f).scaleY(1f).setDuration(120L).start()
          hideTrashZone()
          if (moved) {
            if (inTrashZone && event.actionMasked == MotionEvent.ACTION_UP) {
              dismissTemporarilyByDrag()
            } else {
              snapToNearestEdge(v, params, sizePx, marginPx)
              scheduleIdleDim()
            }
          } else if (event.actionMasked == MotionEvent.ACTION_UP) {
            openFullQuickEditor()
          }
          true
        }
        else -> false
      }
    }

    try {
      wm.addView(bubble, params)
      bubbleView = bubble
      bubbleParams = params
      if (initialVisible) {
        scheduleIdleDim()
      }
    } catch (error: Throwable) {
      Log.e(TAG, "addView bubble failed", error)
      stopSelf()
    }
  }

  private fun isPointInTrashZone(cx: Float, cy: Float, screenW: Float, screenH: Float): Boolean {
    val targetX = screenW / 2f
    val targetY = screenH - dp(84f)
    return hypot((cx - targetX).toDouble(), (cy - targetY).toDouble()) <= dp(92f).toDouble()
  }

  private fun showTrashZone() {
    if (trashView != null) return
    val wm = windowManager ?: return
    val zone = TrashDropZoneView(this)
    zone.alpha = 0f
    zone.translationY = dp(24f).toFloat()
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
      y = dp(44f)
    }
    try {
      wm.addView(zone, params)
      trashView = zone
      zone.animate().alpha(1f).translationY(0f).setDuration(160L).start()
    } catch (_: Throwable) {
    }
  }

  private fun hideTrashZone() {
    val zone = trashView ?: return
    trashView = null
    try {
      windowManager?.removeView(zone)
    } catch (_: Throwable) {
    }
  }

  /**
   * 拖拽到底部删除区关闭悬浮球：不改用户「速记悬浮球」总开关，仅做本次临时关闭；
   * 下次用户再次打开花笺软件时会自动重新激活悬浮球。
   */
  private fun dismissTemporarilyByDrag() {
    FloatingBubbleStore.setTemporarilyDismissed(this, true)
    Toast.makeText(this, "已关闭悬浮球，下次打开花笺时自动恢复", Toast.LENGTH_SHORT).show()
    stopSelf()
  }

  private fun snapToNearestEdge(
    view: View,
    params: WindowManager.LayoutParams,
    sizePx: Int,
    marginPx: Int,
  ) {
    val wm = windowManager ?: return
    val width = resources.displayMetrics.widthPixels
    val targetX = if (params.x + sizePx / 2 < width / 2) marginPx else (width - sizePx - marginPx).coerceAtLeast(marginPx)
    snapAnimator?.cancel()
    snapAnimator = ValueAnimator.ofInt(params.x, targetX).apply {
      duration = 220L
      interpolator = DecelerateInterpolator()
      addUpdateListener { anim ->
        params.x = anim.animatedValue as Int
        try {
          wm.updateViewLayout(view, params)
        } catch (_: Throwable) {
        }
      }
      start()
    }
    FloatingBubbleStore.savePosition(this, targetX, params.y)
  }

  private fun cancelIdleDim() {
    idleDimRunnable?.let { ui.removeCallbacks(it); idleDimRunnable = null }
  }

  private fun scheduleIdleDim() {
    cancelIdleDim()
    val runnable = Runnable {
      bubbleView?.animate()?.alpha(0.68f)?.setDuration(260L)?.start()
    }
    idleDimRunnable = runnable
    ui.postDelayed(runnable, 3000L)
  }

  /** 单击悬浮球：直接唤起花笺完整笔记编辑界面（标题 + 富文本 + 图片 + 录音 + 一键收起回球）。 */
  private fun openFullQuickEditor() {
    applyBubbleVisibility(false)
    FloatingBubbleStore.enqueueOpenQuickEditor(this)
    val intent = Intent(this, MainActivity::class.java).apply {
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      )
    }
    startActivity(intent)
    MainActivity.tryDispatchPendingQuickNotes()
  }

  override fun onDestroy() {
    if (activeService?.get() === this) {
      activeService = null
    }
    cancelIdleDim()
    snapAnimator?.cancel()
    hideTrashZone()
    bubbleView?.let {
      try {
        windowManager?.removeView(it)
      } catch (_: Throwable) {
      }
    }
    bubbleView = null
    super.onDestroy()
  }

  companion object {
    private const val TAG = "FloralFloatingBubble"
    private const val CHANNEL_ID = "floral_quick_bubble"
    private const val NOTIFICATION_ID = 17322
    private const val ACTION_STOP = "com.floral_notepaper.app.ACTION_STOP_FLOATING"
    private const val EXTRA_SHOW_BUBBLE = "show_bubble"

    @Volatile
    private var activeService: WeakReference<FloatingBubbleService>? = null

    fun canDrawOverlays(context: Context): Boolean {
      return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
    }

    fun isEnabled(context: Context): Boolean = FloatingBubbleStore.isEnabled(context)

    fun setEnabledPref(context: Context, enabled: Boolean) {
      FloatingBubbleStore.setEnabled(context, enabled)
    }

    fun setBubbleVisible(visible: Boolean) {
      activeService?.get()?.applyBubbleVisibility(visible)
    }

    fun start(context: Context, showBubble: Boolean = true) {
      if (!canDrawOverlays(context)) return
      val existing = activeService?.get()
      if (existing != null) {
        existing.applyBubbleVisibility(showBubble)
        return
      }
      val intent = Intent(context, FloatingBubbleService::class.java).apply {
        putExtra(EXTRA_SHOW_BUBBLE, showBubble)
      }
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (error: Throwable) {
        Log.e(TAG, "start FloatingBubbleService failed", error)
      }
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, FloatingBubbleService::class.java))
      } catch (_: Throwable) {
      }
    }
  }
}
`;

const files = [
  { name: "MainActivity.kt", content: mainActivityKotlin },
  { name: "FloatingBubbleService.kt", content: floatingServiceKotlin },
];

const targetRoots = [
  path.join(root, "src-tauri", "gen", "android", pkgDir),
  path.join(buildDir, pkgDir),
];

let written = 0;
for (const dir of targetRoots) {
  if (!fs.existsSync(dir)) {
    console.warn(`[android-back] 目录不存在，跳过: ${dir}`);
    continue;
  }
  for (const file of files) {
    const dest = path.join(dir, file.name);
    fs.writeFileSync(dest, file.content, "utf8");
    console.log(`[android-back] 已写入 ${dest}`);
    written += 1;
  }
}

if (written === 0) {
  console.error("[android-back] 两个目标目录都不存在，请先执行 tauri android init / 准备打包目录");
  process.exit(1);
}
