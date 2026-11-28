#!/usr/bin/env node
/**
 * Android 原生胶水补丁（v1.5.0 FV 风格可拖动悬浮笔记窗 + 一键截图速记 + 零 ANR 生命周期 +
 * 原生崩溃落盘日志 + 剪贴板读图 / 分享图片入库 + FileProvider 备份导出 + 全路径返回拦截）。
 *
 * 重要：src-tauri/gen/ 被 .gitignore 忽略，Kotlin 文件不在版本库里。
 * 本脚本同时写入 gen/ 与实际打包目录，换机或重新 tauri android init 后必须重跑。
 *
 * 用法：FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/patch-android-back.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = process.env.FLORAL_ANDROID_BUILD_DIR || "E:/android-build";
const pkgDir = "app/src/main/java/com/floral_notepaper/app";

const nativeDiagLoggerKotlin = `package com.floral_notepaper.app

import android.content.Context
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * v1.5.0：原生层持久化运行日志与未捕获异常崩溃记录。
 * 写入路径与 Rust data_dir（context.filesDir）完全一致，
 * 下次启动生成诊断报告时自动并入 crash.log 与 native-diag.log。
 */
object NativeDiagLogger {
  private const val TAG = "FloralNativeDiag"
  private const val MAX_FILE_BYTES = 200 * 1024L
  private val lock = Any()
  private val handlerInstalled = AtomicBoolean(false)

  private fun now(): String {
    return try {
      SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
    } catch (_: Throwable) {
      System.currentTimeMillis().toString()
    }
  }

  private fun appendFile(dir: File, name: String, content: String) {
    synchronized(lock) {
      try {
        if (!dir.exists()) dir.mkdirs()
        val file = File(dir, name)
        if (file.exists() && file.length() >= MAX_FILE_BYTES) {
          val prev = File(dir, "$name.prev")
          if (prev.exists()) prev.delete()
          file.renameTo(prev)
        }
        FileOutputStream(file, true).use { fos ->
          fos.write(content.toByteArray(Charsets.UTF_8))
          fos.flush()
        }
      } catch (err: Throwable) {
        Log.w(TAG, "appendFile($name) failed", err)
      }
    }
  }

  private fun logDir(context: Context): File {
    val dataPath = context.applicationContext.applicationInfo?.dataDir
    if (!dataPath.isNullOrBlank()) {
      val dir = File(dataPath)
      if (dir.exists() && dir.canWrite()) return dir
    }
    return context.applicationContext.filesDir
  }

  fun log(context: Context, tag: String, message: String) {
    val line = "[\${now()}] [$tag] $message\\n"
    Log.i(tag, message)
    appendFile(logDir(context), "native-diag.log", line)
  }

  fun error(context: Context, tag: String, message: String, throwable: Throwable? = null) {
    val sb = StringBuilder()
    sb.append("[\${now()}] [$tag] [ERROR] $message\\n")
    if (throwable != null) {
      val sw = StringWriter()
      throwable.printStackTrace(PrintWriter(sw))
      sb.append(sw.toString())
      if (!sb.endsWith("\\n")) sb.append("\\n")
    }
    Log.e(tag, message, throwable)
    appendFile(logDir(context), "native-diag.log", sb.toString())
  }

  fun installUncaughtExceptionHandler(context: Context) {
    if (!handlerInstalled.compareAndSet(false, true)) return
    val appCtx = context.applicationContext
    val dir = logDir(appCtx)
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
      try {
        val sw = StringWriter()
        throwable.printStackTrace(PrintWriter(sw))
        val record = buildString {
          append("[\${now()}] [ANDROID-CRASH] thread=\${thread.name}\\n")
          append(sw.toString())
          append("\\n")
        }
        appendFile(dir, "crash.log", record)
        appendFile(dir, "native-diag.log", record)
      } catch (_: Throwable) {
      } finally {
        previous?.uncaughtException(thread, throwable)
      }
    }
    log(appCtx, TAG, "UncaughtExceptionHandler installed (logDir=\${dir.absolutePath})")
  }
}
`;

const screenCaptureServiceKotlin = `package com.floral_notepaper.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 透明 1px 中转页：专门用于请求 MediaProjection 截屏授权，授权后立即把令牌交给
 * 短生命周期的 ScreenCaptureService 并自身退出，避免污染悬浮球服务类型或最近任务列表。
 */
class ScreenCaptureActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NativeDiagLogger.log(this, TAG, "ScreenCaptureActivity.onCreate requesting MediaProjection")
    try {
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      @Suppress("DEPRECATION")
      startActivityForResult(mgr.createScreenCaptureIntent(), REQ_CAPTURE)
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "createScreenCaptureIntent failed", err)
      Toast.makeText(this, "无法发起截屏请求", Toast.LENGTH_SHORT).show()
      FloatingBubbleService.onScreenshotCancelled()
      finishNoAnim()
    }
  }

  @Deprecated("MediaProjection activity result")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != REQ_CAPTURE) {
      finishNoAnim()
      return
    }
    if (resultCode == RESULT_OK && data != null) {
      NativeDiagLogger.log(this, TAG, "MediaProjection granted, launching ScreenCaptureService")
      ScreenCaptureService.startCapture(this, resultCode, data)
    } else {
      NativeDiagLogger.log(this, TAG, "MediaProjection cancelled resultCode=$resultCode")
      FloatingBubbleService.onScreenshotCancelled()
    }
    finishNoAnim()
  }

  private fun finishNoAnim() {
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  companion object {
    private const val TAG = "FloralScreenCapture"
    private const val REQ_CAPTURE = 17331

    fun launch(context: Context) {
      val intent = Intent(context, ScreenCaptureActivity::class.java).apply {
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_NO_ANIMATION or
            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
        )
      }
      context.startActivity(intent)
    }
  }
}

