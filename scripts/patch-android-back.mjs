#!/usr/bin/env node
/**
 * Android 原生胶水补丁（v1.3.0 返回键 / v1.3.2 原生帧挡板 / v1.4.0 随记随开随走悬浮球）。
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
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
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
 * v1.4.0：JS -> Kotlin 速记悬浮球桥。
 * 复用与 FrameGuardBridge 相同的稳定通道，不增加额外 Rust 命令。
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

  @JavascriptInterface
  fun takePendingQuickNotes(): String {
    return FloatingBubbleStore.takePendingJson(activity)
  }
}

/**
 * v1.3.0 返回栈 + v1.3.1 moveTaskToBack + v1.3.2 FrameGuard + v1.4.0 速记悬浮球宿主。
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

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeInstance = WeakReference(this)
    installFrameGuard()
    // 若用户之前已开启悬浮球且权限仍在，重启 App 时自动恢复悬浮球
    if (FloatingBubbleService.isEnabled(this) && FloatingBubbleService.canDrawOverlays(this)) {
      FloatingBubbleService.start(this)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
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

  fun handleFloatingToggle(enabled: Boolean): Boolean {
    if (!enabled) {
      pendingEnableOverlay = false
      FloatingBubbleService.setEnabledPref(this, false)
      FloatingBubbleService.stop(this)
      notifyFloatingStateChanged()
      return false
    }
    if (!FloatingBubbleService.canDrawOverlays(this)) {
      openOverlayPermissionSettings(autoEnableAfterGrant = true)
      return false
    }
    FloatingBubbleService.setEnabledPref(this, true)
    FloatingBubbleService.start(this)
    notifyFloatingStateChanged()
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
    val view = appWebView ?: return false
    if (isFinishing || isDestroyed) return false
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
      FloatingBubbleService.start(this)
      notifyFloatingStateChanged()
    } else {
      notifyFloatingStateChanged()
    }
    dispatchPendingQuickNotesToJs()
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

  private fun goHome() {
    showGuard()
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
import android.text.InputType
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs

/**
 * 悬浮球速记草稿持久化队列（进程被系统回收后重进也能完整落盘，不丢字）。
 */
object FloatingBubbleStore {
  private const val PREFS = "floral_floating_bubble"
  private const val KEY_ENABLED = "enabled"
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
  fun enqueue(context: Context, text: String, openEditor: Boolean) {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = try {
      JSONArray(sp.getString(KEY_PENDING, "[]") ?: "[]")
    } catch (_: Throwable) {
      JSONArray()
    }
    val item = JSONObject()
    item.put("text", text)
    item.put("openEditor", openEditor)
    item.put("createdAt", System.currentTimeMillis())
    arr.put(item)
    sp.edit().putString(KEY_PENDING, arr.toString()).apply()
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
    // 绘制一支简洁的羽毛/钢笔线条 + 底部横线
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
 * v1.4.0：Android 随记随开随走系统悬浮球服务。
 *
 * 交互设计：
 * - 全屏拖拽 + 松手磁吸贴靠左右边缘 + 静止 3 秒半透明防遮挡；
 * - 单击弹出轻量原生速记卡片（直接在当前 App 上方输入并「存入花笺」即收起，不切出当前应用）；
 * - 卡片内点「完整编辑」或长按悬浮球，直接唤起花笺并新建普通笔记（支持插图/录音）。
 */
class FloatingBubbleService : Service() {
  private var windowManager: WindowManager? = null
  private var bubbleView: View? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var quickCardView: View? = null
  private val ui = Handler(Looper.getMainLooper())
  private var idleDimRunnable: Runnable? = null
  private var snapAnimator: ValueAnimator? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    startAsForeground()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      FloatingBubbleStore.setEnabled(this, false)
      MainActivity.notifyFloatingStateIfAlive()
      stopSelf()
      return START_NOT_STICKY
    }
    if (!canDrawOverlays(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    ensureBubbleShown()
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
      ch.description = "保持花笺速记悬浮球在后台可用，点击即可随记随走"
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
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_menu_edit)
      .setContentTitle("花笺速记悬浮球已开启")
      .setContentText("点击屏幕悬浮球随时速记，长按打开完整编辑")
      .setContentIntent(openPi)
      .setOngoing(true)
      .addAction(
        Notification.Action.Builder(
          android.R.drawable.ic_menu_close_clear_cancel,
          "关闭悬浮球",
          stopPi,
        ).build()
      )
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

  private fun ensureBubbleShown() {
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
    val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
    var downRawX = 0f
    var downRawY = 0f
    var startX = 0
    var startY = 0
    var moved = false
    var longPressed = false
    val longPressRunnable = Runnable {
      longPressed = true
      bubble.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
      openFullEditorWithText("")
    }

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
          longPressed = false
          ui.postDelayed(longPressRunnable, 550L)
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - downRawX).toInt()
          val dy = (event.rawY - downRawY).toInt()
          if (!moved && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
            moved = true
            ui.removeCallbacks(longPressRunnable)
          }
          if (moved) {
            val curDm = resources.displayMetrics
            params.x = (startX + dx).coerceIn(0, (curDm.widthPixels - sizePx).coerceAtLeast(0))
            params.y = (startY + dy).coerceIn(dp(32f), (curDm.heightPixels - sizePx - dp(48f)).coerceAtLeast(dp(32f)))
            try {
              wm.updateViewLayout(v, params)
            } catch (_: Throwable) {
            }
          }
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          ui.removeCallbacks(longPressRunnable)
          v.scaleX = 1f
          v.scaleY = 1f
          if (moved) {
            snapToNearestEdge(v, params, sizePx, marginPx)
          } else if (!longPressed && event.actionMasked == MotionEvent.ACTION_UP) {
            showQuickCard()
          }
          scheduleIdleDim()
          true
        }
        else -> false
      }
    }

    try {
      wm.addView(bubble, params)
      bubbleView = bubble
      bubbleParams = params
      scheduleIdleDim()
    } catch (error: Throwable) {
      Log.e(TAG, "addView bubble failed", error)
      stopSelf()
    }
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
      bubbleView?.animate()?.alpha(0.62f)?.setDuration(260L)?.start()
    }
    idleDimRunnable = runnable
    ui.postDelayed(runnable, 3000L)
  }

  /**
   * 随记随开随走：直接在当前应用上层弹出轻量原生速记卡，写完点「存入花笺」即刻落盘并自动关闭。
   */
  private fun showQuickCard() {
    if (quickCardView != null) return
    val wm = windowManager ?: return
    bubbleView?.visibility = View.GONE

    val backdrop = object : FrameLayout(this) {
      override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
          dismissQuickCard()
          return true
        }
        return super.dispatchKeyEvent(event)
      }
    }
    backdrop.setBackgroundColor(Color.parseColor("#551A1A18"))
    backdrop.isFocusableInTouchMode = true
    backdrop.setOnClickListener { dismissQuickCard() }

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16f), dp(14f), dp(16f), dp(14f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F6F3EC"))
        cornerRadius = dp(18f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#DDD4C2"))
      }
      elevation = dp(12f).toFloat()
      isClickable = true
    }

    // 顶部栏：标题 + 完整编辑 + 关闭
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val titleView = TextView(this).apply {
      text = "花笺速记"
      setTextColor(Color.parseColor("#2D5A3D"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      paint.isFakeBoldText = true
    }
    val openFullBtn = TextView(this).apply {
      text = "完整编辑"
      setTextColor(Color.parseColor("#2D5A3D"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#E8F0EB"))
        cornerRadius = dp(99f).toFloat()
      }
    }
    val closeBtn = TextView(this).apply {
      text = "×"
      setTextColor(Color.parseColor("#787164"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      setPadding(dp(10f), 0, dp(2f), 0)
      setOnClickListener { dismissQuickCard() }
    }
    header.addView(titleView, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
    header.addView(openFullBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    header.addView(closeBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // 速记输入框
    val input = EditText(this).apply {
      hint = "记下此刻灵感，存完即回到当前页面…"
      setHintTextColor(Color.parseColor("#9C968B"))
      setTextColor(Color.parseColor("#1A1A18"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      minLines = 4
      maxLines = 7
      gravity = Gravity.TOP or Gravity.START
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      setPadding(dp(12f), dp(10f), dp(12f), dp(10f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#FFFDF9"))
        cornerRadius = dp(12f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#E5DDD0"))
      }
    }

    openFullBtn.setOnClickListener {
      val draft = input.text?.toString().orEmpty().trim()
      dismissQuickCard()
      openFullEditorWithText(draft)
    }

    // 底部按钮栏
    val footer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.END or Gravity.CENTER_VERTICAL
    }
    val cancelBtn = TextView(this).apply {
      text = "取消"
      setTextColor(Color.parseColor("#6B6559"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setPadding(dp(14f), dp(8f), dp(14f), dp(8f))
      setOnClickListener { dismissQuickCard() }
    }
    val saveBtn = TextView(this).apply {
      text = "存入花笺"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      paint.isFakeBoldText = true
      setPadding(dp(18f), dp(8f), dp(18f), dp(8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#2D5A3D"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener {
        val text = input.text?.toString().orEmpty().trim()
        if (text.isEmpty()) {
          Toast.makeText(this@FloatingBubbleService, "请先输入内容", Toast.LENGTH_SHORT).show()
          return@setOnClickListener
        }
        dismissQuickCard()
        saveQuickNoteSilently(text)
      }
    }
    footer.addView(cancelBtn)
    footer.addView(
      saveBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        marginStart = dp(8f)
      }
    )

    card.addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    card.addView(
      input,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(10f)
        bottomMargin = dp(12f)
      }
    )
    card.addView(footer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    val cardLp = FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.MATCH_PARENT,
      FrameLayout.LayoutParams.WRAP_CONTENT,
      Gravity.CENTER,
    ).apply {
      marginStart = dp(20f)
      marginEnd = dp(20f)
    }
    backdrop.addView(card, cardLp)

    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      softInputMode =
        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
    }

    try {
      wm.addView(backdrop, params)
      quickCardView = backdrop
      input.requestFocus()
      ui.postDelayed({
        val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
      }, 120L)
    } catch (error: Throwable) {
      Log.e(TAG, "addView quickCard failed", error)
      bubbleView?.visibility = View.VISIBLE
    }
  }

  private fun dismissQuickCard() {
    val card = quickCardView ?: return
    quickCardView = null
    try {
      val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.hideSoftInputFromWindow(card.windowToken, 0)
    } catch (_: Throwable) {
    }
    try {
      windowManager?.removeView(card)
    } catch (_: Throwable) {
    }
    bubbleView?.visibility = View.VISIBLE
    scheduleIdleDim()
  }

  private fun saveQuickNoteSilently(text: String) {
    FloatingBubbleStore.enqueue(this, text, openEditor = false)
    val dispatched = MainActivity.tryDispatchPendingQuickNotes()
    Toast.makeText(this, "已存入花笺", Toast.LENGTH_SHORT).show()
    if (!dispatched) {
      // 若系统曾回收后台主进程，拉起一次主窗口完成安全落盘
      launchMainActivity()
    }
  }

  private fun openFullEditorWithText(draft: String) {
    FloatingBubbleStore.enqueue(this, draft, openEditor = true)
    launchMainActivity()
    MainActivity.tryDispatchPendingQuickNotes()
  }

  private fun launchMainActivity() {
    val intent = Intent(this, MainActivity::class.java).apply {
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      )
    }
    startActivity(intent)
  }

  override fun onDestroy() {
    cancelIdleDim()
    snapAnimator?.cancel()
    dismissQuickCard()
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

    fun canDrawOverlays(context: Context): Boolean {
      return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
    }

    fun isEnabled(context: Context): Boolean = FloatingBubbleStore.isEnabled(context)

    fun setEnabledPref(context: Context, enabled: Boolean) {
      FloatingBubbleStore.setEnabled(context, enabled)
    }

    fun start(context: Context) {
      if (!canDrawOverlays(context)) return
      val intent = Intent(context, FloatingBubbleService::class.java)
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