/**
 * 短生命周期截屏前台服务（foregroundServiceType="mediaProjection"）：
 * 抓取 1 帧清晰 PNG 到 cacheDir 后立即释放 VirtualDisplay + MediaProjection 并 stopSelf()，
 * 既不常驻状态栏录屏角标，也完全兼容 Android 13/14/15/16。
 */
class ScreenCaptureService : Service() {
  private val ui = Handler(Looper.getMainLooper())
  private var projection: MediaProjection? = null
  private var virtualDisplay: VirtualDisplay? = null
  private var imageReader: ImageReader? = null
  private val finished = AtomicBoolean(false)
  private var timeoutRunnable: Runnable? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    startCaptureForeground()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startCaptureForeground()
    val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
    @Suppress("DEPRECATION")
    val data = if (Build.VERSION.SDK_INT >= 33) {
      intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
    } else {
      intent?.getParcelableExtra(EXTRA_DATA)
    }

    if (resultCode != Activity.RESULT_OK || data == null) {
      NativeDiagLogger.error(this, TAG, "missing MediaProjection token")
      finishWithCancel()
      return START_NOT_STICKY
    }

    // 等待 260ms 让系统授权弹窗和悬浮窗完全退场，保证截到干净的底层画面
    ui.postDelayed({
      beginCapture(resultCode, data)
    }, 260L)

    val timeout = Runnable {
      if (finished.compareAndSet(false, true)) {
        NativeDiagLogger.error(this, TAG, "capture timed out after 4500ms")
        cleanupResources()
        Toast.makeText(this, "截屏超时，请重试", Toast.LENGTH_SHORT).show()
        FloatingBubbleService.onScreenshotCancelled()
        stopSelf()
      }
    }
    timeoutRunnable = timeout
    ui.postDelayed(timeout, 4500L)
    return START_NOT_STICKY
  }

  private fun startCaptureForeground() {
    val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(
        CHANNEL_ID,
        "花笺截屏速记",
        NotificationManager.IMPORTANCE_LOW,
      )
      ch.description = "用于抓取当前屏幕并插入花笺悬浮速记窗"
      ch.setShowBadge(false)
      nm.createNotificationChannel(ch)
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_menu_camera)
      .setContentTitle("正在截取当前画面…")
      .setOngoing(true)
      .build()

    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "startCaptureForeground failed", err)
      try {
        startForeground(NOTIFICATION_ID, notification)
      } catch (_: Throwable) {
      }
    }
  }

  private fun beginCapture(resultCode: Int, data: Intent) {
    if (finished.get()) return
    try {
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val mp = mgr.getMediaProjection(resultCode, data)
      if (mp == null) {
        NativeDiagLogger.error(this, TAG, "getMediaProjection returned null")
        finishWithCancel()
        return
      }
      projection = mp
      mp.registerCallback(object : MediaProjection.Callback() {
        override fun onStop() {
          cleanupResources()
        }
      }, ui)

      val dm = resources.displayMetrics
      val width = dm.widthPixels.coerceAtLeast(320)
      val height = dm.heightPixels.coerceAtLeast(320)
      val densityDpi = dm.densityDpi

      val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
      imageReader = reader
      reader.setOnImageAvailableListener({ r ->
        val img = try {
          r.acquireLatestImage()
        } catch (_: Throwable) {
          null
        } ?: return@setOnImageAvailableListener

        if (!finished.compareAndSet(false, true)) {
          img.close()
          return@setOnImageAvailableListener
        }
        timeoutRunnable?.let { ui.removeCallbacks(it); timeoutRunnable = null }

        try {
          val plane = img.planes[0]
          val buffer = plane.buffer
          val pixelStride = plane.pixelStride
          val rowStride = plane.rowStride
          val rowPadding = rowStride - pixelStride * width
          val rawBitmap = Bitmap.createBitmap(
            width + rowPadding / pixelStride,
            height,
            Bitmap.Config.ARGB_8888,
          )
          rawBitmap.copyPixelsFromBuffer(buffer)
          img.close()

          val cropped = if (rawBitmap.width != width || rawBitmap.height != height) {
            Bitmap.createBitmap(rawBitmap, 0, 0, width, height).also {
              rawBitmap.recycle()
            }
          } else {
            rawBitmap
          }

          cleanupResources()

          Thread {
            val outFile = File(cacheDir, "quick_shot_\${System.currentTimeMillis()}.png")
            val ok = try {
              FileOutputStream(outFile).use { fos ->
                cropped.compress(Bitmap.CompressFormat.PNG, 95, fos)
                fos.flush()
              }
              true
            } catch (err: Throwable) {
              NativeDiagLogger.error(this, TAG, "save screenshot PNG failed", err)
              false
            } finally {
              cropped.recycle()
            }

            ui.post {
              if (ok && outFile.exists()) {
                NativeDiagLogger.log(this, TAG, "screenshot saved: \${outFile.absolutePath} (\${outFile.length()} bytes)")
                FloatingBubbleService.onScreenshotCaptured(outFile.absolutePath)
              } else {
                Toast.makeText(this, "截屏保存失败", Toast.LENGTH_SHORT).show()
                FloatingBubbleService.onScreenshotCancelled()
              }
              stopSelf()
            }
          }.start()
        } catch (err: Throwable) {
          try {
            img.close()
          } catch (_: Throwable) {
          }
          NativeDiagLogger.error(this, TAG, "process captured frame failed", err)
          cleanupResources()
          FloatingBubbleService.onScreenshotCancelled()
          stopSelf()
        }
      }, ui)

      virtualDisplay = mp.createVirtualDisplay(
        "FloralQuickShot",
        width,
        height,
        densityDpi,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        reader.surface,
        null,
        ui,
      )
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "beginCapture failed", err)
      finishWithCancel()
    }
  }

  private fun finishWithCancel() {
    if (finished.compareAndSet(false, true)) {
      timeoutRunnable?.let { ui.removeCallbacks(it); timeoutRunnable = null }
      cleanupResources()
      FloatingBubbleService.onScreenshotCancelled()
      stopSelf()
    }
  }

  private fun cleanupResources() {
    try {
      virtualDisplay?.release()
    } catch (_: Throwable) {
    }
    virtualDisplay = null
    try {
      imageReader?.setOnImageAvailableListener(null, null)
      imageReader?.close()
    } catch (_: Throwable) {
    }
    imageReader = null
    try {
      projection?.stop()
    } catch (_: Throwable) {
    }
    projection = null
  }

  override fun onDestroy() {
    timeoutRunnable?.let { ui.removeCallbacks(it); timeoutRunnable = null }
    cleanupResources()
    super.onDestroy()
  }

  companion object {
    private const val TAG = "FloralScreenCapture"
    private const val CHANNEL_ID = "floral_screen_capture"
    private const val NOTIFICATION_ID = 17323
    private const val EXTRA_RESULT_CODE = "result_code"
    private const val EXTRA_DATA = "projection_data"

    fun startCapture(context: Context, resultCode: Int, data: Intent) {
      val intent = Intent(context, ScreenCaptureService::class.java).apply {
        putExtra(EXTRA_RESULT_CODE, resultCode)
        putExtra(EXTRA_DATA, data)
      }
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (err: Throwable) {
        NativeDiagLogger.error(context, TAG, "startCapture service failed", err)
        FloatingBubbleService.onScreenshotCancelled()
      }
    }
  }
}
`;

const mainActivityKotlin = `package com.floral_notepaper.app

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.Choreographer
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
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

  /** 前端确认正文完成首帧后主动撤掉挡板（不再等大图解码）。 */
  @JavascriptInterface
  fun release() {
    Log.i(MainActivity.TAG, "release from js")
    onRelease()
  }
}

/**
 * v1.5.0：JS -> Kotlin 原生能力桥（FV 悬浮窗 / 剪贴板读图 / 备份分享 / 速记入库队列）。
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

  /** 编辑完成后点击「收起悬浮球」：立刻显现悬浮球并将花笺切回后台。 */
  @JavascriptInterface
  fun collapseToBubble(): Boolean {
    return activity.collapseToFloatingBubble()
  }

  @JavascriptInterface
  fun takePendingQuickNotes(): String {
    return FloatingBubbleStore.takePendingJson(activity)
  }

  /** 读取 Android 系统剪贴板中的图片（支持输入法剪贴板/相册复制的 content:// 图片）。 */
  @JavascriptInterface
  fun readClipboardImage(): String {
    return activity.readClipboardImageJson()
  }

  /** 通过系统 FileProvider 调起原生分享/保存面板导出 ZIP 备份文件。 */
  @JavascriptInterface
  fun shareBackupFile(filePath: String): Boolean {
    return activity.shareBackupZipFile(filePath)
  }
}

/**
 * v1.5.0 宿主 Activity：
 * - 严格禁止在 onPause/goHome 等切后台时机调用 startForegroundService()，彻底消除 FGS ANR；
 * - 启动即安装全局未捕获异常落盘记录器，崩溃堆栈持久化到 filesDir/crash.log；
 * - 支持接收系统/输入法「分享图片 → 花笺」并直接插入新笔记；
 * - 保留全路径返回键拦截与原生切帧挡板。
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
    NativeDiagLogger.installUncaughtExceptionHandler(applicationContext)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeInstance = WeakReference(this)
    NativeDiagLogger.log(this, TAG, "MainActivity.onCreate")
    installFrameGuard()
    installBackDispatcherGuard()
    handleIncomingShareIntent(intent)
    // 仅在前台生命周期启动/拉起悬浮球前台服务，确保后台切出时服务已就绪且零 ANR
    reactivateFloatingBubbleIfEnabled(showImmediately = false)
  }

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
    handleIncomingShareIntent(intent)
    FloatingBubbleService.setBubbleVisible(false)
    dispatchPendingQuickNotesToJs()
  }

  private fun handleIncomingShareIntent(intent: Intent?) {
    if (intent == null) return
    if (intent.action != Intent.ACTION_SEND) return
    val mime = intent.type ?: ""
    if (!mime.startsWith("image/")) return

    @Suppress("DEPRECATION")
    val uri: Uri? = if (Build.VERSION.SDK_INT >= 33) {
      intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    } else {
      intent.getParcelableExtra(Intent.EXTRA_STREAM)
    }
    if (uri == null) return
    // 清空 action 防止配置变更时重复导入同一张图
    intent.action = null

    try {
      val resolvedMime = contentResolver.getType(uri) ?: mime
      val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(resolvedMime)
        ?.lowercase()
        ?.takeIf { it.isNotBlank() }
        ?: "png"
      val outFile = File(cacheDir, "shared_img_\${System.currentTimeMillis()}.$ext")
      contentResolver.openInputStream(uri)?.use { input ->
        FileOutputStream(outFile).use { output ->
          input.copyTo(output)
          output.flush()
        }
      }
      if (outFile.exists() && outFile.length() > 0L) {
        NativeDiagLogger.log(this, TAG, "received shared image -> \${outFile.absolutePath}")
        FloatingBubbleStore.enqueueQuickNote(
          context = this,
          title = "",
          text = "",
          imagePaths = listOf(outFile.absolutePath),
          openEditor = true,
        )
        dispatchPendingQuickNotesToJs()
      }
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "handleIncomingShareIntent failed", err)
    }
  }

  fun readClipboardImageJson(): String {
    return try {
      val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
      val clip = cm.primaryClip ?: return ""
      if (clip.itemCount <= 0) return ""
      for (i in 0 until clip.itemCount) {
        val uri = clip.getItemAt(i)?.uri ?: continue
        val mime = contentResolver.getType(uri) ?: ""
        if (!mime.startsWith("image/") && !clip.description.hasMimeType("image/*")) {
          continue
        }
        val bytes = contentResolver.openInputStream(uri)?.use { input ->
          val out = ByteArrayOutputStream()
          val buf = ByteArray(16 * 1024)
          var total = 0
          val limit = 15 * 1024 * 1024
          while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            total += n
            if (total > limit) return ""
            out.write(buf, 0, n)
          }
          out.toByteArray()
        } ?: continue
        if (bytes.isEmpty()) continue
        val ext = when {
          mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
          mime.contains("webp") -> "webp"
          mime.contains("gif") -> "gif"
          mime.contains("bmp") -> "bmp"
          else -> "png"
        }
        val obj = JSONObject()
        obj.put("ext", ext)
        obj.put("dataB64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        return obj.toString()
      }
      ""
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "readClipboardImageJson failed", err)
      ""
    }
  }

  fun shareBackupZipFile(filePath: String): Boolean {
    val file = File(filePath)
    if (!file.exists()) {
      NativeDiagLogger.error(this, TAG, "shareBackupZipFile missing file: $filePath")
      return false
    }
    ui.post {
      try {
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
          type = "application/zip"
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_SUBJECT, file.name)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, "保存或分享花笺全量备份")
        startActivity(chooser)
        NativeDiagLogger.log(this, TAG, "launched backup share chooser for \${file.name}")
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "shareBackupZipFile failed", err)
        Toast.makeText(this, "备份已生成，调起系统分享失败", Toast.LENGTH_SHORT).show()
      }
    }
    return true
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
      NativeDiagLogger.error(this, TAG, "addJavascriptInterface failed", error)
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
    FloatingBubbleService.start(this, showBubble = true)
    notifyFloatingStateChanged()
    return true
  }

  fun collapseToFloatingBubble(): Boolean {
    if (!FloatingBubbleService.canDrawOverlays(this)) {
      openOverlayPermissionSettings(autoEnableAfterGrant = true)
      return false
    }
    FloatingBubbleService.setEnabledPref(this, true)
    FloatingBubbleStore.setTemporarilyDismissed(this, false)
    ui.post {
      if (isFinishing || isDestroyed) return@post
      // 此刻 Activity 仍在前台，安全拉起/确认服务后再切后台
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
        NativeDiagLogger.error(this, TAG, "open overlay settings failed", error)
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
  }

  private fun showGuard() {
    if (Looper.myLooper() == Looper.getMainLooper()) applyShowGuard()
    else ui.postAtFrontOfQueue { applyShowGuard() }
  }

  private fun applyHideGuard() {
    safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
    frameGuard?.visibility = View.GONE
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
    // v1.5.0 关键修复：绝对不在 onPause() 中调用 startForegroundService()！
    // 服务已在 onCreate/onResume 前台期间拉起，此处仅做进程内轻量可见性切换，彻底杜绝 FGS ANR。
    if (
      FloatingBubbleService.isEnabled(this) &&
      !FloatingBubbleStore.isTemporarilyDismissed(this) &&
      FloatingBubbleService.canDrawOverlays(this)
    ) {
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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.util.UUID
import kotlin.math.abs
import kotlin.math.hypot

/**
 * 悬浮球偏好、位置记忆、临时关闭标记与速记入库队列。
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
  fun enqueueQuickNote(
    context: Context,
    title: String = "",
    text: String = "",
    imagePaths: List<String> = emptyList(),
    openEditor: Boolean = false,
  ) {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = try {
      JSONArray(sp.getString(KEY_PENDING, "[]") ?: "[]")
    } catch (_: Throwable) {
      JSONArray()
    }
    val item = JSONObject()
    item.put("id", UUID.randomUUID().toString())
    item.put("title", title)
    item.put("text", text)
    if (imagePaths.isNotEmpty()) {
      val imgs = JSONArray()
      for (p in imagePaths) imgs.put(p)
      item.put("imagePaths", imgs)
    }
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
 * v1.5.0：参考 FV 悬浮球（fooView）的 Android 悬浮窗速记服务。
 *
 * - 单击悬浮球在球旁轻巧展开 3 项快捷胶囊：
 *   「悬浮速记」（在当前应用上方弹出可拖动悬浮笔记窗，不离开视频/网页）
 *   「截图速记」（立刻截取底层画面并自动插进悬浮笔记窗）
 *   「全屏花笺」（需要深度编辑时直达完整编辑器）
 * - 悬浮笔记窗支持拖动标题栏自由移动、连续截屏插图、缩略图预览与删除、
 *   收起保留草稿、以及一键保存直入花笺（全程不跳出当前 App）。
 * - 零 ANR：onCreate/onStartCommand 首行立即 startForeground，后台切出绝不重调 startForegroundService。
 */
class FloatingBubbleService : Service() {
  private var windowManager: WindowManager? = null
  private var bubbleView: View? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var trashView: TrashDropZoneView? = null
  private var quickMenuOverlay: View? = null
  private var floatingCardView: View? = null
  private var floatingCardParams: WindowManager.LayoutParams? = null
  private var cardTitleInput: EditText? = null
  private var cardBodyInput: EditText? = null
  private var cardThumbContainer: LinearLayout? = null
  private var cardThumbScroll: HorizontalScrollView? = null

  // 草稿在收起或截屏插图期间保持不丢
  private var draftTitle: String = ""
  private var draftBody: String = ""
  private val draftImages = mutableListOf<String>()

  private val ui = Handler(Looper.getMainLooper())
  private var idleDimRunnable: Runnable? = null
  private var snapAnimator: ValueAnimator? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    activeService = WeakReference(this)
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    startAsForeground()
    NativeDiagLogger.log(this, TAG, "FloatingBubbleService.onCreate")
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // 无论后续分支是否 stopSelf，先完成 startForeground，杜绝 Android 12+ FGS 超时 ANR
    startAsForeground()
    if (intent?.action == ACTION_STOP) {
      NativeDiagLogger.log(this, TAG, "FloatingBubbleService ACTION_STOP")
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
      ch.description = "保持花笺悬浮窗常驻，随时随地悬浮速记与截图插图"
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
      .setContentTitle("花笺悬浮速记已就绪")
      .setContentText("点击悬浮球可悬浮记笔记或截屏速记")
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
      NativeDiagLogger.error(this, TAG, "startForeground fallback", error)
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
      if (!visible) {
        dismissQuickMenu()
        dismissFloatingCard(restoreBubble = false)
      }
      val v = bubbleView ?: return@post
      if (visible) {
        if (floatingCardView == null) {
          v.visibility = View.VISIBLE
          v.alpha = 1f
          scheduleIdleDim()
        }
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
            dismissQuickMenu()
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
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            toggleQuickActionMenu()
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
      NativeDiagLogger.error(this, TAG, "addView bubble failed", error)
      stopSelf()
    }
  }

  /** 单击悬浮球后在球旁展开 3 个 FV 风格快捷操作胶囊：悬浮速记 / 截图速记 / 全屏花笺。 */
  private fun toggleQuickActionMenu() {
    if (quickMenuOverlay != null) {
      dismissQuickMenu()
      scheduleIdleDim()
      return
    }
    val wm = windowManager ?: return
    val bp = bubbleParams ?: return
    val dm = resources.displayMetrics
    cancelIdleDim()

    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.TRANSPARENT)
      setOnClickListener {
        dismissQuickMenu()
        scheduleIdleDim()
      }
    }

    val menuCard = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(8f), dp(8f), dp(8f), dp(8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F7FAF7F0"))
        cornerRadius = dp(16f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#DFD8C6"))
      }
      elevation = dp(12f).toFloat()
      alpha = 0f
      scaleX = 0.92f
      scaleY = 0.92f
    }

    fun makeMenuItem(icon: String, label: String, highlight: Boolean, onClick: () -> Unit): View {
      return LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(12f), dp(10f), dp(14f), dp(10f))
        background = GradientDrawable().apply {
          setColor(if (highlight) Color.parseColor("#2D5A3D") else Color.parseColor("#F1ECE0"))
          cornerRadius = dp(11f).toFloat()
        }
        val iconTv = TextView(context).apply {
          text = icon
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        }
        val labelTv = TextView(context).apply {
          text = label
          setTextColor(if (highlight) Color.WHITE else Color.parseColor("#2E312D"))
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
          typeface = Typeface.DEFAULT_BOLD
          setPadding(dp(7f), 0, 0, 0)
        }
        addView(iconTv)
        addView(labelTv)
        setOnClickListener {
          dismissQuickMenu()
          onClick()
        }
      }
    }

    val itemGap = dp(6f)
    menuCard.addView(
      makeMenuItem("📝", "悬浮速记", highlight = true) {
        showFloatingNoteCard()
      },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
    )
    menuCard.addView(
      makeMenuItem("📸", "截图速记", highlight = false) {
        triggerScreenshotCapture()
      },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )
    menuCard.addView(
      makeMenuItem("⤢", "全屏花笺", highlight = false) {
        openFullEditorWithDraft()
      },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )

    val menuWidth = dp(142f)
    val menuHeightEst = dp(158f)
    val bubbleSize = dp(48f)
    val onRightHalf = bp.x + bubbleSize / 2 > dm.widthPixels / 2
    val targetX = if (onRightHalf) {
      (bp.x - menuWidth - dp(10f)).coerceAtLeast(dp(12f))
    } else {
      (bp.x + bubbleSize + dp(10f)).coerceAtMost((dm.widthPixels - menuWidth - dp(12f)).coerceAtLeast(dp(12f)))
    }
    val targetY = (bp.y - dp(44f)).coerceIn(dp(44f), (dm.heightPixels - menuHeightEst - dp(44f)).coerceAtLeast(dp(44f)))

    val lp = FrameLayout.LayoutParams(menuWidth, FrameLayout.LayoutParams.WRAP_CONTENT).apply {
      gravity = Gravity.TOP or Gravity.START
      leftMargin = targetX
      topMargin = targetY
    }
    root.addView(menuCard, lp)

    val overlayParams = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    )

    try {
      wm.addView(root, overlayParams)
      quickMenuOverlay = root
      menuCard.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .setDuration(150L)
        .setInterpolator(DecelerateInterpolator())
        .start()
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "show quickMenu failed", err)
    }
  }

  private fun dismissQuickMenu() {
    val overlay = quickMenuOverlay ?: return
    quickMenuOverlay = null
    try {
      windowManager?.removeView(overlay)
    } catch (_: Throwable) {
    }
  }

  /**
   * 隐藏悬浮球与卡片后启动 ScreenCaptureActivity 截取底层清晰画面；
   * 截完自动回调 onScreenshotCaptured(path) 回到悬浮笔记窗并把截图挂到缩略图条。
   */
  private fun triggerScreenshotCapture() {
    syncDraftFromCardInputs()
    dismissQuickMenu()
    dismissFloatingCard(restoreBubble = false)
    bubbleView?.visibility = View.GONE
    cancelIdleDim()
    NativeDiagLogger.log(this, TAG, "triggerScreenshotCapture launching ScreenCaptureActivity")
    ui.postDelayed({
      ScreenCaptureActivity.launch(this)
    }, 60L)
  }

  private fun handleScreenshotCaptured(filePath: String) {
    ui.post {
      draftImages.add(filePath)
      showFloatingNoteCard()
      Toast.makeText(this, "已截取画面，可直接输入文字并保存", Toast.LENGTH_SHORT).show()
    }
  }

  private fun handleScreenshotCancelled() {
    ui.post {
      if (draftTitle.isNotEmpty() || draftBody.isNotEmpty() || draftImages.isNotEmpty()) {
        showFloatingNoteCard()
      } else {
        bubbleView?.visibility = View.VISIBLE
        bubbleView?.alpha = 1f
        scheduleIdleDim()
      }
    }
  }

  private fun syncDraftFromCardInputs() {
    cardTitleInput?.let { draftTitle = it.text?.toString() ?: "" }
    cardBodyInput?.let { draftBody = it.text?.toString() ?: "" }
  }

  /**
   * FV 风格可拖动悬浮笔记窗：
   * 直接浮在 B 站 / 网页 / 交易图上方，支持拖动标题栏、输入文字、连续截屏插图、
   * 保存直接入库花笺（完全不切走当前 App），或点「全屏」转入花笺完整编辑器。
   */
  private fun showFloatingNoteCard() {
    if (floatingCardView != null) {
      refreshThumbnailsStrip()
      return
    }
    val wm = windowManager ?: return
    dismissQuickMenu()
    cancelIdleDim()
    bubbleView?.visibility = View.GONE

    val dm = resources.displayMetrics
    val cardWidth = (dm.widthPixels - dp(24f)).coerceAtMost(dp(396f)).coerceAtLeast(dp(260f))
    val cardParams = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = ((dm.widthPixels - cardWidth) / 2).coerceAtLeast(dp(12f))
      y = dp(64f)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
    }

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#FAFAF7F0"))
        cornerRadius = dp(18f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#E2DAC7"))
      }
      elevation = dp(14f).toFloat()
      clipToOutline = true
      alpha = 0f
      scaleX = 0.95f
      scaleY = 0.95f
    }

    // 顶部可拖拽标题栏（类似 FV 悬浮窗把手）
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(14f), dp(10f), dp(10f), dp(10f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F1ECE0"))
        cornerRadii = floatArrayOf(
          dp(18f).toFloat(), dp(18f).toFloat(),
          dp(18f).toFloat(), dp(18f).toFloat(),
          0f, 0f, 0f, 0f,
        )
      }
    }

    val dot = View(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#2D5A3D"))
      }
    }
    header.addView(dot, LinearLayout.LayoutParams(dp(8f), dp(8f)))

    val headerTitle = TextView(this).apply {
      text = "花笺悬浮窗 · 可拖动"
      setTextColor(Color.parseColor("#3D3D38"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(8f), 0, 0, 0)
    }
    header.addView(
      headerTitle,
      LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
    )

    fun makeHeaderBtn(label: String, desc: String, onClick: () -> Unit): TextView {
      return TextView(this).apply {
        text = label
        contentDescription = desc
        setTextColor(Color.parseColor("#5C5B54"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        gravity = Gravity.CENTER
        setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#E6E0D0"))
          cornerRadius = dp(8f).toFloat()
        }
        setOnClickListener { onClick() }
      }
    }

    val fullBtn = makeHeaderBtn("⤢ 全屏", "在花笺全屏打开") {
      openFullEditorWithDraft()
    }
    header.addView(
      fullBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        rightMargin = dp(6f)
      },
    )

    val minimizeBtn = makeHeaderBtn("收起", "收起为悬浮球并保留草稿") {
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = true)
    }
    header.addView(
      minimizeBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
    )

    // 标题栏拖动移动整个悬浮窗
    var dragDownX = 0f
    var dragDownY = 0f
    var dragStartX = 0
    var dragStartY = 0
    header.setOnTouchListener { _, ev ->
      when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          dragDownX = ev.rawX
          dragDownY = ev.rawY
          dragStartX = cardParams.x
          dragStartY = cardParams.y
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val curDm = resources.displayMetrics
          val dx = (ev.rawX - dragDownX).toInt()
          val dy = (ev.rawY - dragDownY).toInt()
          cardParams.x = (dragStartX + dx).coerceIn(0, (curDm.widthPixels - cardWidth).coerceAtLeast(0))
          cardParams.y = (dragStartY + dy).coerceIn(dp(24f), (curDm.heightPixels - dp(140f)).coerceAtLeast(dp(24f)))
          try {
            wm.updateViewLayout(card, cardParams)
          } catch (_: Throwable) {
          }
          true
        }
        else -> false
      }
    }
    card.addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // 内容输入区
    val contentBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14f), dp(10f), dp(14f), dp(12f))
    }

    val titleEdit = EditText(this).apply {
      hint = "标题（可选，默认取首行）"
      setText(draftTitle)
      setTextColor(Color.parseColor("#1A1A18"))
      setHintTextColor(Color.parseColor("#A4A298"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      typeface = Typeface.DEFAULT_BOLD
      isSingleLine = true
      background = null
      setPadding(0, dp(2f), 0, dp(6f))
    }
    cardTitleInput = titleEdit
    contentBox.addView(
      titleEdit,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
    )

    val divider = View(this).apply {
      setBackgroundColor(Color.parseColor("#EBE5D6"))
    }
    contentBox.addView(
      divider,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)),
    )

    val bodyEdit = EditText(this).apply {
      hint = "随手记录想法，不打断当前页面…"
      setText(draftBody)
      setTextColor(Color.parseColor("#2E2E2A"))
      setHintTextColor(Color.parseColor("#A4A298"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.TOP or Gravity.START
      minLines = 4
      maxLines = 7
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      background = null
      setPadding(0, dp(8f), 0, dp(8f))
    }
    cardBodyInput = bodyEdit
    contentBox.addView(
      bodyEdit,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
    )

    // 截图缩略图条（有截图时自动显示）
    val thumbRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    cardThumbContainer = thumbRow
    val thumbScroll = HorizontalScrollView(this).apply {
      isHorizontalScrollBarEnabled = false
      visibility = View.GONE
      addView(thumbRow, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }
    cardThumbScroll = thumbScroll
    contentBox.addView(
      thumbScroll,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = dp(8f)
      },
    )

    // 底部操作栏：截屏插图 + 清空 + 保存笔记
    val footer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(4f), 0, 0)
    }

    val shotBtn = TextView(this).apply {
      text = "📸 截屏插图"
      setTextColor(Color.parseColor("#2D5A3D"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(12f), dp(8f), dp(12f), dp(8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#E6F0EA"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener {
        triggerScreenshotCapture()
      }
    }
    footer.addView(shotBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    val spacer = View(this)
    footer.addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))

    val clearBtn = TextView(this).apply {
      text = "清空"
      setTextColor(Color.parseColor("#8A8A80"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
      setOnClickListener {
        draftTitle = ""
        draftBody = ""
        draftImages.clear()
        cardTitleInput?.setText("")
        cardBodyInput?.setText("")
        refreshThumbnailsStrip()
      }
    }
    footer.addView(
      clearBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        rightMargin = dp(6f)
      },
    )

    val saveBtn = TextView(this).apply {
      text = "保存笔记"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(16f), dp(8f), dp(16f), dp(8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#2D5A3D"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener {
        saveFloatingDraftInPlace()
      }
    }
    footer.addView(saveBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    contentBox.addView(footer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    card.addView(contentBox, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    try {
      wm.addView(card, cardParams)
      floatingCardView = card
      floatingCardParams = cardParams
      refreshThumbnailsStrip()
      card.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .setDuration(170L)
        .setInterpolator(DecelerateInterpolator())
        .start()
      bodyEdit.requestFocus()
      bodyEdit.setSelection(bodyEdit.text?.length ?: 0)
      ui.postDelayed({
        try {
          val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
          imm?.showSoftInput(bodyEdit, InputMethodManager.SHOW_IMPLICIT)
        } catch (_: Throwable) {
        }
      }, 120L)
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "showFloatingNoteCard failed", err)
      bubbleView?.visibility = View.VISIBLE
    }
  }

  private fun decodeThumbnail(path: String, reqSize: Int): Bitmap? {
    return try {
      val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, opts)
      var sample = 1
      while (opts.outWidth / sample > reqSize * 2 || opts.outHeight / sample > reqSize * 2) {
        sample *= 2
      }
      val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
      BitmapFactory.decodeFile(path, decodeOpts)
    } catch (_: Throwable) {
      null
    }
  }

  private fun refreshThumbnailsStrip() {
    val container = cardThumbContainer ?: return
    val scroll = cardThumbScroll ?: return
    container.removeAllViews()
    if (draftImages.isEmpty()) {
      scroll.visibility = View.GONE
      return
    }
    scroll.visibility = View.VISIBLE
    val sizePx = dp(68f)
    for (idx in draftImages.indices) {
      val path = draftImages[idx]
      val wrapper = FrameLayout(this).apply {
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#ECE6D8"))
          cornerRadius = dp(10f).toFloat()
        }
        clipToOutline = true
      }
      val img = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        val bmp = decodeThumbnail(path, sizePx)
        if (bmp != null) setImageBitmap(bmp)
      }
      wrapper.addView(img, FrameLayout.LayoutParams(sizePx, sizePx))

      val removeBadge = TextView(this).apply {
        text = "×"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(Color.parseColor("#CC3B2B28"))
        }
        setOnClickListener {
          draftImages.remove(path)
          refreshThumbnailsStrip()
        }
      }
      val badgeSize = dp(20f)
      wrapper.addView(
        removeBadge,
        FrameLayout.LayoutParams(badgeSize, badgeSize).apply {
          gravity = Gravity.TOP or Gravity.END
          topMargin = dp(3f)
          rightMargin = dp(3f)
        },
      )

      container.addView(
        wrapper,
        LinearLayout.LayoutParams(sizePx, sizePx).apply {
          rightMargin = dp(8f)
        },
      )
    }
  }

  private fun dismissFloatingCard(restoreBubble: Boolean) {
    val view = floatingCardView
    if (view != null) {
      try {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(view.windowToken, 0)
      } catch (_: Throwable) {
      }
      try {
        windowManager?.removeView(view)
      } catch (_: Throwable) {
      }
    }
    floatingCardView = null
    floatingCardParams = null
    cardTitleInput = null
    cardBodyInput = null
    cardThumbContainer = null
    cardThumbScroll = null
    if (restoreBubble) {
      bubbleView?.visibility = View.VISIBLE
      bubbleView?.alpha = 1f
      scheduleIdleDim()
    }
  }

  /** 在当前 App 上方原地保存笔记并自动合回悬浮球，完全不打断当前页面！ */
  private fun saveFloatingDraftInPlace() {
    syncDraftFromCardInputs()
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    if (title.isEmpty() && body.isEmpty() && images.isEmpty()) {
      Toast.makeText(this, "请先输入内容或截取图片", Toast.LENGTH_SHORT).show()
      return
    }
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      title = title,
      text = body,
      imagePaths = images,
      openEditor = false,
    )
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    dismissFloatingCard(restoreBubble = true)
    MainActivity.tryDispatchPendingQuickNotes()
    Toast.makeText(this, "已保存至花笺 ✓", Toast.LENGTH_SHORT).show()
  }

  /** 携带当前草稿与截图一键转入花笺全屏完整编辑器。 */
  private fun openFullEditorWithDraft() {
    syncDraftFromCardInputs()
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    dismissFloatingCard(restoreBubble = false)
    applyBubbleVisibility(false)
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      title = title,
      text = body,
      imagePaths = images,
      openEditor = true,
    )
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

  override fun onDestroy() {
    if (activeService?.get() === this) {
      activeService = null
    }
    cancelIdleDim()
    snapAnimator?.cancel()
    dismissQuickMenu()
    dismissFloatingCard(restoreBubble = false)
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

    fun onScreenshotCaptured(filePath: String) {
      activeService?.get()?.handleScreenshotCaptured(filePath)
    }

    fun onScreenshotCancelled() {
      activeService?.get()?.handleScreenshotCancelled()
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
        NativeDiagLogger.error(context, TAG, "start FloatingBubbleService failed", error)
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
  { name: "NativeDiagLogger.kt", content: nativeDiagLoggerKotlin },
  { name: "ScreenCaptureService.kt", content: screenCaptureServiceKotlin },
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
