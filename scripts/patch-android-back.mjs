#!/usr/bin/env node
/**
 * Android 原生胶水补丁（v1.5.1）：
 * - FV 风格可自由缩放高宽 & 可拖动悬浮笔记窗（记忆尺寸）；
 * - 悬浮窗内置四大媒体按钮：选图 / 粘贴剪贴板图片 / 选音频文件 / 现场录音（MediaRecorder .m4a）；
 * - Android 11+ 无弹窗快捷截屏服务 FloralAccessibilityService（彻底解决三星 S24U 反复授权与黑屏）；
 * - 旧版 Android MediaProjection 截屏自动跳过全黑首帧；
 * - 零 ANR 生命周期 + 统一崩溃日志落盘 + 全路径返回键拦截 + 备份 FileProvider 分享。
 *
 * 用法：FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/patch-android-back.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = process.env.FLORAL_ANDROID_BUILD_DIR || "E:/android-build";
const pkgDir = "app/src/main/java/com/suji/notes";

const nativeDiagLoggerKotlin = `package com.suji.notes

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

const accessibilityServiceKotlin = `package com.suji.notes

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream

/**
 * v1.5.1 / v2.4.0：参考 FV 悬浮球的 Android 11+ 官方无障碍快捷截屏服务。
 *
 * 相比 MediaProjection：
 * - 开启一次后永久免授权弹窗，不再每次截屏都弹系统录屏确认框；
 * - 直接从 SurfaceFlinger 抓取全屏 HardwareBuffer，彻底根治三星 S24U（One UI / Android 14+）
 *   单应用投射导致的黑屏问题；
 * - 不监听任何页面事件、不读取任何输入框或节点树，仅在用户主动点截屏时触发；
 * - v2.4.0：配合 Manifest android:exported="true" + 强引用生命周期管理 + onRebind 恢复，
 *   并提供系统设置开关状态检测，避免进程重建或升级后无障碍连接莫名掉落。
 */
class FloralAccessibilityService : AccessibilityService() {
  override fun onServiceConnected() {
    super.onServiceConnected()
    activeService = this
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService connected (sdk=\${Build.VERSION.SDK_INT})")
    MainActivity.notifyFloatingStateIfAlive()
  }

  override fun onRebind(intent: Intent?) {
    super.onRebind(intent)
    activeService = this
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService rebind (sdk=\${Build.VERSION.SDK_INT})")
    MainActivity.notifyFloatingStateIfAlive()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // 刻意留空：仅使用 canTakeScreenshot 能力，不采集任何事件。
  }

  override fun onInterrupt() {
    // 无状态，无需处理。
  }

  override fun onUnbind(intent: Intent?): Boolean {
    if (activeService === this) {
      activeService = null
    }
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService unbind")
    MainActivity.notifyFloatingStateIfAlive()
    return true
  }

  override fun onDestroy() {
    if (activeService === this) {
      activeService = null
    }
    MainActivity.notifyFloatingStateIfAlive()
    super.onDestroy()
  }

  companion object {
    private const val TAG = "FloralA11yShot"
    private val ui = Handler(Looper.getMainLooper())

    @Volatile
    private var activeService: FloralAccessibilityService? = null

    fun isSupported(): Boolean = Build.VERSION.SDK_INT >= 30

    fun isReady(): Boolean = isSupported() && activeService != null

    /** 检测系统设置里是否已开启「素记快捷截屏」开关（用于区分「未开启」与「已开但被系统休眠暂停」）。 */
    fun isEnabledInSystemSettings(context: Context): Boolean {
      return try {
        val enabled = Settings.Secure.getString(
          context.contentResolver,
          Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        val pkg = context.packageName
        enabled.split(':').any { entry ->
          val trimmed = entry.trim()
          trimmed.startsWith("$pkg/") && trimmed.contains("FloralAccessibilityService")
        }
      } catch (_: Throwable) {
        false
      }
    }

    fun getState(context: Context): String {
      if (isReady()) return "ready"
      if (isSupported() && isEnabledInSystemSettings(context)) return "stalled"
      return "off"
    }

    fun openAccessibilitySettings(context: Context) {
      try {
        val stalled = isSupported() && activeService == null && isEnabledInSystemSettings(context)
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        Toast.makeText(
          context,
          if (stalled) {
            "「素记快捷截屏」被系统休眠暂停：请先关闭再重新开启一次（建议同时将素记电池设为不受限制）"
          } else {
            "请开启「已安装的应用 → 素记快捷截屏」（三星若置灰：应用信息右上角⋮→允许受限设置）"
          },
          Toast.LENGTH_LONG,
        ).show()
      } catch (err: Throwable) {
        NativeDiagLogger.error(context, TAG, "openAccessibilitySettings failed", err)
      }
    }

    fun takeScreenshotNow(
      onCaptured: (String) -> Unit,
      onFailed: (String) -> Unit,
    ) {
      if (Build.VERSION.SDK_INT < 30) {
        onFailed("当前系统版本低于 Android 11")
        return
      }
      val svc = activeService
      if (svc == null) {
        onFailed("尚未开启「素记快捷截屏」无障碍服务")
        return
      }
      try {
        svc.takeScreenshot(
          Display.DEFAULT_DISPLAY,
          svc.mainExecutor,
          object : TakeScreenshotCallback {
            override fun onSuccess(screenshot: ScreenshotResult) {
              val hwBuffer = screenshot.hardwareBuffer
              val colorSpace = screenshot.colorSpace
              Thread {
                var softwareBitmap: Bitmap? = null
                try {
                  val wrapped = Bitmap.wrapHardwareBuffer(hwBuffer, colorSpace)
                  if (wrapped == null) {
                    ui.post { onFailed("系统未返回有效截屏图像") }
                    return@Thread
                  }
                  softwareBitmap = wrapped.copy(Bitmap.Config.ARGB_8888, false)
                  wrapped.recycle()
                } catch (err: Throwable) {
                  NativeDiagLogger.error(svc, TAG, "wrapHardwareBuffer failed", err)
                  ui.post { onFailed("截屏图像转换失败") }
                  return@Thread
                } finally {
                  try {
                    hwBuffer.close()
                  } catch (_: Throwable) {
                  }
                }

                val bmp = softwareBitmap
                if (bmp == null) {
                  ui.post { onFailed("截屏位图为空") }
                  return@Thread
                }
                val outFile = File(svc.cacheDir, "quick_shot_\${System.currentTimeMillis()}.png")
                val ok = try {
                  FileOutputStream(outFile).use { fos ->
                    bmp.compress(Bitmap.CompressFormat.PNG, 95, fos)
                    fos.flush()
                  }
                  true
                } catch (err: Throwable) {
                  NativeDiagLogger.error(svc, TAG, "save a11y screenshot failed", err)
                  false
                } finally {
                  bmp.recycle()
                }

                ui.post {
                  if (ok && outFile.exists() && outFile.length() > 0L) {
                    NativeDiagLogger.log(svc, TAG, "a11y screenshot ok: \${outFile.absolutePath} (\${outFile.length()} B)")
                    onCaptured(outFile.absolutePath)
                  } else {
                    onFailed("保存截屏失败")
                  }
                }
              }.start()
            }

            override fun onFailure(errorCode: Int) {
              val reason = when (errorCode) {
                ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "截屏太频繁，请间隔 1 秒后再试"
                ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS -> "请重新授权「素记快捷截屏」"
                ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> "当前页面禁止系统截屏（受保护窗口）"
                else -> "系统截屏失败（代码 $errorCode）"
              }
              NativeDiagLogger.error(svc, TAG, "takeScreenshot onFailure code=$errorCode ($reason)")
              ui.post { onFailed(reason) }
            }
          },
        )
      } catch (err: Throwable) {
        NativeDiagLogger.error(svc, TAG, "takeScreenshot threw", err)
        onFailed("调用系统截屏失败")
      }
    }
  }
}
`;

const floatingMediaPickerKotlin = `package com.suji.notes

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileOutputStream

/**
 * 透明中转页：供悬浮窗内选择相册图片、音频文件或申请麦克风录音权限，
 * 完成后立即把本地临时文件路径回传给 FloatingBubbleService 并退场。
 */
class FloatingMediaPickerActivity : Activity() {
  private var mode: String = MODE_PICK_IMAGE

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    mode = intent?.getStringExtra(EXTRA_MODE) ?: MODE_PICK_IMAGE
    when (mode) {
      MODE_PICK_IMAGE -> launchDocumentPicker("image/*", REQ_PICK_IMAGE)
      MODE_PICK_AUDIO -> launchDocumentPicker("audio/*", REQ_PICK_AUDIO)
      MODE_REQUEST_MIC -> requestMicPermission()
      else -> finishNoAnim()
    }
  }

  private fun launchDocumentPicker(mime: String, reqCode: Int) {
    try {
      val picker = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = mime
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
      }
      @Suppress("DEPRECATION")
      startActivityForResult(picker, reqCode)
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "launchDocumentPicker($mime) failed", err)
      FloatingBubbleService.onMediaPickerCancelled()
      finishNoAnim()
    }
  }

  private fun requestMicPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
      checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    ) {
      FloatingBubbleService.onMicPermissionResult(true)
      finishNoAnim()
      return
    }
    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == REQ_MIC) {
      val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
      FloatingBubbleService.onMicPermissionResult(granted)
    }
    finishNoAnim()
  }

  @Deprecated("Activity result")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (resultCode != RESULT_OK || data == null) {
      FloatingBubbleService.onMediaPickerCancelled()
      finishNoAnim()
      return
    }

    val uris = mutableListOf<Uri>()
    data.clipData?.let { clip ->
      for (i in 0 until clip.itemCount) {
        clip.getItemAt(i)?.uri?.let { uris.add(it) }
      }
    }
    if (uris.isEmpty()) {
      data.data?.let { uris.add(it) }
    }

    val isAudio = requestCode == REQ_PICK_AUDIO
    val prefix = if (isAudio) "float_audio" else "float_img"
    val fallbackExt = if (isAudio) "m4a" else "png"
    val copied = mutableListOf<String>()

    for ((idx, uri) in uris.withIndex()) {
      try {
        val mime = contentResolver.getType(uri) ?: ""
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
          ?.lowercase()
          ?.takeIf { it.isNotBlank() }
          ?: fallbackExt
        val outFile = File(cacheDir, "\${prefix}_\${System.currentTimeMillis()}_\${idx}.$ext")
        contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(outFile).use { output ->
            input.copyTo(output)
            output.flush()
          }
        }
        if (outFile.exists() && outFile.length() > 0L) {
          copied.add(outFile.absolutePath)
        }
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "copy picked media failed", err)
      }
    }

    if (copied.isNotEmpty()) {
      if (isAudio) {
        FloatingBubbleService.onAudiosPicked(copied)
      } else {
        FloatingBubbleService.onImagesPicked(copied)
      }
    } else {
      FloatingBubbleService.onMediaPickerCancelled()
    }
    finishNoAnim()
  }

  private fun finishNoAnim() {
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }

  companion object {
    private const val TAG = "FloralMediaPicker"
    private const val EXTRA_MODE = "mode"
    private const val MODE_PICK_IMAGE = "pick_image"
    private const val MODE_PICK_AUDIO = "pick_audio"
    private const val MODE_REQUEST_MIC = "request_mic"
    private const val REQ_PICK_IMAGE = 17341
    private const val REQ_PICK_AUDIO = 17342
    private const val REQ_MIC = 17343

    private fun launch(context: Context, mode: String) {
      val intent = Intent(context, FloatingMediaPickerActivity::class.java).apply {
        putExtra(EXTRA_MODE, mode)
        addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_NO_ANIMATION or
            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
        )
      }
      context.startActivity(intent)
    }

    fun pickImages(context: Context) = launch(context, MODE_PICK_IMAGE)
    fun pickAudios(context: Context) = launch(context, MODE_PICK_AUDIO)
    fun requestMic(context: Context) = launch(context, MODE_REQUEST_MIC)
  }
}
`;

const screenCaptureServiceKotlin = `package com.suji.notes

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Color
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
import java.util.concurrent.atomic.AtomicInteger

/**
 * 旧版 Android (<11) 的 MediaProjection 截屏兜底页。
 * Android 11+（含三星 S24U）默认改用无弹窗、无黑屏的 FloralAccessibilityService。
 */
class ScreenCaptureActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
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
      ScreenCaptureService.startCapture(this, resultCode, data)
    } else {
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

class ScreenCaptureService : Service() {
  private val ui = Handler(Looper.getMainLooper())
  private var projection: MediaProjection? = null
  private var virtualDisplay: VirtualDisplay? = null
  private var imageReader: ImageReader? = null
  private val finished = AtomicBoolean(false)
  private val blackSkipped = AtomicInteger(0)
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
      finishWithCancel()
      return START_NOT_STICKY
    }

    ui.postDelayed({ beginCapture(resultCode, data) }, 280L)
    val timeout = Runnable {
      if (finished.compareAndSet(false, true)) {
        cleanupResources()
        Toast.makeText(this, "截屏超时，建议开启「素记快捷截屏」无障碍服务", Toast.LENGTH_SHORT).show()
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
      val ch = NotificationChannel(CHANNEL_ID, "素记截屏速记", NotificationManager.IMPORTANCE_LOW)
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
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      try {
        startForeground(NOTIFICATION_ID, notification)
      } catch (_: Throwable) {
      }
    }
  }

  private fun isFrameAllBlack(bmp: Bitmap): Boolean {
    val stepX = (bmp.width / 8).coerceAtLeast(1)
    val stepY = (bmp.height / 8).coerceAtLeast(1)
    var y = stepY / 2
    while (y < bmp.height) {
      var x = stepX / 2
      while (x < bmp.width) {
        val p = bmp.getPixel(x, y)
        if (Color.red(p) > 4 || Color.green(p) > 4 || Color.blue(p) > 4) {
          return false
        }
        x += stepX
      }
      y += stepY
    }
    return true
  }

  private fun beginCapture(resultCode: Int, data: Intent) {
    if (finished.get()) return
    try {
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val mp = mgr.getMediaProjection(resultCode, data) ?: run {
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
      val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
      imageReader = reader
      reader.setOnImageAvailableListener({ r ->
        val img = try { r.acquireLatestImage() } catch (_: Throwable) { null } ?: return@setOnImageAvailableListener
        if (finished.get()) {
          img.close()
          return@setOnImageAvailableListener
        }
        try {
          val plane = img.planes[0]
          val rowPadding = plane.rowStride - plane.pixelStride * width
          val raw = Bitmap.createBitmap(width + rowPadding / plane.pixelStride, height, Bitmap.Config.ARGB_8888)
          raw.copyPixelsFromBuffer(plane.buffer)
          img.close()
          val cropped = if (raw.width != width || raw.height != height) {
            Bitmap.createBitmap(raw, 0, 0, width, height).also { raw.recycle() }
          } else {
            raw
          }
          // 跳过 VirtualDisplay 首帧未合成的纯黑帧（最多跳过 5 帧）
          if (isFrameAllBlack(cropped) && blackSkipped.incrementAndGet() <= 5) {
            cropped.recycle()
            return@setOnImageAvailableListener
          }
          if (!finished.compareAndSet(false, true)) {
            cropped.recycle()
            return@setOnImageAvailableListener
          }
          timeoutRunnable?.let { ui.removeCallbacks(it); timeoutRunnable = null }
          cleanupResources()
          Thread {
            val outFile = File(cacheDir, "quick_shot_\${System.currentTimeMillis()}.png")
            val ok = try {
              FileOutputStream(outFile).use { fos ->
                cropped.compress(Bitmap.CompressFormat.PNG, 95, fos)
                fos.flush()
              }
              true
            } catch (_: Throwable) {
              false
            } finally {
              cropped.recycle()
            }
            ui.post {
              if (ok && outFile.exists()) {
                FloatingBubbleService.onScreenshotCaptured(outFile.absolutePath)
              } else {
                FloatingBubbleService.onScreenshotCancelled()
              }
              stopSelf()
            }
          }.start()
        } catch (_: Throwable) {
          try { img.close() } catch (_: Throwable) {}
          finishWithCancel()
        }
      }, ui)

      virtualDisplay = mp.createVirtualDisplay(
        "FloralQuickShot",
        width,
        height,
        dm.densityDpi,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        reader.surface,
        null,
        ui,
      )
    } catch (_: Throwable) {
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
    try { virtualDisplay?.release() } catch (_: Throwable) {}
    virtualDisplay = null
    try { imageReader?.setOnImageAvailableListener(null, null); imageReader?.close() } catch (_: Throwable) {}
    imageReader = null
    try { projection?.stop() } catch (_: Throwable) {}
    projection = null
  }

  override fun onDestroy() {
    timeoutRunnable?.let { ui.removeCallbacks(it); timeoutRunnable = null }
    cleanupResources()
    super.onDestroy()
  }

  companion object {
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
      } catch (_: Throwable) {
        FloatingBubbleService.onScreenshotCancelled()
      }
    }
  }
}
`;

const mainActivityKotlin = `package com.suji.notes

import android.app.UiModeManager
import android.app.WallpaperManager
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.util.TypedValue
import android.view.Choreographer
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference

class FrameGuardBridge(
  private val onCover: (String?) -> Unit,
  private val onRelease: () -> Unit,
) {
  @JavascriptInterface
  fun cover(paperHex: String?) {
    Log.i(MainActivity.TAG, "cover from js")
    onCover(paperHex)
  }

  @JavascriptInterface
  fun release() {
    Log.i(MainActivity.TAG, "release from js")
    onRelease()
  }
}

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
  fun setEnabled(enabled: Boolean): Boolean = activity.handleFloatingToggle(enabled)

  @JavascriptInterface
  fun requestPermission() {
    activity.openOverlayPermissionSettings(autoEnableAfterGrant = true)
  }

  @JavascriptInterface
  fun collapseToBubble(): Boolean = activity.collapseToFloatingBubble()

  @JavascriptInterface
  fun takePendingQuickNotes(): String = FloatingBubbleStore.takePendingJson(activity)

  @JavascriptInterface
  fun takePendingShortcut(): String = activity.consumePendingShortcut()

  @JavascriptInterface
  fun readClipboardImage(): String = activity.readClipboardImageJson()

  @JavascriptInterface
  fun shareBackupFile(filePath: String): Boolean = activity.shareBackupZipFile(filePath)

  @JavascriptInterface
  fun sharePosterImage(filePath: String): Boolean = activity.sharePosterImageFile(filePath)

  @JavascriptInterface
  fun savePosterToGallery(filePath: String): Boolean = activity.savePosterToGallery(filePath)

  @JavascriptInterface
  fun isQuickScreenshotReady(): Boolean = FloralAccessibilityService.isReady()

  @JavascriptInterface
  fun getQuickScreenshotState(): String = FloralAccessibilityService.getState(activity)

  @JavascriptInterface
  fun openQuickScreenshotSettings() {
    FloralAccessibilityService.openAccessibilitySettings(activity)
  }

  @JavascriptInterface
  fun isIgnoringBatteryOptimizations(): Boolean = activity.isIgnoringBatteryOptimizations()

  @JavascriptInterface
  fun openBatteryOptimizationSettings() {
    activity.openBatteryOptimizationSettings()
  }

  @JavascriptInterface
  fun setPaperTheme(
    paper: String,
    paperWarm: String,
    paperDeep: String,
    ink: String,
    inkSoft: String,
    accent: String,
    accentMist: String,
    isDark: Boolean,
  ) {
    FloatingBubbleStore.saveThemePalette(
      activity,
      paper,
      paperWarm,
      paperDeep,
      ink,
      inkSoft,
      accent,
      accentMist,
      isDark,
    )
    activity.applySavedThemePalette()
  }

  @JavascriptInterface
  fun setThemeMode(mode: String) {
    // v3.2.1：仅持久化偏好，切主题期间不在前台调用 UiModeManager.setApplicationNightMode，
    // 彻底消除三星 One UI 等系统实时重配夜间模式引发的切纸色暴卡与半黑半白撕裂；
    // 真正切入后台（onStop）时再一次性写入系统服务，确保下次冷启开屏明暗精准匹配。
    FloatingBubbleStore.saveThemeOption(activity, mode)
  }

  @JavascriptInterface
  fun isBiometricAvailable(): Boolean = activity.isBiometricAvailable()

  @JavascriptInterface
  fun authenticateBiometric(requestId: String, title: String, subtitle: String) {
    activity.authenticateBiometric(requestId, title, subtitle)
  }

  @JavascriptInterface
  fun setSecureScreen(enabled: Boolean) {
    activity.setSecureScreen(enabled)
  }

  @JavascriptInterface
  fun hapticFeedback(kind: String) {
    activity.performHaptic(kind)
  }

  @JavascriptInterface
  fun getMonetSeedHex(): String = activity.getMonetSeedHex()
}

/**
 * v3.0.0：素记 (Suji) 冷启动原生矢量印徽视图（零文字，叠层素纸 + 右上角竹青折角），
 * 与桌面/手机应用图标几何完全一致，自动适配深浅五套东方纸色。
 */
private class SujiLaunchEmblemView(
  context: Context,
  private val theme: FloatingThemePalette,
) : View(context) {
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val rect = RectF()
  private val path = Path()

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val s = minOf(width, height).toFloat()
    if (s <= 4f) return
    val ox = (width - s) / 2f
    val oy = (height - s) / 2f

    // 1. 圆角温润底座
    val pad = s * 0.03f
    rect.set(ox + pad, oy + pad, ox + s - pad, oy + s - pad)
    val plateR = (s - pad * 2f) * 0.24f
    fillPaint.shader = LinearGradient(
      rect.left, rect.top, rect.right, rect.bottom,
      if (theme.isDark) Color.parseColor("#2A2F2C") else Color.parseColor("#FBF9F4"),
      if (theme.isDark) Color.parseColor("#1F2422") else Color.parseColor("#ECE6D8"),
      Shader.TileMode.CLAMP,
    )
    canvas.drawRoundRect(rect, plateR, plateR, fillPaint)
    fillPaint.shader = null
    strokePaint.color = Color.argb(42, Color.red(theme.accent), Color.green(theme.accent), Color.blue(theme.accent))
    strokePaint.strokeWidth = (s * 0.018f).coerceAtLeast(1f)
    canvas.drawRoundRect(rect, plateR, plateR, strokePaint)

    // 2. 后层微倾素纸
    canvas.save()
    canvas.rotate(-6f, ox + s * 0.45f, oy + s * 0.53f)
    rect.set(ox + s * 0.22f, oy + s * 0.26f, ox + s * 0.69f, oy + s * 0.82f)
    fillPaint.color = if (theme.isDark) Color.parseColor("#343B37") else Color.parseColor("#E4DED0")
    canvas.drawRoundRect(rect, s * 0.08f, s * 0.08f, fillPaint)
    canvas.restore()

    // 3. 前层主纸（右上角斜折切角）
    val fx0 = ox + s * 0.28f
    val fy0 = oy + s * 0.19f
    val fx1 = ox + s * 0.78f
    val fy1 = oy + s * 0.82f
    val fold = s * 0.175f
    val fr = s * 0.082f

    path.reset()
    path.moveTo(fx0 + fr, fy0)
    path.lineTo(fx1 - fold, fy0)
    path.lineTo(fx1, fy0 + fold)
    path.lineTo(fx1, fy1 - fr)
    path.quadTo(fx1, fy1, fx1 - fr, fy1)
    path.lineTo(fx0 + fr, fy1)
    path.quadTo(fx0, fy1, fx0, fy1 - fr)
    path.lineTo(fx0, fy0 + fr)
    path.quadTo(fx0, fy0, fx0 + fr, fy0)
    path.close()

    fillPaint.shader = LinearGradient(
      fx0, fy0, fx1, fy1,
      if (theme.isDark) Color.parseColor("#3B423E") else Color.WHITE,
      if (theme.isDark) Color.parseColor("#2E3531") else Color.parseColor("#F5F1E7"),
      Shader.TileMode.CLAMP,
    )
    canvas.drawPath(path, fillPaint)
    fillPaint.shader = null
    strokePaint.color = Color.argb(46, Color.red(theme.accent), Color.green(theme.accent), Color.blue(theme.accent))
    strokePaint.strokeWidth = (s * 0.015f).coerceAtLeast(1f)
    canvas.drawPath(path, strokePaint)

    // 4. 三条极简墨线
    val lx = fx0 + s * 0.09f
    val lh = s * 0.036f
    fillPaint.color = Color.argb(215, Color.red(theme.accent), Color.green(theme.accent), Color.blue(theme.accent))
    rect.set(lx, fy0 + s * 0.23f, lx + (fx1 - fx0) * 0.36f, fy0 + s * 0.23f + lh)
    canvas.drawRoundRect(rect, lh / 2f, lh / 2f, fillPaint)

    val softInk = if (theme.isDark) Color.parseColor("#98ADA0") else Color.parseColor("#466853")
    fillPaint.color = Color.argb(95, Color.red(softInk), Color.green(softInk), Color.blue(softInk))
    rect.set(lx, fy0 + s * 0.34f, lx + (fx1 - fx0) * 0.62f, fy0 + s * 0.34f + lh * 0.85f)
    canvas.drawRoundRect(rect, lh / 2f, lh / 2f, fillPaint)

    fillPaint.color = Color.argb(65, Color.red(softInk), Color.green(softInk), Color.blue(softInk))
    rect.set(lx, fy0 + s * 0.43f, lx + (fx1 - fx0) * 0.48f, fy0 + s * 0.43f + lh * 0.85f)
    canvas.drawRoundRect(rect, lh / 2f, lh / 2f, fillPaint)

    // 5. 标志性竹青折角
    val flapR = s * 0.048f
    path.reset()
    path.moveTo(fx1 - fold, fy0)
    path.lineTo(fx1, fy0 + fold)
    path.lineTo(fx1 - fold + flapR, fy0 + fold)
    path.quadTo(fx1 - fold, fy0 + fold, fx1 - fold, fy0 + fold - flapR)
    path.close()
    fillPaint.shader = LinearGradient(
      fx1 - fold, fy0, fx1, fy0 + fold,
      Color.parseColor("#4C9166"),
      theme.accent,
      Shader.TileMode.CLAMP,
    )
    canvas.drawPath(path, fillPaint)
    fillPaint.shader = null
  }
}

class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null
  private var frameGuard: FrameLayout? = null
  private var launchEmblemContainer: LinearLayout? = null
  private val ui = Handler(Looper.getMainLooper())
  private var safetyHide: Runnable? = null
  private var pendingColdRelease: Runnable? = null

  @Volatile
  private var guardColorHex = "#f6f3ec"
  @Volatile
  private var holdingForContent = false
  @Volatile
  private var coldLaunchActive = false
  @Volatile
  private var coldLaunchStartMs = 0L
  @Volatile
  private var splashHoldStartMs = 0L
  @Volatile
  private var splashStillHeld = false
  @Volatile
  private var pendingEnableOverlay = false
  @Volatile
  private var lastBackHandledMs = 0L
  @Volatile
  private var pendingShortcutAction: String? = null
  @Volatile
  private var launchedViaShortcut = false

  override fun onCreate(savedInstanceState: Bundle?) {
    // v3.2.2：同步标记前台并立即隐藏悬浮球（零 ui.post 延迟），彻底消除冷启动悬浮球闪现
    FloatingBubbleService.setAppInForeground(true)
    NativeDiagLogger.installUncaughtExceptionHandler(applicationContext)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeInstance = WeakReference(this)
    NativeDiagLogger.log(this, TAG, "MainActivity.onCreate")
    val savedTheme = FloatingBubbleStore.loadThemePalette(this)
    guardColorHex = String.format("#%06X", 0xFFFFFF and savedTheme.paper)
    applyWindowPaperPalette(savedTheme.paper, savedTheme.isDark)
    val initAction = intent?.action
    launchedViaShortcut = initAction == ACTION_QUICK_VOICE || initAction == ACTION_QUICK_NEW_NOTE
    // v3.2.2：全版本在 WebView 冷启初始化期间以柔和原生素纸印徽承接系统开屏，
    // 告别笔记本图标消失后的生硬白屏空等；首帧就绪即 220ms 柔和绽放消散直入卡片墙。
    val useInlineEmblem = !launchedViaShortcut
    coldLaunchActive = true
    coldLaunchStartMs = SystemClock.uptimeMillis()
    holdingForContent = true
    installSplashTransition()
    installFrameGuard(savedTheme)
    installImeInsetsGuard()
    applyShowGuard(showLaunchEmblem = useInlineEmblem)
    armSafetyHide(if (launchedViaShortcut) 1200L else 1800L)
    installBackDispatcherGuard()
    handleIncomingShareIntent(intent)
    handleShortcutIntent(intent)
    // 将非首帧关键的磁盘写入、壁纸莫奈取色记录与悬浮球后台保活检查延后至首帧绘制后，避免拖慢冷启动。
    ui.post {
      if (isFinishing || isDestroyed) return@post
      writeLocalDeviceModelHint()
      reactivateFloatingBubbleIfEnabled(showImmediately = false)
      val initialSeed = getMonetSeedHex()
      if (initialSeed.isNotEmpty()) {
        lastMonetSeedHex = initialSeed
      }
    }
  }

  override fun onStart() {
    super.onStart()
    FloatingBubbleService.setAppInForeground(true)
  }

  override fun onContentChanged() {
    super.onContentChanged()
    if (coldLaunchActive || holdingForContent) {
      ensureFrameGuardAttached()
    }
  }

  private fun installSplashTransition() {
    if (Build.VERSION.SDK_INT >= 31) {
      try {
        splashStillHeld = false
        splashScreen.setOnExitAnimationListener { splashView ->
          splashView.animate()
            .alpha(0f)
            .setDuration(130L)
            .setInterpolator(DecelerateInterpolator(1.6f))
            .withEndAction {
              try { splashView.remove() } catch (_: Throwable) {}
            }
            .start()
        }
      } catch (_: Throwable) {
      }
    }
  }

  private fun writeLocalDeviceModelHint() {
    try {
      val brand = (Build.MANUFACTURER ?: "").trim()
      val model = (Build.MODEL ?: "").trim()
      val friendly = when {
        model.isEmpty() && brand.isEmpty() -> "Android 手机"
        brand.isEmpty() -> model
        model.isEmpty() -> brand
        model.startsWith(brand, ignoreCase = true) -> model
        else -> "$brand $model"
      }
      val dataPath = applicationContext.applicationInfo?.dataDir
      val baseDir = if (!dataPath.isNullOrBlank()) File(dataPath) else filesDir
      val syncDir = File(baseDir, "sync")
      if (!syncDir.exists()) syncDir.mkdirs()
      val outFile = File(syncDir, "local-device-model.txt")
      if (!outFile.exists() || outFile.readText(Charsets.UTF_8).trim() != friendly) {
        outFile.writeText(friendly, Charsets.UTF_8)
      }
    } catch (_: Throwable) {
    }
  }

  fun isIgnoringBatteryOptimizations(): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        pm?.isIgnoringBatteryOptimizations(packageName) == true
      } else {
        true
      }
    } catch (_: Throwable) {
      false
    }
  }

  fun openBatteryOptimizationSettings() {
    ui.post {
      if (isFinishing || isDestroyed) return@post
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
          startActivity(intent)
          Toast.makeText(this, "找到「素记」并设为「不限制 / 不优化」即可稳固无障碍截屏", Toast.LENGTH_LONG).show()
          return@post
        }
      } catch (_: Throwable) {
      }
      try {
        val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        startActivity(fallback)
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "openBatteryOptimizationSettings failed", err)
      }
    }
  }

  fun applySavedThemePalette() {
    ui.post {
      if (isFinishing || isDestroyed) return@post
      val th = FloatingBubbleStore.loadThemePalette(this)
      guardColorHex = String.format("#%06X", 0xFFFFFF and th.paper)
      applyWindowPaperPalette(th.paper, th.isDark)
      FloatingBubbleService.refreshTheme()
    }
  }

  /**
   * v3.0.3：Android 12+ 官方应用级明暗持久化（UiModeManager.setApplicationNightMode）。
   * 写入后由系统服务持久化记住：即便彻底杀进程冷启动、素记代码尚未运行，
   * SystemUI 也能在第 0ms 直接读取与用户纸色明暗一致的浅/深系统开屏，根治深色系统下黑底硬切亮绿爆闪。
   */
  fun applyApplicationNightMode(mode: String, sync: Boolean = false) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val task = Runnable {
      if (!sync && (isFinishing || isDestroyed)) return@Runnable
      try {
        val normalized = when (mode.trim().lowercase()) {
          "light" -> "light"
          "dark" -> "dark"
          else -> "system"
        }
        if (FloatingBubbleStore.loadAppliedNightMode(this) == normalized) return@Runnable
        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager ?: return@Runnable
        val target = when (normalized) {
          "light" -> UiModeManager.MODE_NIGHT_NO
          "dark" -> UiModeManager.MODE_NIGHT_YES
          else -> UiModeManager.MODE_NIGHT_AUTO
        }
        uiModeManager.setApplicationNightMode(target)
        FloatingBubbleStore.saveAppliedNightMode(this, normalized)
        NativeDiagLogger.log(this, TAG, "setApplicationNightMode($normalized -> $target)")
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "setApplicationNightMode failed", err)
      }
    }
    if (sync && Looper.myLooper() == Looper.getMainLooper()) {
      task.run()
    } else {
      ui.post(task)
    }
  }

  /** v3.1.0：判断设备是否具备可用的生物识别（指纹 / 面容），无需引入额外 AndroidX 依赖。 */
  @Suppress("DEPRECATION")
  fun isBiometricAvailable(): Boolean {
    return try {
      when {
        Build.VERSION.SDK_INT >= 30 -> {
          val bm = getSystemService(BiometricManager::class.java)
          bm?.canAuthenticate(
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
              BiometricManager.Authenticators.BIOMETRIC_WEAK
          ) == BiometricManager.BIOMETRIC_SUCCESS
        }
        Build.VERSION.SDK_INT == 29 -> {
          val bm = getSystemService(BiometricManager::class.java)
          bm?.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS
        }
        Build.VERSION.SDK_INT == 28 -> {
          packageManager.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
        }
        else -> false
      }
    } catch (_: Throwable) {
      false
    }
  }

  /** v3.1.0：唤起 Android 原生系统指纹 / 面容验证对话框，结果回调至 window.__sujiBiometricResult。 */
  @Suppress("DEPRECATION")
  fun authenticateBiometric(requestId: String, title: String, subtitle: String) {
    ui.post {
      if (isFinishing || isDestroyed) {
        deliverBiometricResult(requestId, false, "activity_destroyed")
        return@post
      }
      if (Build.VERSION.SDK_INT < 28 || !isBiometricAvailable()) {
        deliverBiometricResult(requestId, false, "unavailable")
        return@post
      }
      try {
        val builder = BiometricPrompt.Builder(this)
          .setTitle(title.ifBlank { "开启素记暗匣" })
          .setSubtitle(subtitle.ifBlank { "验证指纹或面容以查看私密笔记" })
          .setNegativeButton("改用 PIN 码", mainExecutor) { _, _ ->
            deliverBiometricResult(requestId, false, "fallback_pin")
          }
        if (Build.VERSION.SDK_INT >= 30) {
          builder.setAllowedAuthenticators(
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
              BiometricManager.Authenticators.BIOMETRIC_WEAK
          )
        }
        val prompt = builder.build()
        val signal = CancellationSignal()
        prompt.authenticate(
          signal,
          mainExecutor,
          object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
              deliverBiometricResult(requestId, true, "")
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
              deliverBiometricResult(requestId, false, errString?.toString() ?: "error_$errorCode")
            }

            override fun onAuthenticationFailed() {
              // 允许用户重试指纹，不提前关闭弹窗
            }
          }
        )
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "authenticateBiometric failed", err)
        deliverBiometricResult(requestId, false, err.message ?: "exception")
      }
    }
  }

  private fun deliverBiometricResult(requestId: String, ok: Boolean, reason: String) {
    ui.post {
      val wv = appWebView ?: return@post
      val idJson = JSONObject.quote(requestId)
      val reasonJson = JSONObject.quote(reason)
      wv.evaluateJavascript(
        "(function(){ try { if (typeof window.__sujiBiometricResult === 'function') window.__sujiBiometricResult($idJson, $ok, $reasonJson); } catch(e){} })()",
        null,
      )
    }
  }

  /**
   * v3.2.1：真实壁纸莫奈取色（优先 WallpaperManager.getWallpaperColors(FLAG_SYSTEM)，API 27+ 免权限，
   * 兼容深棕/摩卡/大地色等低明度壁纸主色；其次探测 Android 12+ system_accent1_500/600/accent3_500；
   * 若壁纸本身为极简石墨灰/黑白无彩色，忠实返回由前端生成高级钛灰墨韵，不再强拐成竹青绿）。
   */
  @Volatile private var lastMonetSeedHex: String = ""
  @Volatile private var lastLoggedMonetHex: String = ""

  private fun pickVibrantWallpaperColor(colors: android.app.WallpaperColors): Int? {
    val candidates = listOfNotNull(colors.primaryColor, colors.secondaryColor, colors.tertiaryColor)
    if (candidates.isEmpty()) return null
    val hsv = FloatArray(3)
    var bestFallback: Int? = null
    var bestSat = -1f
    for (c in candidates) {
      val argb = c.toArgb()
      Color.colorToHSV(argb, hsv)
      val sat = hsv[1]
      val value = hsv[2]
      // 优先挑选彩度鲜明、非纯黑纯白的壁纸主/辅色（放宽暗色暖棕/大地壁纸的亮度下限至 0.08）
      if (sat >= 0.14f && value >= 0.08f && value <= 0.98f) {
        return argb
      }
      if (sat > bestSat && value >= 0.07f) {
        bestSat = sat
        bestFallback = argb
      }
    }
    return if (bestSat >= 0.055f) bestFallback else null
  }

  fun getMonetSeedHex(): String {
    var pickedHex = ""
    var source = "none"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      try {
        val wm = WallpaperManager.getInstance(this)
        val wpColors = wm?.getWallpaperColors(WallpaperManager.FLAG_SYSTEM)
        if (wpColors != null) {
          val picked = pickVibrantWallpaperColor(wpColors)
          if (picked != null) {
            pickedHex = String.format("#%06X", 0xFFFFFF and picked)
            source = "WallpaperManager"
          }
        }
      } catch (_: Throwable) {
      }
    }
    if (pickedHex.isEmpty() && Build.VERSION.SDK_INT >= 31) {
      val accentResIds = intArrayOf(
        android.R.color.system_accent1_500,
        android.R.color.system_accent1_600,
        android.R.color.system_accent3_500,
      )
      val hsv = FloatArray(3)
      var fallbackHex = ""
      for (resId in accentResIds) {
        try {
          val colorInt = resources.getColor(resId, theme)
          val hex = String.format("#%06X", 0xFFFFFF and colorInt)
          if (fallbackHex.isEmpty()) fallbackHex = hex
          Color.colorToHSV(colorInt, hsv)
          if (hsv[1] >= 0.10f) {
            pickedHex = hex
            source = "system_accent"
            break
          }
        } catch (_: Throwable) {
        }
      }
      if (pickedHex.isEmpty() && fallbackHex.isNotEmpty()) {
        pickedHex = fallbackHex
        source = "system_accent_neutral"
      }
    }
    if (pickedHex.isNotEmpty() && pickedHex != lastLoggedMonetHex) {
      lastLoggedMonetHex = pickedHex
      NativeDiagLogger.log(this, TAG, "monetSeed=$pickedHex (source=$source)")
    }
    return pickedHex
  }

  private fun notifyMonetSeedIfChanged() {
    val current = getMonetSeedHex()
    if (current.isEmpty() || current == lastMonetSeedHex) return
    lastMonetSeedHex = current
    val view = appWebView ?: return
    val escaped = JSONObject.quote(current)
    ui.post {
      try {
        view.evaluateJavascript(
          "(function(){ try { window.dispatchEvent(new CustomEvent('suji-monet-changed', { detail: $escaped })); } catch (e) {} })()",
          null
        )
      } catch (_: Throwable) {
      }
    }
  }

  /** v3.1.0：进入私密暗匣或查看私密笔记时动态开启 FLAG_SECURE，防系统截屏与多任务后台缩略图泄露。 */
  fun setSecureScreen(enabled: Boolean) {
    ui.post {
      if (isFinishing || isDestroyed) return@post
      try {
        if (enabled) {
          window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
          window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
      } catch (_: Throwable) {
      }
    }
  }

  /** v3.1.0：轻量触感反馈（深拉越界开匣、长按 Logo 暗门）。 */
  fun performHaptic(kind: String) {
    ui.post {
      try {
        val code = if (kind == "confirm" && Build.VERSION.SDK_INT >= 30) {
          HapticFeedbackConstants.CONFIRM
        } else {
          HapticFeedbackConstants.LONG_PRESS
        }
        window?.decorView?.performHapticFeedback(code)
      } catch (_: Throwable) {
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun applyWindowPaperPalette(paperColor: Int, isDark: Boolean) {
    try {
      window?.decorView?.setBackgroundColor(paperColor)
      window?.statusBarColor = paperColor
      window?.navigationBarColor = paperColor
      window?.let { w ->
        val controller = WindowInsetsControllerCompat(w, w.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
      }
      frameGuard?.setBackgroundColor(paperColor)
      appWebView?.setBackgroundColor(paperColor)
    } catch (_: Throwable) {
    }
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
    handleShortcutIntent(intent)
    FloatingBubbleService.setBubbleVisible(false)
    dispatchPendingQuickNotesToJs()
  }

  private fun handleShortcutIntent(intent: Intent?) {
    val action = intent?.action ?: return
    val mapped = when (action) {
      ACTION_QUICK_VOICE -> "quick_voice"
      ACTION_QUICK_NEW_NOTE -> "quick_new_note"
      else -> return
    }
    intent.action = null
    pendingShortcutAction = mapped
    NativeDiagLogger.log(this, TAG, "received app shortcut -> $mapped")
    dispatchPendingShortcutToJs(mapped)
  }

  fun consumePendingShortcut(): String {
    val current = pendingShortcutAction ?: return ""
    pendingShortcutAction = null
    return current
  }

  private fun dispatchPendingShortcutToJs(action: String) {
    ui.post {
      val view = appWebView ?: return@post
      if (isFinishing || isDestroyed) return@post
      view.evaluateJavascript(
        "(function(){ try { if (window.__sujiShortcut) { return window.__sujiShortcut('$action') === true; } } catch(e){} return false; })()",
      ) { result ->
        if (result == "true" && pendingShortcutAction == action) {
          pendingShortcutAction = null
        }
      }
    }
  }

  private fun handleIncomingShareIntent(intent: Intent?) {
    if (intent == null || intent.action != Intent.ACTION_SEND) return
    val mime = intent.type ?: ""
    if (!mime.startsWith("image/")) return

    @Suppress("DEPRECATION")
    val uri: Uri? = if (Build.VERSION.SDK_INT >= 33) {
      intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    } else {
      intent.getParcelableExtra(Intent.EXTRA_STREAM)
    }
    if (uri == null) return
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
        startActivity(Intent.createChooser(sendIntent, "保存或分享素记全量备份"))
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "shareBackupZipFile failed", err)
        Toast.makeText(this, "备份已生成，调起系统分享失败", Toast.LENGTH_SHORT).show()
      }
    }
    return true
  }

  fun sharePosterImageFile(filePath: String): Boolean {
    val file = File(filePath)
    if (!file.exists()) {
      NativeDiagLogger.error(this, TAG, "sharePosterImageFile missing file: $filePath")
      return false
    }
    ui.post {
      try {
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
          type = "image/png"
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_SUBJECT, file.name)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(sendIntent, "分享素记长图"))
      } catch (err: Throwable) {
        NativeDiagLogger.error(this, TAG, "sharePosterImageFile failed", err)
        Toast.makeText(this, "长图已生成，调起系统分享失败", Toast.LENGTH_SHORT).show()
      }
    }
    return true
  }

  /**
   * v3.2.0：直接将生成的素记长图写入系统相册（Pictures/素记/）。
   * Android 10+ (API 29+) 使用 MediaStore 零权限直存，无需弹出系统分享面板。
   */
  fun savePosterToGallery(filePath: String): Boolean {
    val file = File(filePath)
    if (!file.exists() || file.length() <= 0L) {
      NativeDiagLogger.error(this, TAG, "savePosterToGallery missing file: $filePath")
      return false
    }
    return try {
      val displayName = file.name.ifBlank { "素记长图_\${System.currentTimeMillis()}.png" }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, displayName)
          put(MediaStore.Images.Media.MIME_TYPE, "image/png")
          put(MediaStore.Images.Media.RELATIVE_PATH, "\${Environment.DIRECTORY_PICTURES}/素记")
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val resolver = contentResolver
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("MediaStore insert returned null")
        try {
          resolver.openOutputStream(uri)?.use { out ->
            file.inputStream().use { input -> input.copyTo(out) }
            out.flush()
          } ?: throw IllegalStateException("openOutputStream returned null")
          values.clear()
          values.put(MediaStore.Images.Media.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
        } catch (writeErr: Throwable) {
          try { resolver.delete(uri, null, null) } catch (_: Throwable) {}
          throw writeErr
        }
        NativeDiagLogger.log(this, TAG, "savePosterToGallery ok (MediaStore): $displayName")
        true
      } else {
        @Suppress("DEPRECATION")
        val picturesDir = File(
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
          "素记",
        )
        if (!picturesDir.exists()) picturesDir.mkdirs()
        val dest = File(picturesDir, displayName)
        file.inputStream().use { input ->
          FileOutputStream(dest).use { out ->
            input.copyTo(out)
            out.flush()
          }
        }
        MediaScannerConnection.scanFile(this, arrayOf(dest.absolutePath), arrayOf("image/png"), null)
        NativeDiagLogger.log(this, TAG, "savePosterToGallery ok (legacy): \${dest.absolutePath}")
        true
      }
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "savePosterToGallery failed", err)
      false
    }
  }

  private fun installFrameGuard(theme: FloatingThemePalette) {
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    fun dp(value: Int): Int = (value * density).toInt()

    val guard = FrameLayout(this).apply {
      contentDescription = "floral-frame-guard"
      setBackgroundColor(theme.paper)
      isClickable = false
      isFocusable = false
      elevation = dp(999).toFloat()
      visibility = View.GONE
    }

    val emblemWrap = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      visibility = View.GONE
    }

    val emblemView = SujiLaunchEmblemView(this, theme).apply {
      elevation = dp(6).toFloat()
    }
    emblemWrap.addView(emblemView, LinearLayout.LayoutParams(dp(74), dp(74)))

    val brandTitle = TextView(this).apply {
      text = "素记"
      setTextColor(theme.ink)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
      typeface = Typeface.create(Typeface.SERIF, Typeface.NORMAL)
      letterSpacing = 0.24f
      gravity = Gravity.CENTER
    }
    emblemWrap.addView(
      brandTitle,
      LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(16) },
    )

    val brandSub = TextView(this).apply {
      text = "素纸轻记 · 纯粹本地"
      setTextColor(
        Color.argb(
          180,
          Color.red(theme.inkSoft),
          Color.green(theme.inkSoft),
          Color.blue(theme.inkSoft),
        ),
      )
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      letterSpacing = 0.14f
      gravity = Gravity.CENTER
    }
    emblemWrap.addView(
      brandSub,
      LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(6) },
    )

    guard.addView(
      emblemWrap,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      ).apply { bottomMargin = dp(24) },
    )

    launchEmblemContainer = emblemWrap
    frameGuard = guard
    ensureFrameGuardAttached()
  }

  /**
   * v3.0.2：把启动帘直接挂到 window.decorView 顶层（而非 android.R.id.content）。
   * WryActivity 在初始化 WebView 后调用 setContentView(webView) 会清空 android.R.id.content，
   * 挂在 decorView 上即可彻底免疫被摘除导致的「印徽闪一下后黑/白空屏 500ms」。
   */
  private fun ensureFrameGuardAttached() {
    val host = (window?.decorView as? ViewGroup)
      ?: findViewById<ViewGroup>(android.R.id.content)
      ?: return
    val guard = frameGuard ?: return
    val existingParent = guard.parent as? ViewGroup
    if (existingParent !== host) {
      existingParent?.removeView(guard)
      host.addView(
        guard,
        FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
        ),
      )
    }
    guard.bringToFront()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    val savedTheme = FloatingBubbleStore.loadThemePalette(this)
    webView.setBackgroundColor(savedTheme.paper)
    // v1.9.0：彻底禁用 Android WebView 原生整页双指缩放，避免双指放大字号时整块 UI 被放大
    webView.settings.setSupportZoom(false)
    webView.settings.builtInZoomControls = false
    webView.settings.displayZoomControls = false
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
    // 保持既有启动帘置顶，不再重置 coldLaunchStartMs 或重播印徽动画
    ensureFrameGuardAttached()
    ui.post { ensureFrameGuardAttached() }
    injectStatusBarInset()
    findViewById<ViewGroup>(android.R.id.content)?.let { ViewCompat.requestApplyInsets(it) }
  }

  /**
   * v2.0.0：Android 15/16 Edge-to-Edge 软键盘 Insets 守卫。
   * 当编辑模式弹出输入法时，严格把根容器底部内边距收缩至键盘顶缘，顶部始终钉死为 0
   * （状态栏安全高度由前端 --floral-status-bar-top 承接），彻底杜绝窗口整体上移盖住状态栏及中间大留白。
   */
  private fun installImeInsetsGuard() {
    val contentView = findViewById<ViewGroup>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val statusBars = windowInsets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars())
      val navBars = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars())
      val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
      val bottomInset = maxOf(ime.bottom, navBars.bottom)
      if (view.paddingBottom != bottomInset || view.paddingTop != 0) {
        view.setPadding(0, 0, 0, bottomInset)
      }
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      val topCssPx = (statusBars.top / density).toInt().coerceIn(24, 72)
      val imeOpen = ime.bottom > (navBars.bottom + (80 * density).toInt())
      val safeBottomCssPx = if (imeOpen) 0 else (navBars.bottom / density).toInt().coerceIn(0, 48)
      appWebView?.evaluateJavascript(
        "(function(){try{var r=document.documentElement;r.style.setProperty('--floral-status-bar-top','\${topCssPx}px');r.style.setProperty('--floral-safe-bottom','\${safeBottomCssPx}px');r.setAttribute('data-ime-open','\${if (imeOpen) "true" else "false"}');}catch(e){}})()",
        null,
      )
      windowInsets
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  /** 将真实系统状态栏高度（CSS px）注入前端，确保三星 S24U 等挖孔屏下图片编辑器与顶栏绝不顶到状态栏。 */
  private fun injectStatusBarInset() {
    ui.post {
      val view = appWebView ?: return@post
      if (isFinishing || isDestroyed) return@post
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      var topPx = 0
      if (Build.VERSION.SDK_INT >= 30) {
        val insets = window?.decorView?.rootWindowInsets
        if (insets != null) {
          topPx = insets.getInsetsIgnoringVisibility(android.view.WindowInsets.Type.statusBars()).top
        }
      }
      if (topPx <= 0) {
        val resId = resources.getIdentifier("status_bar_height", "dimen", "android")
        if (resId > 0) {
          topPx = resources.getDimensionPixelSize(resId)
        }
      }
      val topCssPx = (topPx / density).toInt().coerceIn(24, 72)
      view.evaluateJavascript(
        "(function(){ try { document.documentElement.style.setProperty('--floral-status-bar-top', '\${topCssPx}px'); } catch(e){} })()",
        null,
      )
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
    // v3.2.2：在设置页打开开关时仅静默启动服务，绝不在素记前台突然弹出悬浮球挡住界面，切出应用后自动浮现
    FloatingBubbleService.start(this, showBubble = false)
    FloatingBubbleService.setBubbleVisible(false)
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
    if (splashStillHeld) {
      // Android 12+ 系统开屏仍在承接中：立即唤醒 OnPreDrawListener 放行并直接撤除内部纯色帘，
      // 由系统开屏单段平滑放大淡出到已经画好的瀑布流页面，彻底消灭中间空白断层。
      ui.postAtFrontOfQueue {
        if (isFinishing || isDestroyed) return@postAtFrontOfQueue
        coldLaunchActive = false
        safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
        frameGuard?.apply {
          animate().cancel()
          visibility = View.GONE
          alpha = 1f
        }
        findViewById<View>(android.R.id.content)?.let { content ->
          content.invalidate()
          content.requestLayout()
        }
      }
      return
    }
    if (coldLaunchActive) {
      val elapsed = SystemClock.uptimeMillis() - coldLaunchStartMs
      // v3.0.3：Android 12+ 已由系统开屏呈现品牌标，WebView 就绪后 0ms 立即淡出（合并单段开屏）；
      // 桌面图标长按快捷方式同样 0ms 直放；仅 Android 11 及以下保留 200ms 轻展停留。
      val minHoldMs = if (launchedViaShortcut || pendingShortcutAction != null || Build.VERSION.SDK_INT >= 31) {
        0L
      } else {
        200L
      }
      val extraHold = (minHoldMs - elapsed).coerceAtLeast(0L)
      if (extraHold > 0L) {
        ui.post {
          pendingColdRelease?.let { ui.removeCallbacks(it) }
          val task = Runnable {
            pendingColdRelease = null
            applyHideGuard(animated = true)
          }
          pendingColdRelease = task
          ui.postDelayed(task, extraHold)
        }
      } else {
        hideGuard(animated = true)
      }
      return
    }
    hideGuard(animated = false)
  }

  private fun applyShowGuard(showLaunchEmblem: Boolean = false) {
    safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
    pendingColdRelease?.let { ui.removeCallbacks(it); pendingColdRelease = null }
    val guard = frameGuard ?: return
    ensureFrameGuardAttached()
    guard.animate().cancel()
    guard.alpha = 1f
    guard.scaleX = 1f
    guard.scaleY = 1f
    guard.setBackgroundColor(Color.parseColor(guardColorHex))
    if (guard.visibility != View.VISIBLE) {
      guard.visibility = View.VISIBLE
      guard.bringToFront()
    }
    val emblem = launchEmblemContainer
    if (emblem != null) {
      emblem.animate().cancel()
      if (showLaunchEmblem) {
        emblem.visibility = View.VISIBLE
        if (Build.VERSION.SDK_INT >= 31) {
          // v3.2.2：Android 12+ 紧贴系统开屏平滑接力（无生硬下沉跳入），以克制呼吸微缩放柔化 WebView 冷启等待感
          emblem.alpha = 1f
          emblem.scaleX = 0.96f
          emblem.scaleY = 0.96f
          emblem.translationY = 0f
          emblem.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(420L)
            .setInterpolator(DecelerateInterpolator(2.0f))
            .start()
        } else {
          val density = resources.displayMetrics.density.coerceAtLeast(1f)
          emblem.alpha = 0f
          emblem.scaleX = 0.92f
          emblem.scaleY = 0.92f
          emblem.translationY = 10f * density
          emblem.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .translationY(0f)
            .setDuration(280L)
            .setInterpolator(DecelerateInterpolator(2.2f))
            .start()
        }
      } else {
        emblem.visibility = View.GONE
      }
    }
    guard.invalidate()
  }

  private fun showGuard() {
    if (Looper.myLooper() == Looper.getMainLooper()) applyShowGuard(showLaunchEmblem = false)
    else ui.postAtFrontOfQueue { applyShowGuard(showLaunchEmblem = false) }
  }

  private fun applyHideGuard(animated: Boolean = false) {
    safetyHide?.let { ui.removeCallbacks(it); safetyHide = null }
    pendingColdRelease?.let { ui.removeCallbacks(it); pendingColdRelease = null }
    val guard = frameGuard ?: return
    val wasCold = coldLaunchActive
    coldLaunchActive = false
    if (!animated || !wasCold || guard.visibility != View.VISIBLE) {
      guard.animate().cancel()
      guard.visibility = View.GONE
      guard.alpha = 1f
      guard.scaleX = 1f
      guard.scaleY = 1f
      launchEmblemContainer?.apply {
        animate().cancel()
        visibility = View.GONE
      }
      return
    }
    Log.i(TAG, "coldLaunch veil dissolving after \${SystemClock.uptimeMillis() - coldLaunchStartMs}ms")
    appWebView?.evaluateJavascript(
      "(function(){ try { window.dispatchEvent(new Event('floral-launch-reveal')); } catch(e){} })()",
      null,
    )
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val interp = DecelerateInterpolator(2.0f)
    val fastShortcut = launchedViaShortcut || pendingShortcutAction != null
    launchedViaShortcut = false
    launchEmblemContainer?.let { emblem ->
      emblem.animate().cancel()
      emblem.animate()
        .alpha(0f)
        .scaleX(1.06f)
        .scaleY(1.06f)
        .translationY(-10f * density)
        .setDuration(if (fastShortcut) 100L else 200L)
        .setInterpolator(interp)
        .start()
    }
    guard.animate().cancel()
    guard.animate()
      .alpha(0f)
      .setDuration(if (fastShortcut) 110L else 220L)
      .setInterpolator(DecelerateInterpolator(1.8f))
      .withEndAction {
        guard.visibility = View.GONE
        guard.alpha = 1f
        guard.scaleX = 1f
        guard.scaleY = 1f
        launchEmblemContainer?.visibility = View.GONE
      }
      .start()
  }

  private fun hideGuard(animated: Boolean = false) {
    if (Looper.myLooper() == Looper.getMainLooper()) applyHideGuard(animated)
    else ui.postAtFrontOfQueue { applyHideGuard(animated) }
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
        hideGuard(animated = coldLaunchActive)
      }
      safetyHide = runnable
      ui.postDelayed(runnable, delayMs)
    }
  }

  override fun onPause() {
    FloatingBubbleService.setAppInForeground(false)
    // v3.1.0：切后台/息屏立即通知前端对已解锁的私密暗匣自动落锁
    appWebView?.evaluateJavascript(
      "(function(){ try { window.dispatchEvent(new Event('suji-app-background')); } catch(e){} })()",
      null,
    )
    // v3.0.2：退出/切后台不再盖白帘，让系统原生退场动画直接顺滑缩小真实界面，彻底消除「先白屏再退出」
    if (
      FloatingBubbleService.isEnabled(this) &&
      !FloatingBubbleStore.isTemporarilyDismissed(this) &&
      FloatingBubbleService.canDrawOverlays(this)
    ) {
      FloatingBubbleService.setBubbleVisible(true)
    }
    super.onPause()
  }

  override fun onStop() {
    FloatingBubbleService.setAppInForeground(false)
    super.onStop()
    // v3.2.2：同步写入应用级明暗模式给 SystemUI（避免 ui.post 在划卡强杀时丢失），
    // 供下次冷启匹配系统开屏；绝不在设置页切换纸色期间实时触发系统 UiModeManager 配置重载。
    val savedTheme = FloatingBubbleStore.loadThemePalette(this)
    val persistedOption = FloatingBubbleStore.loadThemeOption(this)
    val effectiveOption = persistedOption ?: if (savedTheme.isDark) "dark" else "light"
    applyApplicationNightMode(effectiveOption, sync = true)
  }

  override fun onResume() {
    FloatingBubbleService.setAppInForeground(true)
    super.onResume()
    activeInstance = WeakReference(this)
    if (pendingEnableOverlay && FloatingBubbleService.canDrawOverlays(this)) {
      pendingEnableOverlay = false
      FloatingBubbleService.setEnabledPref(this, true)
      FloatingBubbleStore.setTemporarilyDismissed(this, false)
      // v3.0.2：授权返回素记前台时仅静默启动服务、暂不弹出悬浮球遮挡设置页，切出素记时自动浮现
      FloatingBubbleService.start(this, showBubble = false)
      FloatingBubbleService.setBubbleVisible(false)
      notifyFloatingStateChanged()
      Toast.makeText(this, "速记悬浮球已开启，切出素记时自动出现", Toast.LENGTH_SHORT).show()
      ui.postDelayed({
        appWebView?.requestLayout()
        appWebView?.invalidate()
      }, 60L)
    } else {
      reactivateFloatingBubbleIfEnabled(showImmediately = false)
      FloatingBubbleService.setBubbleVisible(false)
      notifyFloatingStateChanged()
    }
    injectStatusBarInset()
    dispatchPendingQuickNotesToJs()
    notifyMonetSeedIfChanged()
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
    // v3.0.2：不盖遮罩直接退回桌面，让 Android 系统缩放动画自然收起当前笔记界面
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
    ui.removeCallbacksAndMessages(null)
    safetyHide = null
    pendingColdRelease = null
    frameGuard?.animate()?.cancel()
    launchEmblemContainer?.animate()?.cancel()
    try {
      appWebView?.removeJavascriptInterface("FloralFrameGuard")
      appWebView?.removeJavascriptInterface("FloralFloating")
    } catch (_: Throwable) {}
    super.onDestroy()
    if (activeInstance?.get() === this) {
      activeInstance = null
    }
    appWebView = null
    launchEmblemContainer = null
    frameGuard = null
  }

  companion object {
    const val TAG = "FloralFrameGuard"
    const val ACTION_QUICK_VOICE = "com.suji.notes.ACTION_QUICK_VOICE"
    const val ACTION_QUICK_NEW_NOTE = "com.suji.notes.ACTION_QUICK_NEW_NOTE"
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

const floatingServiceKotlin = `package com.suji.notes

import android.Manifest
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.DisplayMetrics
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
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.hypot

data class FloatingLocalNote(
  val id: String,
  val title: String,
  val preview: String,
  val category: String,
  val updatedAt: String,
  val kind: String,
  val fileName: String,
  val pinned: Boolean = false,
  val masked: Boolean = false,
)

data class FloatingLoadedNoteBody(
  val plainText: String,
  val hasEmbeddedMedia: Boolean,
  val mediaCount: Int,
)

/**
 * 直接只读读取素记本地 metadata.json 与 notes/ 文件，供悬浮窗内「笔记列表」秒开浏览与检索，
 * 写入一律走 FloatingBubbleStore -> MainActivity -> Rust NoteStore，避免并发写冲突。
 */
object FloatingLocalNoteReader {
  private fun dataDir(context: Context): File {
    val path = context.applicationContext.applicationInfo?.dataDir
    if (!path.isNullOrBlank()) {
      val f = File(path)
      if (f.exists()) return f
    }
    return context.applicationContext.filesDir
  }

  private fun stripBom(raw: String): String =
    if (raw.startsWith("\\uFEFF")) raw.substring(1) else raw

  fun listNotes(context: Context): List<FloatingLocalNote> {
    return try {
      val metaFile = File(dataDir(context), "metadata.json")
      if (!metaFile.exists()) return emptyList()
      val raw = stripBom(metaFile.readText(Charsets.UTF_8))
      val root = JSONObject(raw)
      val arr = root.optJSONArray("notes") ?: return emptyList()
      val seen = HashSet<String>()
      val out = ArrayList<FloatingLocalNote>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val deletedAt = obj.optString("deletedAt", "")
        if (deletedAt.isNotBlank() && deletedAt != "null") continue
        // v3.1.0：悬浮窗内笔记列表严禁暴露暗匣笔记，防窥遮罩笔记隐藏正文摘要
        val privacy = obj.optString("privacy", "").trim()
        if (privacy == "vault") continue
        val id = obj.optString("id", "").trim()
        if (id.isEmpty() || !seen.add(id)) continue
        out.add(
          FloatingLocalNote(
            id = id,
            title = obj.optString("title", ""),
            preview = if (privacy == "masked") "私密内容已隐藏" else obj.optString("preview", ""),
            category = obj.optString("category", ""),
            updatedAt = obj.optString("updatedAt", ""),
            kind = obj.optString("kind", "markdown").ifBlank { "markdown" },
            fileName = obj.optString("fileName", ""),
            pinned = obj.optBoolean("pinned", false),
            masked = privacy == "masked",
          )
        )
      }
      out.sortWith(compareByDescending<FloatingLocalNote> { it.pinned }.thenByDescending { it.updatedAt })
      out
    } catch (_: Throwable) {
      emptyList()
    }
  }

  private fun findNoteFile(notesRoot: File, note: FloatingLocalNote): File? {
    if (note.fileName.isNotBlank()) {
      if (note.category.isNotBlank()) {
        val inCat = File(File(notesRoot, note.category), note.fileName)
        if (inCat.isFile) return inCat
      }
      val direct = File(notesRoot, note.fileName)
      if (direct.isFile) return direct
    }
    val prefix = "\${note.id}_"
    fun scan(dir: File): File? {
      val children = dir.listFiles() ?: return null
      for (child in children) {
        if (child.isDirectory) {
          scan(child)?.let { return it }
        } else if (child.name.startsWith(prefix) && child.name.endsWith(".md")) {
          return child
        }
      }
      return null
    }
    return scan(notesRoot)
  }

  fun readNoteBody(context: Context, note: FloatingLocalNote): FloatingLoadedNoteBody {
    return try {
      val notesRoot = File(dataDir(context), "notes")
      val file = findNoteFile(notesRoot, note) ?: return FloatingLoadedNoteBody("", false, 0)
      val raw = stripBom(file.readText(Charsets.UTF_8))
      val imgTagRegex = Regex("""<img\\b[^>]*>""", RegexOption.IGNORE_CASE)
      val audioTagRegex = Regex("""<audio\\b[^>]*>[\\s\\S]*?</audio>|<audio\\b[^>]*>""", RegexOption.IGNORE_CASE)
      val mdImgRegex = Regex("""!\\[[^\\]]*\\]\\([^)]+\\)""")
      val mediaCount = imgTagRegex.findAll(raw).count() +
        audioTagRegex.findAll(raw).count() +
        mdImgRegex.findAll(raw).count()
      val hasMedia = mediaCount > 0

      val plain = if (note.kind == "plain") {
        raw
          .replace(imgTagRegex, " [图片] ")
          .replace(audioTagRegex, " [录音] ")
          .replace(Regex("""<br\\s*/?>""", RegexOption.IGNORE_CASE), "\\n")
          .replace(Regex("""</(div|p|li|h[1-6]|blockquote)>""", RegexOption.IGNORE_CASE), "\\n")
          .replace(Regex("""<[^>]+>"""), "")
          .replace("&nbsp;", " ")
          .replace("&amp;", "&")
          .replace("&lt;", "<")
          .replace("&gt;", ">")
          .replace("&quot;", "\\"")
          .replace(Regex("""\\n{3,}"""), "\\n\\n")
          .trim()
      } else {
        raw.trim()
      }
      FloatingLoadedNoteBody(plain, hasMedia, mediaCount)
    } catch (_: Throwable) {
      FloatingLoadedNoteBody("", false, 0)
    }
  }
}

/**
 * 底部栏手势容器：轻点正常触发内部按钮（截屏/清空/保存），
 * 单指在底部栏横向滑动（右滑回笔记列表 / 左滑回编辑页）直接拦截触发页面切换。
 */
private class SwipeableFooterLayout(
  context: Context,
  private val onSwipeRight: (() -> Unit)? = null,
  private val onSwipeLeft: (() -> Unit)? = null,
) : LinearLayout(context) {
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val swipeThreshold = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP, 44f, context.resources.displayMetrics
  )
  private var downX = 0f
  private var downY = 0f
  private var swiping = false

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = ev.rawX
        downY = ev.rawY
        swiping = false
      }
      MotionEvent.ACTION_MOVE -> {
        val dx = ev.rawX - downX
        val dy = ev.rawY - downY
        if (abs(dx) > touchSlop * 1.4f && abs(dx) > abs(dy) * 1.25f) {
          swiping = true
          return true
        }
      }
    }
    return false
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = ev.rawX
        downY = ev.rawY
        swiping = false
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        val dx = ev.rawX - downX
        val dy = ev.rawY - downY
        if (!swiping && abs(dx) > touchSlop * 1.4f && abs(dx) > abs(dy) * 1.25f) {
          swiping = true
        }
        if (swiping) {
          translationX = (dx * 0.18f).coerceIn(-28f, 28f)
        }
        return true
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        val dx = ev.rawX - downX
        animate().translationX(0f).setDuration(140L).start()
        if (swiping && ev.actionMasked == MotionEvent.ACTION_UP) {
          if (dx >= swipeThreshold && onSwipeRight != null) {
            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            onSwipeRight.invoke()
          } else if (dx <= -swipeThreshold && onSwipeLeft != null) {
            performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            onSwipeLeft.invoke()
          }
        }
        swiping = false
        return true
      }
    }
    return super.onTouchEvent(ev)
  }
}

data class FloatingThemePalette(
  val paper: Int,
  val paperWarm: Int,
  val paperDeep: Int,
  val ink: Int,
  val inkSoft: Int,
  val accent: Int,
  val accentMist: Int,
  val isDark: Boolean,
)

object FloatingBubbleStore {
  private const val PREFS = "floral_floating_bubble"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_TEMP_DISMISSED = "temp_dismissed"
  private const val KEY_POS_X = "pos_x"
  private const val KEY_POS_Y = "pos_y"
  private const val KEY_CARD_W = "card_w"
  private const val KEY_CARD_H = "card_h"
  private const val KEY_PENDING = "pending_quick_notes"
  private const val KEY_TH_PAPER = "th_paper"
  private const val KEY_TH_WARM = "th_warm"
  private const val KEY_TH_DEEP = "th_deep"
  private const val KEY_TH_INK = "th_ink"
  private const val KEY_TH_INK_SOFT = "th_ink_soft"
  private const val KEY_TH_ACCENT = "th_accent"
  private const val KEY_TH_MIST = "th_mist"
  private const val KEY_TH_DARK = "th_dark"
  private const val KEY_THEME_OPTION = "theme_option"
  private const val KEY_APPLIED_NIGHT_MODE = "applied_night_mode"

  private fun parseHex(hex: String?, fallback: Int): Int {
    val raw = hex?.trim().orEmpty()
    if (raw.isEmpty()) return fallback
    return try {
      Color.parseColor(raw)
    } catch (_: Throwable) {
      fallback
    }
  }

  fun saveThemePalette(
    context: Context,
    paper: String,
    paperWarm: String,
    paperDeep: String,
    ink: String,
    inkSoft: String,
    accent: String,
    accentMist: String,
    isDark: Boolean,
  ) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_TH_PAPER, paper)
      .putString(KEY_TH_WARM, paperWarm)
      .putString(KEY_TH_DEEP, paperDeep)
      .putString(KEY_TH_INK, ink)
      .putString(KEY_TH_INK_SOFT, inkSoft)
      .putString(KEY_TH_ACCENT, accent)
      .putString(KEY_TH_MIST, accentMist)
      .putBoolean(KEY_TH_DARK, isDark)
      .apply()
  }

  fun loadThemePalette(context: Context): FloatingThemePalette {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val opt = sp.getString(KEY_THEME_OPTION, null)
    val sysDark =
      (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val savedDark = sp.getBoolean(KEY_TH_DARK, sysDark)
    // 若用户选「跟随系统」（或首次未落盘）且系统已切换日夜，使用与当前系统匹配的默认东方纸色避免开屏反色爆闪
    if ((opt == null || opt == "system") && savedDark != sysDark) {
      return if (sysDark) {
        FloatingThemePalette(
          paper = Color.parseColor("#191B1D"),
          paperWarm = Color.parseColor("#222528"),
          paperDeep = Color.parseColor("#32363B"),
          ink = Color.parseColor("#E5E7EB"),
          inkSoft = Color.parseColor("#B4B9C0"),
          accent = Color.parseColor("#4FAA70"),
          accentMist = Color.parseColor("#192C21"),
          isDark = true,
        )
      } else {
        FloatingThemePalette(
          paper = Color.parseColor("#FAF7F0"),
          paperWarm = Color.parseColor("#F1ECE0"),
          paperDeep = Color.parseColor("#E2DAC7"),
          ink = Color.parseColor("#1A1A18"),
          inkSoft = Color.parseColor("#3D3D38"),
          accent = Color.parseColor("#2D5A3D"),
          accentMist = Color.parseColor("#E3EEE7"),
          isDark = false,
        )
      }
    }
    return FloatingThemePalette(
      paper = parseHex(sp.getString(KEY_TH_PAPER, null), if (savedDark) Color.parseColor("#191B1D") else Color.parseColor("#FAF7F0")),
      paperWarm = parseHex(sp.getString(KEY_TH_WARM, null), if (savedDark) Color.parseColor("#222528") else Color.parseColor("#F1ECE0")),
      paperDeep = parseHex(sp.getString(KEY_TH_DEEP, null), if (savedDark) Color.parseColor("#32363B") else Color.parseColor("#E2DAC7")),
      ink = parseHex(sp.getString(KEY_TH_INK, null), if (savedDark) Color.parseColor("#E5E7EB") else Color.parseColor("#1A1A18")),
      inkSoft = parseHex(sp.getString(KEY_TH_INK_SOFT, null), if (savedDark) Color.parseColor("#B4B9C0") else Color.parseColor("#3D3D38")),
      accent = parseHex(sp.getString(KEY_TH_ACCENT, null), if (savedDark) Color.parseColor("#4FAA70") else Color.parseColor("#2D5A3D")),
      accentMist = parseHex(sp.getString(KEY_TH_MIST, null), if (savedDark) Color.parseColor("#192C21") else Color.parseColor("#E3EEE7")),
      isDark = savedDark,
    )
  }

  fun saveThemeOption(context: Context, option: String) {
    val clean = when (option.trim().lowercase()) {
      "light" -> "light"
      "dark" -> "dark"
      else -> "system"
    }
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_THEME_OPTION, clean)
      .apply()
  }

  fun loadThemeOption(context: Context): String? =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_THEME_OPTION, null)

  fun saveAppliedNightMode(context: Context, mode: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_APPLIED_NIGHT_MODE, mode)
      .apply()
  }

  fun loadAppliedNightMode(context: Context): String? =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_APPLIED_NIGHT_MODE, null)

  fun isEnabled(context: Context): Boolean =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

  fun setEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, enabled).apply()
  }

  fun isTemporarilyDismissed(context: Context): Boolean =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_TEMP_DISMISSED, false)

  fun setTemporarilyDismissed(context: Context, dismissed: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_TEMP_DISMISSED, dismissed).apply()
  }

  fun loadPosition(context: Context, defaultX: Int, defaultY: Int): Pair<Int, Int> {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return Pair(sp.getInt(KEY_POS_X, defaultX), sp.getInt(KEY_POS_Y, defaultY))
  }

  fun savePosition(context: Context, x: Int, y: Int) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putInt(KEY_POS_X, x).putInt(KEY_POS_Y, y).apply()
  }

  fun loadCardSize(context: Context, defaultW: Int, defaultH: Int): Pair<Int, Int> {
    val sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return Pair(sp.getInt(KEY_CARD_W, defaultW), sp.getInt(KEY_CARD_H, defaultH))
  }

  fun saveCardSize(context: Context, w: Int, h: Int) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putInt(KEY_CARD_W, w).putInt(KEY_CARD_H, h).apply()
  }

  @Synchronized
  fun enqueueQuickNote(
    context: Context,
    targetNoteId: String? = null,
    updateMode: String? = null,
    title: String = "",
    text: String = "",
    imagePaths: List<String> = emptyList(),
    audioPaths: List<String> = emptyList(),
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
    if (!targetNoteId.isNullOrBlank()) {
      item.put("targetNoteId", targetNoteId)
    }
    if (!updateMode.isNullOrBlank()) {
      item.put("updateMode", updateMode)
    }
    item.put("title", title)
    item.put("text", text)
    if (imagePaths.isNotEmpty()) {
      val imgs = JSONArray()
      for (p in imagePaths) imgs.put(p)
      item.put("imagePaths", imgs)
    }
    if (audioPaths.isNotEmpty()) {
      val auds = JSONArray()
      for (p in audioPaths) auds.put(p)
      item.put("audioPaths", auds)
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

/**
 * v3.2.1：极简磨砂玉石 / 雾黑琉璃悬浮球（告别反光塑料感，贴近现代 Apple AssistiveTouch × 东方素笺审美）：
 * - 极柔中性悬浮接触影（无浑浊彩色光晕）
 * - 干净克制的半透磨砂玉白 / 曜石雾黑圆盘，仅微染极淡主题色气韵，无卡通大白椭圆反光斑与高光点
 * - 1dp 极细微光玻璃描边（上微亮下柔暗，呈现真实切割玻璃边缘厚度）
 * - 居中绘制与素记图标一致的折角素纸标（主题主色描边 + 极淡素纸内衬 + 实心主色折角），在任意明暗背景下皆高级耐看
 */
private class BubbleButtonView(context: Context) : View(context) {
  private val dp = context.resources.displayMetrics.density
  private var themePaper: Int = FloatingBubbleStore.loadThemePalette(context).paper
  private var themeAccent: Int = FloatingBubbleStore.loadThemePalette(context).accent
  private var themeIsDark: Boolean = FloatingBubbleStore.loadThemePalette(context).isDark
  private var lastW: Int = 0
  private var lastH: Int = 0

  private val ambientShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val discBodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val outerRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1.15f * dp
  }
  private val innerHairlinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 0.7f * dp
  }
  private val pageFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1.85f * dp
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val flapFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val pagePath = Path()
  private val flapPath = Path()

  init {
    background = null
    contentDescription = "素记速记悬浮球"
  }

  fun updateTheme(th: FloatingThemePalette) {
    if (themePaper == th.paper && themeAccent == th.accent && themeIsDark == th.isDark) return
    themePaper = th.paper
    themeAccent = th.accent
    themeIsDark = th.isDark
    rebuildShaders(width, height)
    invalidate()
  }

  private fun mixColor(base: Int, target: Int, ratio: Float): Int {
    val r = (Color.red(base) * (1f - ratio) + Color.red(target) * ratio).toInt().coerceIn(0, 255)
    val g = (Color.green(base) * (1f - ratio) + Color.green(target) * ratio).toInt().coerceIn(0, 255)
    val b = (Color.blue(base) * (1f - ratio) + Color.blue(target) * ratio).toInt().coerceIn(0, 255)
    return Color.rgb(r, g, b)
  }

  private fun withAlpha(color: Int, alpha: Int): Int =
    Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

  private fun rebuildShaders(w: Int, h: Int) {
    if (w <= 0 || h <= 0) return
    val cx = w / 2f
    val cy = h / 2f
    val r = minOf(w, h) * 0.415f

    // 1. 干净柔和的悬浮接触影（纯中性炭影，无脏色光晕）
    ambientShadowPaint.shader = RadialGradient(
      cx,
      cy + 2.4f * dp,
      r * 1.18f,
      intArrayOf(
        Color.argb(if (themeIsDark) 120 else 58, 12, 14, 16),
        Color.argb(if (themeIsDark) 44 else 20, 12, 14, 16),
        Color.TRANSPARENT,
      ),
      floatArrayOf(0.58f, 0.84f, 1f),
      Shader.TileMode.CLAMP,
    )

    // 2. 克制磨砂玉石 / 曜石玻璃圆盘（上下仅 4% 细微自然漫射明暗，彻底杜绝廉价高光塑料感）
    val topSurface = if (themeIsDark) {
      mixColor(Color.parseColor("#262A2D"), themeAccent, 0.08f)
    } else {
      mixColor(Color.parseColor("#FDFDFB"), themePaper, 0.45f)
    }
    val bottomSurface = if (themeIsDark) {
      mixColor(Color.parseColor("#181B1D"), themeAccent, 0.06f)
    } else {
      mixColor(themePaper, themeAccent, 0.05f)
    }
    discBodyPaint.shader = LinearGradient(
      cx,
      cy - r,
      cx,
      cy + r,
      withAlpha(topSurface, if (themeIsDark) 216 else 224),
      withAlpha(bottomSurface, if (themeIsDark) 226 else 232),
      Shader.TileMode.CLAMP,
    )

    // 3. 1dp 极细微光切边环（顶部极细清亮，底部柔和收敛）
    outerRimPaint.shader = LinearGradient(
      cx,
      cy - r,
      cx,
      cy + r,
      if (themeIsDark) Color.argb(95, 255, 255, 255) else Color.argb(235, 255, 255, 255),
      if (themeIsDark) withAlpha(themeAccent, 90) else withAlpha(themeAccent, 68),
      Shader.TileMode.CLAMP,
    )
    innerHairlinePaint.color =
      if (themeIsDark) Color.argb(26, 255, 255, 255) else Color.argb(120, 255, 255, 255)

    // 4. 居中素记折角标配色（与当前纸色/莫奈主色严格和谐）
    val iconColor = if (themeIsDark) {
      mixColor(themeAccent, Color.WHITE, 0.24f)
    } else {
      themeAccent
    }
    strokePaint.color = iconColor
    flapFillPaint.color = iconColor
    pageFillPaint.color = withAlpha(iconColor, if (themeIsDark) 34 else 24)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    lastW = w
    lastH = h
    rebuildShaders(w, h)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 2f || h <= 2f) return
    if (width != lastW || height != lastH) {
      lastW = width
      lastH = height
      rebuildShaders(width, height)
    }
    val cx = w / 2f
    val cy = h / 2f
    val r = minOf(w, h) * 0.415f

    // 底层柔和悬浮影
    canvas.drawCircle(cx, cy + 2.4f * dp, r * 1.18f, ambientShadowPaint)

    // 磨砂玻璃圆盘主体 + 双层极细玻璃切边
    canvas.drawCircle(cx, cy, r, discBodyPaint)
    canvas.drawCircle(cx, cy, r - 0.58f * dp, outerRimPaint)
    canvas.drawCircle(cx, cy, r - 1.65f * dp, innerHairlinePaint)

    // 素记极简折角素纸标（无文字，居中，现代线条比例）
    val iconScale = r * 1.88f
    val px0 = cx - iconScale * 0.205f
    val py0 = cy - iconScale * 0.245f
    val px1 = px0 + iconScale * 0.41f
    val py1 = py0 + iconScale * 0.49f
    val fold = iconScale * 0.145f
    val cr = iconScale * 0.065f

    pagePath.reset()
    pagePath.moveTo(px0 + cr, py0)
    pagePath.lineTo(px1 - fold, py0)
    pagePath.lineTo(px1, py0 + fold)
    pagePath.lineTo(px1, py1 - cr)
    pagePath.quadTo(px1, py1, px1 - cr, py1)
    pagePath.lineTo(px0 + cr, py1)
    pagePath.quadTo(px0, py1, px0, py1 - cr)
    pagePath.lineTo(px0, py0 + cr)
    pagePath.quadTo(px0, py0, px0 + cr, py0)
    pagePath.close()

    flapPath.reset()
    flapPath.moveTo(px1 - fold, py0)
    flapPath.lineTo(px1, py0 + fold)
    flapPath.lineTo(px1 - fold, py0 + fold)
    flapPath.close()

    canvas.drawPath(pagePath, pageFillPaint)
    strokePaint.strokeWidth = 1.75f * dp
    canvas.drawPath(pagePath, strokePaint)
    canvas.drawPath(flapPath, flapFillPaint)

    val lx = px0 + iconScale * 0.085f
    val ly1 = py0 + iconScale * 0.245f
    val ly2 = py0 + iconScale * 0.345f
    strokePaint.strokeWidth = 1.45f * dp
    canvas.drawLine(lx, ly1, lx + iconScale * 0.155f, ly1, strokePaint)
    canvas.drawLine(lx, ly2, lx + iconScale * 0.23f, ly2, strokePaint)
  }
}

/** 悬浮窗右下角自由调整高宽手柄（三条柔和斜线，参考桌面/FV悬浮窗手感）。 */
private class ResizeGripView(context: Context) : View(context) {
  private val dp = context.resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.parseColor("#B5AEA0")
    style = Paint.Style.STROKE
    strokeWidth = 1.7f * dp
    strokeCap = Paint.Cap.ROUND
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width.toFloat()
    val h = height.toFloat()
    val pad = 5f * dp
    canvas.drawLine(w - pad - 11f * dp, h - pad, w - pad, h - pad - 11f * dp, paint)
    canvas.drawLine(w - pad - 6.5f * dp, h - pad, w - pad, h - pad - 6.5f * dp, paint)
    canvas.drawLine(w - pad - 2f * dp, h - pad, w - pad, h - pad - 2f * dp, paint)
  }
}

/** 自绘四大编辑器图标（图片 / 剪贴板图片 / 音频文件 / 麦克风录音），风格与素记主编辑器一致。 */
private class ToolbarIconView(
  context: Context,
  private val iconType: Int,
) : View(context) {
  private val dp = context.resources.displayMetrics.density
  var activeColor: Int = Color.parseColor("#6E6C64")
    set(value) {
      field = value
      strokePaint.color = value
      invalidate()
    }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = activeColor
    style = Paint.Style.STROKE
    strokeWidth = 1.7f * dp
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val rect = RectF()
  private val path = Path()

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val s = minOf(width, height).toFloat() * 0.56f
    val l = (width - s) / 2f
    val t = (height - s) / 2f
    val r = l + s
    val b = t + s

    when (iconType) {
      ICON_IMAGE -> {
        rect.set(l, t, r, b)
        canvas.drawRoundRect(rect, 2.5f * dp, 2.5f * dp, strokePaint)
        canvas.drawCircle(l + s * 0.30f, t + s * 0.30f, s * 0.08f, strokePaint)
        path.reset()
        path.moveTo(l + s * 0.14f, b - s * 0.12f)
        path.lineTo(l + s * 0.52f, t + s * 0.52f)
        path.lineTo(l + s * 0.72f, t + s * 0.70f)
        path.lineTo(r - s * 0.12f, t + s * 0.44f)
        canvas.drawPath(path, strokePaint)
      }
      ICON_CLIPBOARD_IMAGE -> {
        rect.set(l + s * 0.10f, t + s * 0.14f, r - s * 0.10f, b)
        canvas.drawRoundRect(rect, 2.2f * dp, 2.2f * dp, strokePaint)
        rect.set(l + s * 0.30f, t, r - s * 0.30f, t + s * 0.24f)
        canvas.drawRoundRect(rect, 1.4f * dp, 1.4f * dp, strokePaint)
        path.reset()
        path.moveTo(l + s * 0.24f, b - s * 0.22f)
        path.lineTo(l + s * 0.44f, b - s * 0.42f)
        path.lineTo(l + s * 0.58f, b - s * 0.28f)
        path.lineTo(r - s * 0.24f, b - s * 0.48f)
        canvas.drawPath(path, strokePaint)
      }
      ICON_AUDIO -> {
        path.reset()
        path.moveTo(l + s * 0.34f, b - s * 0.20f)
        path.lineTo(l + s * 0.34f, t + s * 0.16f)
        path.lineTo(r - s * 0.14f, t + s * 0.06f)
        path.lineTo(r - s * 0.14f, b - s * 0.30f)
        canvas.drawPath(path, strokePaint)
        canvas.drawCircle(l + s * 0.22f, b - s * 0.18f, s * 0.12f, strokePaint)
        canvas.drawCircle(r - s * 0.26f, b - s * 0.28f, s * 0.12f, strokePaint)
      }
      ICON_MIC -> {
        rect.set(l + s * 0.34f, t + s * 0.04f, r - s * 0.34f, t + s * 0.58f)
        canvas.drawRoundRect(rect, s * 0.16f, s * 0.16f, strokePaint)
        rect.set(l + s * 0.16f, t + s * 0.24f, r - s * 0.16f, t + s * 0.74f)
        canvas.drawArc(rect, 0f, 180f, false, strokePaint)
        canvas.drawLine(l + s * 0.5f, t + s * 0.74f, l + s * 0.5f, b - s * 0.04f, strokePaint)
      }
    }
  }

  companion object {
    const val ICON_IMAGE = 1
    const val ICON_CLIPBOARD_IMAGE = 2
    const val ICON_AUDIO = 3
    const val ICON_MIC = 4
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
    clipChildren = false
    clipToPadding = false
    // v3.0.2：为 1.22x 命中放大态与 elevation 阴影预留安全内边距，避免红圆上沿被悬浮窗边界水平裁切
    setPadding((14f * dp).toInt(), (12f * dp).toInt(), (14f * dp).toInt(), (6f * dp).toInt())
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
  private var cardShotHintBar: LinearLayout? = null
  private var micBtnContainer: LinearLayout? = null
  private var micIconView: ToolbarIconView? = null
  private var micTimerText: TextView? = null
  private var headerBackBtn: TextView? = null
  private var headerTitleText: TextView? = null
  private var headerNewBtn: TextView? = null
  private var editorPageContainer: LinearLayout? = null
  private var listPageContainer: LinearLayout? = null
  private var listItemsContainer: LinearLayout? = null
  private var listSearchInput: EditText? = null
  private var existingPreviewCard: LinearLayout? = null
  private var existingPreviewMeta: TextView? = null
  private var existingPreviewBody: TextView? = null
  private var saveBtnText: TextView? = null
  private var imageEditorOverlay: View? = null

  private var cardPageMode: Int = PAGE_EDITOR
  private var editingNoteId: String? = null
  private var editingUpdateMode: String? = null
  private var editingExistingPreview: String = ""
  private var editingExistingMediaCount: Int = 0
  private var listSearchQuery: String = ""
  private var cachedLocalNotes: List<FloatingLocalNote> = emptyList()
  private val cachedNotePlainBodies = HashMap<String, String>()

  private var draftTitle: String = ""
  private var draftBody: String = ""
  private val draftImages = mutableListOf<String>()
  private val draftAudios = mutableListOf<String>()

  // 悬浮窗内现场录音状态
  private var mediaRecorder: MediaRecorder? = null
  private var activeRecordingFile: File? = null
  private var recordingStartedAtMs: Long = 0L
  private var isRecordingAudio: Boolean = false
  private var recTickRunnable: Runnable? = null

  // v3.0.0：悬浮球一级菜单「快速录音」原地胶囊状态
  private var quickVoicePillView: View? = null
  private var quickVoiceTimerText: TextView? = null
  private var quickVoiceDotView: View? = null
  private var quickVoiceDotAnimator: ValueAnimator? = null
  private var pendingQuickVoiceAfterMic: Boolean = false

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
    startAsForeground()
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
    // v3.2.2：START_STICKY 系统重建时 intent 为 null，若素记正在前台则绝不闪现悬浮球；
    // 且当 showNow == false 时延迟至切出应用时再 wm.addView，从物理上消灭冷启悬浮球闪现。
    val showNow = if (intent == null) {
      !isAppInForeground
    } else {
      intent.getBooleanExtra(EXTRA_SHOW_BUBBLE, true) && !isAppInForeground
    }
    if (showNow) {
      ensureBubbleCreated(initialVisible = true)
      applyBubbleVisibility(true)
    } else {
      applyBubbleVisibility(false)
    }
    return START_STICKY
  }

  private fun startAsForeground(requireMic: Boolean = false) {
    val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(CHANNEL_ID, "素记速记悬浮球", NotificationManager.IMPORTANCE_LOW)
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
    val stopIntent = Intent(this, FloatingBubbleService::class.java).apply { action = ACTION_STOP }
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
      .setContentTitle(if (requireMic) "素记正在录音…" else "素记悬浮速记已就绪")
      .setContentText("点击悬浮球可呼出可调大小悬浮窗、快速录音或无弹窗截屏")
      .setContentIntent(openPi)
      .setOngoing(true)
      .addAction(stopAction)
      .build()

    try {
      if (Build.VERSION.SDK_INT >= 34) {
        val hasMicPerm = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val fgsType = if (requireMic && hasMicPerm) {
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        } else {
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        }
        startForeground(NOTIFICATION_ID, notification, fgsType)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (error: Throwable) {
      NativeDiagLogger.error(this, TAG, "startForeground fallback (requireMic=$requireMic)", error)
      try {
        if (Build.VERSION.SDK_INT >= 34) {
          startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }
      } catch (_: Throwable) {
      }
    }
  }

  private fun dp(v: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

  /**
   * v3.0.2：读取真实物理屏幕尺寸（不受系统小窗/自由窗口模式或横竖屏切换滞后影响），
   * 彻底修复「通过系统悬浮窗打开素记或横屏看视频时，速记悬浮球被困在屏幕中间」的边界错乱。
   */
  private fun realDisplaySize(): Pair<Int, Int> {
    val wm = windowManager
    if (wm != null) {
      try {
        if (Build.VERSION.SDK_INT >= 30) {
          val bounds = wm.maximumWindowMetrics.bounds
          if (bounds.width() > 0 && bounds.height() > 0) {
            return Pair(bounds.width(), bounds.height())
          }
        } else {
          val dm = DisplayMetrics()
          @Suppress("DEPRECATION")
          wm.defaultDisplay?.getRealMetrics(dm)
          if (dm.widthPixels > 0 && dm.heightPixels > 0) {
            return Pair(dm.widthPixels, dm.heightPixels)
          }
        }
      } catch (_: Throwable) {
      }
    }
    val dm = resources.displayMetrics
    return Pair(dm.widthPixels, dm.heightPixels)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ui.post {
      dismissQuickMenu()
      val wm = windowManager ?: return@post
      val (screenW, screenH) = realDisplaySize()
      val v = bubbleView
      val bp = bubbleParams
      if (v != null && bp != null) {
        val sizePx = dp(54f)
        val marginPx = dp(8f)
        bp.x = if (bp.x + sizePx / 2 < screenW / 2) {
          marginPx
        } else {
          (screenW - sizePx - marginPx).coerceAtLeast(marginPx)
        }
        bp.y = bp.y.coerceIn(dp(28f), (screenH - sizePx - dp(24f)).coerceAtLeast(dp(28f)))
        try { wm.updateViewLayout(v, bp) } catch (_: Throwable) {}
      }
      val card = floatingCardView
      val cp = floatingCardParams
      if (card != null && cp != null) {
        val maxW = (screenW - dp(12f)).coerceAtLeast(dp(264f))
        val maxH = (screenH * 0.82f).toInt().coerceAtLeast(dp(272f))
        cp.width = cp.width.coerceAtMost(maxW)
        cp.height = cp.height.coerceAtMost(maxH)
        cp.x = cp.x.coerceIn(0, (screenW - cp.width).coerceAtLeast(0))
        cp.y = cp.y.coerceIn(dp(24f), (screenH - dp(120f)).coerceAtLeast(dp(24f)))
        try { wm.updateViewLayout(card, cp) } catch (_: Throwable) {}
      }
    }
  }

  private fun overlayWindowType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

  private fun onAccentTextColor(accent: Int): Int {
    val lum = (0.299f * Color.red(accent) + 0.587f * Color.green(accent) + 0.114f * Color.blue(accent)) / 255f
    return if (lum > 0.62f) Color.parseColor("#181A18") else Color.WHITE
  }

  private fun applyBubbleVisibility(visible: Boolean) {
    val task = Runnable {
      if (!visible) {
        dismissQuickMenu()
        dismissFloatingCard(restoreBubble = false)
        dismissQuickVoicePill(restoreBubble = false)
        cancelIdleDim()
        hideTrashZone()
        bubbleView?.let { v ->
          v.visibility = View.GONE
          v.alpha = 0f
        }
        return@Runnable
      }
      if (isAppInForeground) return@Runnable
      if (bubbleView == null) {
        ensureBubbleCreated(initialVisible = true)
      }
      val v = bubbleView ?: return@Runnable
      if (floatingCardView == null && quickVoicePillView == null) {
        v.visibility = View.VISIBLE
        v.alpha = 1f
        scheduleIdleDim()
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      task.run()
    } else {
      ui.post(task)
    }
  }

  private fun applyThemeToBubble() {
    ui.post {
      val th = FloatingBubbleStore.loadThemePalette(this)
      (bubbleView as? BubbleButtonView)?.updateTheme(th)
    }
  }

  private fun ensureBubbleCreated(initialVisible: Boolean) {
    if (bubbleView != null) return
    val wm = windowManager ?: return
    val (screenW, screenH) = realDisplaySize()
    val sizePx = dp(54f)
    val marginPx = dp(8f)
    val defaultX = screenW - sizePx - marginPx
    val defaultY = (screenH * 0.42f).toInt()
    val (savedX, savedY) = FloatingBubbleStore.loadPosition(this, defaultX, defaultY)

    val params = WindowManager.LayoutParams(
      sizePx,
      sizePx,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = savedX.coerceIn(marginPx, (screenW - sizePx - marginPx).coerceAtLeast(marginPx))
      y = savedY.coerceIn(dp(48f), (screenH - sizePx - dp(72f)).coerceAtLeast(dp(48f)))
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
            val (curW, curH) = realDisplaySize()
            params.x = (startX + dx).coerceIn(0, (curW - sizePx).coerceAtLeast(0))
            params.y = (startY + dy).coerceIn(dp(28f), (curH - sizePx - dp(24f)).coerceAtLeast(dp(28f)))
            try { wm.updateViewLayout(v, params) } catch (_: Throwable) {}
            val nowInTrash = isPointInTrashZone(
              params.x + sizePx / 2f,
              params.y + sizePx / 2f,
              curW.toFloat(),
              curH.toFloat(),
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
      if (initialVisible) scheduleIdleDim()
    } catch (error: Throwable) {
      NativeDiagLogger.error(this, TAG, "addView bubble failed", error)
      stopSelf()
    }
  }

  private fun toggleQuickActionMenu() {
    if (quickMenuOverlay != null) {
      dismissQuickMenu()
      scheduleIdleDim()
      return
    }
    val wm = windowManager ?: return
    val bp = bubbleParams ?: return
    val (screenW, screenH) = realDisplaySize()
    cancelIdleDim()

    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.TRANSPARENT)
      setOnClickListener {
        dismissQuickMenu()
        scheduleIdleDim()
      }
    }

    val th = FloatingBubbleStore.loadThemePalette(this)
    val menuBgColor = (th.paper and 0x00FFFFFF) or (if (th.isDark) 0xE6000000 else 0xEC000000).toInt()
    val menuStrokeColor = if (th.isDark) Color.argb(66, 255, 255, 255) else Color.argb(205, 255, 255, 255)
    val menuCard = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(8f), dp(8f), dp(8f), dp(8f))
      background = GradientDrawable().apply {
        setColor(menuBgColor)
        cornerRadius = dp(20f).toFloat()
        setStroke(dp(1.2f).coerceAtLeast(1), menuStrokeColor)
      }
      elevation = dp(14f).toFloat()
      alpha = 0f
      scaleX = 0.92f
      scaleY = 0.92f
    }

    val onAccentFg = onAccentTextColor(th.accent)
    fun makeMenuItem(icon: String, label: String, highlight: Boolean, iconSizeSp: Float = 14f, onClick: () -> Unit): View {
      return LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(10f), dp(10f), dp(14f), dp(10f))
        background = GradientDrawable().apply {
          setColor(if (highlight) th.accent else th.paperWarm)
          cornerRadius = dp(11f).toFloat()
        }
        // v3.0.2：固定 24dp 居中图标槽，确保彩色 Emoji 与单色矢量符号的右侧文字严格笔直对齐
        val iconView = TextView(context).apply {
          text = icon
          setTextSize(TypedValue.COMPLEX_UNIT_SP, iconSizeSp)
          if (iconSizeSp > 14.5f) {
            setTextColor(if (highlight) onAccentFg else th.accent)
            typeface = Typeface.DEFAULT_BOLD
          }
          gravity = Gravity.CENTER
          includeFontPadding = false
        }
        addView(iconView, LinearLayout.LayoutParams(dp(24f), LinearLayout.LayoutParams.WRAP_CONTENT))
        addView(TextView(context).apply {
          text = label
          setTextColor(if (highlight) onAccentFg else th.ink)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
          typeface = Typeface.DEFAULT_BOLD
          setPadding(dp(6f), 0, 0, 0)
        })
        setOnClickListener {
          dismissQuickMenu()
          onClick()
        }
      }
    }

    val itemGap = dp(6f)
    menuCard.addView(
      makeMenuItem("📝", "悬浮速记", highlight = true) { showFloatingNoteCard() },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
    )
    menuCard.addView(
      makeMenuItem("🎙️", "快速录音", highlight = false) { startQuickVoiceOverlay() },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )
    menuCard.addView(
      makeMenuItem("📸", "截图速记", highlight = false) { triggerScreenshotCapture(fromCard = false) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )
    menuCard.addView(
      makeMenuItem("⤢", "全屏素记", highlight = false, iconSizeSp = 17f) { openFullEditorWithDraft() },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )

    val menuWidth = dp(146f)
    val menuHeightEst = dp(208f)
    val bubbleSize = dp(54f)
    val onRightHalf = bp.x + bubbleSize / 2 > screenW / 2
    val targetX = if (onRightHalf) {
      (bp.x - menuWidth - dp(10f)).coerceAtLeast(dp(12f))
    } else {
      (bp.x + bubbleSize + dp(10f)).coerceAtMost((screenW - menuWidth - dp(12f)).coerceAtLeast(dp(12f)))
    }
    val targetY = (bp.y - dp(44f)).coerceIn(dp(44f), (screenH - menuHeightEst - dp(44f)).coerceAtLeast(dp(44f)))

    root.addView(
      menuCard,
      FrameLayout.LayoutParams(menuWidth, FrameLayout.LayoutParams.WRAP_CONTENT).apply {
        gravity = Gravity.TOP or Gravity.START
        leftMargin = targetX
        topMargin = targetY
      },
    )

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
      menuCard.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(150L).setInterpolator(DecelerateInterpolator()).start()
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "show quickMenu failed", err)
    }
  }

  private fun dismissQuickMenu() {
    val overlay = quickMenuOverlay ?: return
    quickMenuOverlay = null
    try { windowManager?.removeView(overlay) } catch (_: Throwable) {}
  }

  /**
   * v1.5.1 重做截屏方案（兼容三星 S24U / Android 11–16）：
   * 1. Android 11+ 已开启「素记快捷截屏」无障碍服务 → 隐藏悬浮元素 180ms 后直接抓取全屏，零弹窗不黑屏！
   * 2. Android 11+ 未开启无障碍服务 → 不再弹三星反复授权+黑屏的 MediaProjection，而是弹出卡片并展开
   *    轻量引导条（一键去开启无弹窗截屏 / 立刻粘贴系统刚截的图 / 从相册选图）；
   * 3. Android 7–10（API < 30）→ 走带跳黑帧修复的 ScreenCaptureActivity。
   */
  private fun triggerScreenshotCapture(fromCard: Boolean) {
    syncDraftFromCardInputs()
    dismissQuickMenu()
    if (FloralAccessibilityService.isSupported()) {
      if (FloralAccessibilityService.isReady()) {
        dismissFloatingCard(restoreBubble = false)
        bubbleView?.visibility = View.GONE
        cancelIdleDim()
        NativeDiagLogger.log(this, TAG, "taking zero-popup screenshot via FloralAccessibilityService")
        ui.postDelayed({
          FloralAccessibilityService.takeScreenshotNow(
            onCaptured = { path -> handleScreenshotCaptured(path) },
            onFailed = { msg ->
              Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
              showFloatingNoteCard(showShotGuide = false)
            },
          )
        }, 180L)
        return
      }
      // 未开启无障碍截屏：打开悬浮窗并展开一键引导条（含直接贴系统剪贴板刚截的图）
      if (fromCard && floatingCardView != null) {
        cardShotHintBar?.visibility = View.VISIBLE
      } else {
        showFloatingNoteCard(showShotGuide = true)
      }
      return
    }

    // Android < 11 兜底走 MediaProjection
    dismissFloatingCard(restoreBubble = false)
    bubbleView?.visibility = View.GONE
    cancelIdleDim()
    ui.postDelayed({ ScreenCaptureActivity.launch(this) }, 60L)
  }

  private fun handleScreenshotCaptured(filePath: String) {
    ui.post {
      draftImages.add(filePath)
      showFloatingNoteCard(showShotGuide = false)
      Toast.makeText(this, "已截取画面 ✓", Toast.LENGTH_SHORT).show()
    }
  }

  private fun handleScreenshotCancelled() {
    ui.post {
      if (draftTitle.isNotEmpty() || draftBody.isNotEmpty() || draftImages.isNotEmpty() || draftAudios.isNotEmpty()) {
        showFloatingNoteCard(showShotGuide = false)
      } else {
        bubbleView?.visibility = View.VISIBLE
        bubbleView?.alpha = 1f
        scheduleIdleDim()
      }
    }
  }

  private fun handleImagesPicked(paths: List<String>) {
    ui.post {
      draftImages.addAll(paths)
      showFloatingNoteCard(showShotGuide = false)
    }
  }

  private fun handleAudiosPicked(paths: List<String>) {
    ui.post {
      draftAudios.addAll(paths)
      showFloatingNoteCard(showShotGuide = false)
    }
  }

  private fun handleMediaPickerCancelled() {
    ui.post {
      showFloatingNoteCard(showShotGuide = false)
    }
  }

  private fun handleMicPermissionResult(granted: Boolean) {
    ui.post {
      if (pendingQuickVoiceAfterMic) {
        pendingQuickVoiceAfterMic = false
        if (granted) {
          startQuickVoiceOverlay()
        } else {
          bubbleView?.visibility = View.VISIBLE
          bubbleView?.alpha = 1f
          scheduleIdleDim()
          Toast.makeText(this, "未授予麦克风权限，无法快速录音", Toast.LENGTH_SHORT).show()
        }
        return@post
      }
      showFloatingNoteCard(showShotGuide = false)
      if (granted) {
        startVoiceRecording()
      } else {
        Toast.makeText(this, "未授予麦克风权限，无法录音", Toast.LENGTH_SHORT).show()
      }
    }
  }

  private fun defaultVoiceNoteTitle(): String {
    return try {
      "语音随记 " + SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date())
    } catch (_: Throwable) {
      "语音随记"
    }
  }

  /**
   * v3.0.0：悬浮球一级菜单「快速录音」——留在当前应用上方弹出轻盈录音胶囊，
   * 支持随时取消、展开悬浮窗补充文字/截屏，或一键静默保存为新语音随记。
   */
  private fun startQuickVoiceOverlay() {
    dismissQuickMenu()
    if (isRecordingAudio && quickVoicePillView != null) return
    if (isRecordingAudio) stopVoiceRecording(save = true)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
      checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
    ) {
      pendingQuickVoiceAfterMic = true
      bubbleView?.visibility = View.GONE
      cancelIdleDim()
      FloatingMediaPickerActivity.requestMic(this)
      return
    }

    dismissFloatingCard(restoreBubble = false)
    bubbleView?.visibility = View.GONE
    cancelIdleDim()
    startAsForeground(requireMic = true)
    if (!startVoiceRecording(showToast = false)) {
      bubbleView?.visibility = View.VISIBLE
      bubbleView?.alpha = 1f
      scheduleIdleDim()
      return
    }
    showQuickVoicePill()
  }

  private fun showQuickVoicePill() {
    dismissQuickVoicePill(restoreBubble = false)
    val wm = windowManager ?: return
    val th = FloatingBubbleStore.loadThemePalette(this)
    val pillBgColor = (th.paper and 0x00FFFFFF) or 0xF7000000.toInt()

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16f), dp(14f), dp(16f), dp(13f))
      background = GradientDrawable().apply {
        setColor(pillBgColor)
        cornerRadius = dp(22f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), th.paperDeep)
      }
      elevation = dp(14f).toFloat()
      alpha = 0f
      translationY = dp(16f).toFloat()
    }

    // 顶部状态行：呼吸朱砂红点 + 正在录音 + 实时计时器
    val topRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val dot = View(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#D93829"))
      }
    }
    quickVoiceDotView = dot
    topRow.addView(dot, LinearLayout.LayoutParams(dp(9f), dp(9f)))

    topRow.addView(
      TextView(this).apply {
        text = "素记 · 正在录音"
        setTextColor(th.ink)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
        typeface = Typeface.DEFAULT_BOLD
        setPadding(dp(8f), 0, 0, 0)
      },
      LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
    )

    val timerView = TextView(this).apply {
      text = "00:00"
      setTextColor(Color.parseColor("#D93829"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
      typeface = Typeface.MONOSPACE
    }
    quickVoiceTimerText = timerView
    topRow.addView(timerView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    root.addView(topRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // 操作按钮行：取消 / 展开补充 / 保存
    val btnRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(12f), 0, 0)
    }
    fun makePillAction(label: String, bgColor: Int, textColor: Int, weight: Float, onClick: () -> Unit): TextView {
      return TextView(this).apply {
        text = label
        setTextColor(textColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
        background = GradientDrawable().apply {
          setColor(bgColor)
          cornerRadius = dp(12f).toFloat()
        }
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight)
      }
    }

    val cancelBtn = makePillAction("取消", th.paperWarm, th.inkSoft, 0.9f) {
      finishQuickVoiceOverlay("cancel")
    }
    val expandBtn = makePillAction("展开补充", th.accentMist, th.accent, 1.15f) {
      finishQuickVoiceOverlay("expand")
    }.apply {
      (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(8f)
    }
    val saveBtn = makePillAction("✓ 保存", th.accent, Color.WHITE, 1.05f) {
      finishQuickVoiceOverlay("save")
    }.apply {
      (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(8f)
    }

    btnRow.addView(cancelBtn)
    btnRow.addView(expandBtn)
    btnRow.addView(saveBtn)
    root.addView(btnRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    val (screenW, _) = realDisplaySize()
    val pillW = (screenW - dp(32f)).coerceAtMost(dp(320f)).coerceAtLeast(dp(260f))
    val params = WindowManager.LayoutParams(
      pillW,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
      y = dp(92f)
    }

    try {
      wm.addView(root, params)
      quickVoicePillView = root
      root.animate().alpha(1f).translationY(0f).setDuration(200L).setInterpolator(DecelerateInterpolator()).start()
      quickVoiceDotAnimator?.cancel()
      quickVoiceDotAnimator = ValueAnimator.ofFloat(1f, 0.25f, 1f).apply {
        duration = 1100L
        repeatCount = ValueAnimator.INFINITE
        addUpdateListener { anim ->
          quickVoiceDotView?.alpha = anim.animatedValue as Float
        }
        start()
      }
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "showQuickVoicePill failed", err)
      finishQuickVoiceOverlay("cancel")
    }
  }

  private fun dismissQuickVoicePill(restoreBubble: Boolean) {
    quickVoiceDotAnimator?.cancel()
    quickVoiceDotAnimator = null
    quickVoiceDotView = null
    quickVoiceTimerText = null
    val view = quickVoicePillView
    quickVoicePillView = null
    if (view != null) {
      try { windowManager?.removeView(view) } catch (_: Throwable) {}
    }
    if (restoreBubble && floatingCardView == null) {
      bubbleView?.visibility = View.VISIBLE
      bubbleView?.alpha = 1f
      scheduleIdleDim()
    }
  }

  private fun finishQuickVoiceOverlay(mode: String) {
    if (mode == "cancel") {
      stopVoiceRecording(save = false, addToDraft = false)
      startAsForeground(requireMic = false)
      dismissQuickVoicePill(restoreBubble = true)
      Toast.makeText(this, "已取消录音", Toast.LENGTH_SHORT).show()
      return
    }
    val audioPath = stopVoiceRecording(save = true, addToDraft = false)
    startAsForeground(requireMic = false)
    if (audioPath == null) {
      dismissQuickVoicePill(restoreBubble = true)
      Toast.makeText(this, "录音为空，未保存", Toast.LENGTH_SHORT).show()
      return
    }
    if (mode == "expand") {
      dismissQuickVoicePill(restoreBubble = false)
      if (draftTitle.isBlank()) draftTitle = defaultVoiceNoteTitle()
      draftAudios.add(audioPath)
      showFloatingNoteCard(showShotGuide = false)
      return
    }
    // mode == "save"：原地静默入库，不离开当前应用
    dismissQuickVoicePill(restoreBubble = true)
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      targetNoteId = null,
      updateMode = null,
      title = defaultVoiceNoteTitle(),
      text = "",
      imagePaths = emptyList(),
      audioPaths = listOf(audioPath),
      openEditor = false,
    )
    MainActivity.tryDispatchPendingQuickNotes()
    Toast.makeText(this, "已保存语音随记 ✓", Toast.LENGTH_SHORT).show()
  }

  /** 在悬浮窗内直接从 Android 剪贴板粘贴图片（兼容三星截屏后自动入剪贴板）。 */
  private fun pasteClipboardImageInCard(): Boolean {
    return try {
      val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
      val clip = cm.primaryClip ?: run {
        Toast.makeText(this, "剪贴板中暂无图片", Toast.LENGTH_SHORT).show()
        return false
      }
      for (i in 0 until clip.itemCount) {
        val uri = clip.getItemAt(i)?.uri ?: continue
        val mime = contentResolver.getType(uri) ?: ""
        if (!mime.startsWith("image/") && !clip.description.hasMimeType("image/*")) continue
        val ext = when {
          mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
          mime.contains("webp") -> "webp"
          mime.contains("gif") -> "gif"
          else -> "png"
        }
        val outFile = File(cacheDir, "float_clip_\${System.currentTimeMillis()}.$ext")
        contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(outFile).use { output ->
            input.copyTo(output)
            output.flush()
          }
        }
        if (outFile.exists() && outFile.length() > 0L) {
          draftImages.add(outFile.absolutePath)
          cardShotHintBar?.visibility = View.GONE
          refreshAttachmentsStrip()
          Toast.makeText(this, "已粘贴剪贴板图片 ✓", Toast.LENGTH_SHORT).show()
          return true
        }
      }
      Toast.makeText(this, "剪贴板中未检测到图片", Toast.LENGTH_SHORT).show()
      false
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "pasteClipboardImageInCard failed", err)
      Toast.makeText(this, "读取剪贴板图片失败", Toast.LENGTH_SHORT).show()
      false
    }
  }

  private fun toggleVoiceRecording() {
    if (isRecordingAudio) {
      stopVoiceRecording(save = true)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
      checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
    ) {
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = false)
      FloatingMediaPickerActivity.requestMic(this)
      return
    }
    startVoiceRecording()
  }

  private fun startVoiceRecording(showToast: Boolean = true): Boolean {
    if (isRecordingAudio) return true
    startAsForeground(requireMic = true)
    val outFile = File(cacheDir, "float_rec_\${System.currentTimeMillis()}.m4a")
    try {
      val recorder = if (Build.VERSION.SDK_INT >= 31) {
        MediaRecorder(this)
      } else {
        @Suppress("DEPRECATION")
        MediaRecorder()
      }
      recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
      recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      recorder.setAudioEncodingBitRate(96000)
      recorder.setAudioSamplingRate(44100)
      recorder.setOutputFile(outFile.absolutePath)
      recorder.prepare()
      recorder.start()
      mediaRecorder = recorder
      activeRecordingFile = outFile
      recordingStartedAtMs = System.currentTimeMillis()
      isRecordingAudio = true
      updateMicButtonUi()
      startRecordingTimer()
      if (showToast) {
        Toast.makeText(this, "开始录音，再次点击麦克风结束", Toast.LENGTH_SHORT).show()
      }
      return true
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "startVoiceRecording failed", err)
      try { outFile.delete() } catch (_: Throwable) {}
      Toast.makeText(this, "启动录音失败，请检查麦克风权限", Toast.LENGTH_SHORT).show()
      return false
    }
  }

  private fun stopVoiceRecording(save: Boolean, addToDraft: Boolean = true): String? {
    recTickRunnable?.let { ui.removeCallbacks(it); recTickRunnable = null }
    val recorder = mediaRecorder
    val file = activeRecordingFile
    mediaRecorder = null
    activeRecordingFile = null
    isRecordingAudio = false
    if (recorder != null) {
      try { recorder.stop() } catch (_: Throwable) {}
      try { recorder.reset() } catch (_: Throwable) {}
      try { recorder.release() } catch (_: Throwable) {}
    }
    updateMicButtonUi()
    if (save && file != null && file.exists() && file.length() > 0L) {
      if (addToDraft) {
        draftAudios.add(file.absolutePath)
        refreshAttachmentsStrip()
        Toast.makeText(this, "录音已添加 ✓", Toast.LENGTH_SHORT).show()
      }
      return file.absolutePath
    } else if (file != null) {
      try { file.delete() } catch (_: Throwable) {}
    }
    return null
  }

  private fun startRecordingTimer() {
    recTickRunnable?.let { ui.removeCallbacks(it) }
    val tick = object : Runnable {
      override fun run() {
        if (!isRecordingAudio) return
        val secs = ((System.currentTimeMillis() - recordingStartedAtMs) / 1000L).coerceAtLeast(0L)
        val formatted = String.format(Locale.US, "%02d:%02d", secs / 60, secs % 60)
        micTimerText?.text = formatted
        quickVoiceTimerText?.text = formatted
        ui.postDelayed(this, 300L)
      }
    }
    recTickRunnable = tick
    ui.post(tick)
  }

  private fun updateMicButtonUi() {
    val box = micBtnContainer ?: return
    val icon = micIconView ?: return
    val timer = micTimerText ?: return
    if (isRecordingAudio) {
      box.background = GradientDrawable().apply {
        setColor(Color.parseColor("#FDECEC"))
        cornerRadius = dp(8f).toFloat()
      }
      icon.activeColor = Color.parseColor("#D93829")
      timer.visibility = View.VISIBLE
      timer.setTextColor(Color.parseColor("#D93829"))
    } else {
      val th = FloatingBubbleStore.loadThemePalette(this)
      box.background = GradientDrawable().apply {
        setColor(Color.TRANSPARENT)
        cornerRadius = dp(8f).toFloat()
      }
      icon.activeColor = th.inkSoft
      timer.visibility = View.GONE
      timer.text = ""
    }
  }

  private fun syncDraftFromCardInputs() {
    cardTitleInput?.let { draftTitle = it.text?.toString() ?: "" }
    cardBodyInput?.let { draftBody = it.text?.toString() ?: "" }
  }

  private fun showFloatingNoteCard(showShotGuide: Boolean = false) {
    if (floatingCardView != null) {
      refreshAttachmentsStrip()
      if (showShotGuide) cardShotHintBar?.visibility = View.VISIBLE
      return
    }
    val wm = windowManager ?: return
    dismissQuickMenu()
    cancelIdleDim()
    bubbleView?.visibility = View.GONE

    val (screenW, screenH) = realDisplaySize()
    val minW = dp(264f)
    val maxW = (screenW - dp(12f)).coerceAtLeast(minW)
    val minH = dp(272f)
    val maxH = (screenH * 0.82f).toInt().coerceAtLeast(minH)
    val defaultW = (screenW - dp(24f)).coerceAtMost(dp(384f)).coerceIn(minW, maxW)
    val defaultH = dp(356f).coerceIn(minH, maxH)
    val (savedW, savedH) = FloatingBubbleStore.loadCardSize(this, defaultW, defaultH)
    val initW = savedW.coerceIn(minW, maxW)
    val initH = savedH.coerceIn(minH, maxH)

    val cardParams = WindowManager.LayoutParams(
      initW,
      initH,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = ((screenW - initW) / 2).coerceAtLeast(dp(6f))
      y = dp(60f)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
    }

    val th = FloatingBubbleStore.loadThemePalette(this)
    val cardBgColor = (th.paper and 0x00FFFFFF) or 0xFA000000.toInt()
    val hintColor = if (th.isDark) Color.parseColor("#8A857C") else Color.parseColor("#A4A298")

    val cardFrame = FrameLayout(this).apply {
      background = GradientDrawable().apply {
        setColor(cardBgColor)
        cornerRadius = dp(18f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), th.paperDeep)
      }
      elevation = dp(14f).toFloat()
      clipToOutline = true
      alpha = 0f
      scaleX = 0.95f
      scaleY = 0.95f
    }

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }

    // 1. 顶部可拖动标题栏（左侧带「‹ 笔记」返回找其他笔记入口）
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(10f), dp(9f), dp(10f), dp(9f))
      background = GradientDrawable().apply {
        setColor(th.paperWarm)
        cornerRadii = floatArrayOf(
          dp(18f).toFloat(), dp(18f).toFloat(),
          dp(18f).toFloat(), dp(18f).toFloat(),
          0f, 0f, 0f, 0f,
        )
      }
    }

    val backNotesBtn = TextView(this).apply {
      text = "‹ 笔记"
      setTextColor(th.accent)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(8f), dp(4f), dp(9f), dp(4f))
      background = GradientDrawable().apply {
        setColor(th.accentMist)
        cornerRadius = dp(8f).toFloat()
      }
      setOnClickListener { switchCardPage(PAGE_LIST) }
    }
    headerBackBtn = backNotesBtn
    header.addView(
      backNotesBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        rightMargin = dp(8f)
      },
    )

    val hTitle = TextView(this).apply {
      text = "素记悬浮窗"
      setTextColor(th.inkSoft)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      isSingleLine = true
    }
    headerTitleText = hTitle
    header.addView(hTitle, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

    fun makeHeaderBtn(label: String, highlight: Boolean = false, onClick: () -> Unit): TextView = TextView(this).apply {
      text = label
      setTextColor(if (highlight) Color.WHITE else th.inkSoft)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      typeface = if (highlight) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
      gravity = Gravity.CENTER
      setPadding(dp(9f), dp(4f), dp(9f), dp(4f))
      background = GradientDrawable().apply {
        setColor(if (highlight) th.accent else th.paperDeep)
        cornerRadius = dp(8f).toFloat()
      }
      setOnClickListener { onClick() }
    }

    val newNoteBtn = makeHeaderBtn("+ 新建", highlight = true) {
      startFreshNoteInCard()
    }
    headerNewBtn = newNoteBtn
    header.addView(
      newNoteBtn,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        rightMargin = dp(6f)
      },
    )

    header.addView(makeHeaderBtn("⤢ 全屏") { openFullEditorWithDraft() },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        rightMargin = dp(6f)
      })
    header.addView(makeHeaderBtn("收起") {
      if (isRecordingAudio) stopVoiceRecording(save = true)
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = true)
    })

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
          val (curW, curH) = realDisplaySize()
          val dx = (ev.rawX - dragDownX).toInt()
          val dy = (ev.rawY - dragDownY).toInt()
          cardParams.x = (dragStartX + dx).coerceIn(0, (curW - cardParams.width).coerceAtLeast(0))
          cardParams.y = (dragStartY + dy).coerceIn(dp(24f), (curH - dp(120f)).coerceAtLeast(dp(24f)))
          try { wm.updateViewLayout(cardFrame, cardParams) } catch (_: Throwable) {}
          true
        }
        else -> false
      }
    }
    card.addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // ========= 页面 A：悬浮编辑页 =========
    val editorPage = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    editorPageContainer = editorPage

    // 2. 四大媒体快捷工具栏（插入图片 / 粘贴剪贴板图片 / 插入音频 / 现场录音）
    val mediaBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(10f), dp(5f), dp(10f), dp(4f))
      setBackgroundColor(th.paperWarm)
    }

    fun addToolbarIconBtn(iconType: Int, desc: String, onClick: () -> Unit): LinearLayout {
      val container = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        contentDescription = desc
        setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
        background = GradientDrawable().apply {
          setColor(Color.TRANSPARENT)
          cornerRadius = dp(8f).toFloat()
        }
        setOnClickListener { onClick() }
      }
      val icon = ToolbarIconView(this, iconType).apply {
        activeColor = th.inkSoft
      }
      container.addView(icon, LinearLayout.LayoutParams(dp(24f), dp(24f)))
      mediaBar.addView(
        container,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          rightMargin = dp(4f)
        },
      )
      return container
    }

    addToolbarIconBtn(ToolbarIconView.ICON_IMAGE, "插入图片") {
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = false)
      FloatingMediaPickerActivity.pickImages(this)
    }
    addToolbarIconBtn(ToolbarIconView.ICON_CLIPBOARD_IMAGE, "粘贴剪贴板图片") {
      pasteClipboardImageInCard()
    }
    addToolbarIconBtn(ToolbarIconView.ICON_AUDIO, "插入音频文件") {
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = false)
      FloatingMediaPickerActivity.pickAudios(this)
    }

    val micBox = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      contentDescription = "开始或停止录音"
      setPadding(dp(6f), dp(4f), dp(8f), dp(4f))
      setOnClickListener { toggleVoiceRecording() }
    }
    val micIcon = ToolbarIconView(this, ToolbarIconView.ICON_MIC).apply {
      activeColor = th.inkSoft
    }
    val micTimer = TextView(this).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      typeface = Typeface.MONOSPACE
      visibility = View.GONE
      setPadding(dp(3f), 0, 0, 0)
    }
    micBox.addView(micIcon, LinearLayout.LayoutParams(dp(24f), dp(24f)))
    micBox.addView(micTimer)
    micBtnContainer = micBox
    micIconView = micIcon
    micTimerText = micTimer
    mediaBar.addView(micBox)
    updateMicButtonUi()

    mediaBar.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
    mediaBar.addView(TextView(this).apply {
      text = "右下角拖大小"
      setTextColor(hintColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
    })

    editorPage.addView(mediaBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    editorPage.addView(View(this).apply { setBackgroundColor(th.paperDeep) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)))

    // 3. 主体编辑区（weight=1f 随悬浮窗高度自由拉伸）
    val contentBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14f), dp(8f), dp(14f), dp(8f))
    }

    val titleEdit = EditText(this).apply {
      hint = "标题（可选，默认取首行）"
      setText(draftTitle)
      setTextColor(th.ink)
      setHintTextColor(hintColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
      typeface = Typeface.DEFAULT_BOLD
      isSingleLine = true
      background = null
      setPadding(0, dp(2f), 0, dp(5f))
    }
    cardTitleInput = titleEdit
    contentBox.addView(titleEdit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    contentBox.addView(View(this).apply { setBackgroundColor(th.paperDeep) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)))

    // 打开含图片/录音的已有笔记时展示无损只读摘要卡，下方输入直接追加到笔记末尾
    val previewCard = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
      background = GradientDrawable().apply {
        setColor(th.paperWarm)
        cornerRadius = dp(10f).toFloat()
      }
    }
    val previewMeta = TextView(this).apply {
      setTextColor(th.accent)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
      typeface = Typeface.DEFAULT_BOLD
    }
    val previewBody = TextView(this).apply {
      setTextColor(th.inkSoft)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      maxLines = 3
      setPadding(0, dp(3f), 0, 0)
    }
    previewCard.addView(previewMeta)
    previewCard.addView(previewBody)
    existingPreviewCard = previewCard
    existingPreviewMeta = previewMeta
    existingPreviewBody = previewBody
    contentBox.addView(
      previewCard,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = dp(6f)
      },
    )

    val bodyEdit = EditText(this).apply {
      hint = "随手记录想法，不打断当前页面…"
      setText(draftBody)
      setTextColor(th.inkSoft)
      setHintTextColor(hintColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.TOP or Gravity.START
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      isVerticalScrollBarEnabled = true
      background = null
      setPadding(0, dp(7f), 0, dp(6f))
    }
    cardBodyInput = bodyEdit
    contentBox.addView(bodyEdit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    // 三星 / Android 11+ 未开启或被系统休眠暂停无障碍快捷截屏时的友好引导条
    val shotStalled = FloralAccessibilityService.getState(this) == "stalled"
    val shotGuide = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = if (showShotGuide) View.VISIBLE else View.GONE
      setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
      background = GradientDrawable().apply {
        setColor(th.accentMist)
        cornerRadius = dp(10f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), th.paperDeep)
      }
    }
    shotGuide.addView(TextView(this).apply {
      text = if (shotStalled) {
        "「素记快捷截屏」系统开关已开但被系统休眠暂停：关闭再重开一次即可恢复（建议把素记电池设为不受限制），也可直接贴刚截的图。"
      } else {
        "免弹窗不黑屏截屏（兼容三星 S24U）：开启「素记快捷截屏」一次授权即可永久一键截屏，也可直接贴系统刚截的图。"
      }
      setTextColor(th.inkSoft)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
    })
    val guideBtns = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, dp(6f), 0, 0)
    }
    fun makeGuidePill(label: String, primary: Boolean, onClick: () -> Unit): TextView = TextView(this).apply {
      text = label
      setTextColor(if (primary) Color.WHITE else th.accent)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
      background = GradientDrawable().apply {
        setColor(if (primary) th.accent else th.paperWarm)
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { onClick() }
    }
    guideBtns.addView(makeGuidePill(if (shotStalled) "恢复快捷截屏" else "开启无弹窗截屏", primary = true) {
      syncDraftFromCardInputs()
      dismissFloatingCard(restoreBubble = true)
      FloralAccessibilityService.openAccessibilitySettings(this)
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
      rightMargin = dp(6f)
    })
    guideBtns.addView(makeGuidePill("贴剪贴板截图", primary = false) {
      pasteClipboardImageInCard()
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
      rightMargin = dp(6f)
    })
    guideBtns.addView(makeGuidePill("关闭", primary = false) {
      shotGuide.visibility = View.GONE
    })
    shotGuide.addView(guideBtns)
    cardShotHintBar = shotGuide
    contentBox.addView(
      shotGuide,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = dp(6f)
      },
    )

    // 附件缩略图 & 音频条（点击缩略图可直接编辑标注/裁剪图片！）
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
        bottomMargin = dp(6f)
      },
    )

    // 底部操作栏：支持手指向右滑动直接返回找其他笔记！
    val footer = SwipeableFooterLayout(
      context = this,
      onSwipeRight = { switchCardPage(PAGE_LIST) },
    ).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, dp(2f), dp(14f), 0)
    }

    val footerRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }

    footerRow.addView(TextView(this).apply {
      text = "📸 截屏插图"
      setTextColor(th.accent)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(11f), dp(7f), dp(11f), dp(7f))
      background = GradientDrawable().apply {
        setColor(th.accentMist)
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { triggerScreenshotCapture(fromCard = true) }
    })

    footerRow.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))

    footerRow.addView(TextView(this).apply {
      text = "清空"
      setTextColor(hintColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setPadding(dp(8f), dp(7f), dp(8f), dp(7f))
      setOnClickListener {
        if (isRecordingAudio) stopVoiceRecording(save = false)
        draftTitle = ""
        draftBody = ""
        draftImages.clear()
        draftAudios.clear()
        cardTitleInput?.setText("")
        cardBodyInput?.setText("")
        refreshAttachmentsStrip()
      }
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
      rightMargin = dp(4f)
    })

    val onAccentFg = onAccentTextColor(th.accent)
    val saveBtn = TextView(this).apply {
      text = "保存笔记"
      setTextColor(onAccentFg)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(14f), dp(7f), dp(14f), dp(7f))
      background = GradientDrawable().apply {
        setColor(th.accent)
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { saveFloatingDraftInPlace() }
    }
    saveBtnText = saveBtn
    footerRow.addView(saveBtn)
    footer.addView(footerRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // 底部柔和手势指示条（提示单手右滑底部栏即可切去笔记列表）
    val swipeHint = TextView(this).apply {
      text = "→ 右滑底部栏找其他笔记"
      gravity = Gravity.CENTER
      setTextColor(Color.parseColor("#B5AFA2"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
      setPadding(0, dp(4f), 0, 0)
    }
    footer.addView(swipeHint, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    contentBox.addView(footer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    editorPage.addView(contentBox, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    card.addView(editorPage, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    // ========= 页面 B：悬浮笔记列表页（找其他笔记 / 检索 / 点开编辑或追加） =========
    val listPage = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      setPadding(dp(12f), dp(8f), dp(12f), dp(8f))
    }
    listPageContainer = listPage

    val searchBox = EditText(this).apply {
      hint = "🔍 搜索其他笔记标题或内容…"
      setText(listSearchQuery)
      setTextColor(th.ink)
      setHintTextColor(hintColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      isSingleLine = true
      setPadding(dp(12f), dp(7f), dp(12f), dp(7f))
      background = GradientDrawable().apply {
        setColor(th.paperWarm)
        cornerRadius = dp(10f).toFloat()
      }
      addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
        override fun afterTextChanged(s: Editable?) {
          listSearchQuery = s?.toString() ?: ""
          renderLocalNotesList()
        }
      })
    }
    listSearchInput = searchBox
    listPage.addView(
      searchBox,
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = dp(8f)
      },
    )

    val listItems = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    listItemsContainer = listItems
    val listScroll = ScrollView(this).apply {
      isVerticalScrollBarEnabled = true
      addView(listItems, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }
    listPage.addView(listScroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    val listFooter = SwipeableFooterLayout(
      context = this,
      onSwipeLeft = { switchCardPage(PAGE_EDITOR) },
    ).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, dp(6f), dp(14f), 0)
    }
    val listFooterRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    listFooterRow.addView(TextView(this).apply {
      text = "← 左滑返回编辑"
      setTextColor(Color.parseColor("#8A8A80"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      setPadding(dp(4f), dp(6f), dp(8f), dp(6f))
      setOnClickListener { switchCardPage(PAGE_EDITOR) }
    }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
    listFooterRow.addView(TextView(this).apply {
      text = "+ 新建笔记"
      setTextColor(onAccentFg)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(12f), dp(6f), dp(12f), dp(6f))
      background = GradientDrawable().apply {
        setColor(th.accent)
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { startFreshNoteInCard() }
    })
    listFooter.addView(listFooterRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    listPage.addView(listFooter, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    card.addView(listPage, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    cardFrame.addView(card, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

    // 4. 右下角拖拽调节高宽手柄
    val gripSize = dp(26f)
    val grip = ResizeGripView(this).apply {
      contentDescription = "拖动调节悬浮窗高宽"
    }
    var resizeDownX = 0f
    var resizeDownY = 0f
    var resizeStartW = 0
    var resizeStartH = 0
    grip.setOnTouchListener { _, ev ->
      when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          resizeDownX = ev.rawX
          resizeDownY = ev.rawY
          resizeStartW = cardParams.width
          resizeStartH = cardParams.height
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val (curW, curH) = realDisplaySize()
          val curMaxW = (curW - dp(12f)).coerceAtLeast(minW)
          val curMaxH = (curH * 0.82f).toInt().coerceAtLeast(minH)
          val nextW = (resizeStartW + (ev.rawX - resizeDownX).toInt()).coerceIn(minW, curMaxW)
          val nextH = (resizeStartH + (ev.rawY - resizeDownY).toInt()).coerceIn(minH, curMaxH)
          cardParams.width = nextW
          cardParams.height = nextH
          if (cardParams.x + nextW > curW) {
            cardParams.x = (curW - nextW).coerceAtLeast(0)
          }
          try { wm.updateViewLayout(cardFrame, cardParams) } catch (_: Throwable) {}
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          FloatingBubbleStore.saveCardSize(this, cardParams.width, cardParams.height)
          true
        }
        else -> false
      }
    }
    cardFrame.addView(
      grip,
      FrameLayout.LayoutParams(gripSize, gripSize).apply {
        gravity = Gravity.BOTTOM or Gravity.END
      },
    )

    try {
      wm.addView(cardFrame, cardParams)
      floatingCardView = cardFrame
      floatingCardParams = cardParams
      refreshEditorModeUi()
      refreshAttachmentsStrip()
      applyCardPageVisibility()
      cardFrame.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(170L).setInterpolator(DecelerateInterpolator()).start()
      if (cardPageMode == PAGE_EDITOR) {
        bodyEdit.requestFocus()
        bodyEdit.setSelection(bodyEdit.text?.length ?: 0)
        if (!showShotGuide) {
          ui.postDelayed({
            try {
              val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
              imm?.showSoftInput(bodyEdit, InputMethodManager.SHOW_IMPLICIT)
            } catch (_: Throwable) {}
          }, 120L)
        }
      }
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "showFloatingNoteCard failed", err)
      bubbleView?.visibility = View.VISIBLE
    }
  }

  private fun switchCardPage(nextPage: Int) {
    if (nextPage == PAGE_LIST) {
      syncDraftFromCardInputs()
      floatingCardView?.let { v ->
        try {
          val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
          imm?.hideSoftInputFromWindow(v.windowToken, 0)
        } catch (_: Throwable) {}
      }
      cachedLocalNotes = FloatingLocalNoteReader.listNotes(this)
    }
    cardPageMode = nextPage
    applyCardPageVisibility()
  }

  private fun applyCardPageVisibility() {
    val isList = cardPageMode == PAGE_LIST
    editorPageContainer?.visibility = if (isList) View.GONE else View.VISIBLE
    listPageContainer?.visibility = if (isList) View.VISIBLE else View.GONE
    headerBackBtn?.visibility = if (isList) View.GONE else View.VISIBLE
    headerNewBtn?.visibility = if (isList) View.VISIBLE else View.GONE
    if (isList) {
      cachedLocalNotes = FloatingLocalNoteReader.listNotes(this)
      cachedNotePlainBodies.clear()
      headerTitleText?.text = "全部笔记 (\${cachedLocalNotes.size})"
      renderLocalNotesList()
    } else {
      refreshEditorModeUi()
    }
  }

  private fun refreshEditorModeUi() {
    val isAppend = editingNoteId != null && editingUpdateMode == "append"
    val isReplace = editingNoteId != null && editingUpdateMode == "replace"
    headerTitleText?.text = when {
      isAppend -> "追加到已有笔记"
      isReplace -> "编辑已有笔记"
      else -> "素记悬浮窗"
    }
    saveBtnText?.text = when {
      isAppend -> "追加保存"
      isReplace -> "保存修改"
      else -> "保存笔记"
    }
    if (isAppend) {
      existingPreviewCard?.visibility = View.VISIBLE
      existingPreviewMeta?.text = "📎 已有正文与 $editingExistingMediaCount 个媒体（保存自动无损保留）"
      existingPreviewBody?.text = editingExistingPreview.ifBlank { "（该笔记仅含图片/录音）" }
      cardBodyInput?.hint = "在末尾追加新文字、截图或录音…"
    } else {
      existingPreviewCard?.visibility = View.GONE
      cardBodyInput?.hint = "随手记录想法，不打断当前页面…"
    }
  }

  private fun startFreshNoteInCard() {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    editingNoteId = null
    editingUpdateMode = null
    editingExistingPreview = ""
    editingExistingMediaCount = 0
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    draftAudios.clear()
    cardTitleInput?.setText("")
    cardBodyInput?.setText("")
    cardPageMode = PAGE_EDITOR
    applyCardPageVisibility()
    refreshAttachmentsStrip()
    cardBodyInput?.requestFocus()
  }

  private fun openExistingNoteInCard(note: FloatingLocalNote) {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    editingNoteId = note.id
    draftTitle = note.title
    draftImages.clear()
    draftAudios.clear()
    if (note.masked) {
      editingUpdateMode = "append"
      editingExistingPreview = "🔒 防窥笔记已遮蔽原文，可安全追加记录"
      editingExistingMediaCount = 0
      draftBody = ""
    } else {
      val loaded = FloatingLocalNoteReader.readNoteBody(this, note)
      if (loaded.hasEmbeddedMedia) {
        editingUpdateMode = "append"
        editingExistingPreview = loaded.plainText
        editingExistingMediaCount = loaded.mediaCount
        draftBody = ""
      } else {
        editingUpdateMode = "replace"
        editingExistingPreview = ""
        editingExistingMediaCount = 0
        draftBody = loaded.plainText
      }
    }
    cardTitleInput?.setText(draftTitle)
    cardBodyInput?.setText(draftBody)
    cardPageMode = PAGE_EDITOR
    applyCardPageVisibility()
    refreshAttachmentsStrip()
    cardBodyInput?.requestFocus()
    cardBodyInput?.setSelection(cardBodyInput?.text?.length ?: 0)
  }

  private fun renderLocalNotesList() {
    val container = listItemsContainer ?: return
    container.removeAllViews()
    val rawQ = listSearchQuery.trim().replace("\\u3000", " ").lowercase(Locale.getDefault())
    val terms = rawQ.split(Regex("""\\s+""")).filter { it.isNotEmpty() }
    val filtered = if (terms.isEmpty()) {
      cachedLocalNotes
    } else {
      cachedLocalNotes.filter { note ->
        val metaHaystack = (note.title + " " + (if (note.masked) "" else note.preview) + " " + note.category)
          .replace("\\u3000", " ")
          .lowercase(Locale.getDefault())
        if (terms.all { metaHaystack.contains(it) }) {
          true
        } else if (note.masked) {
          false
        } else {
          val body = cachedNotePlainBodies.getOrPut(note.id) {
            FloatingLocalNoteReader.readNoteBody(this, note).plainText
              .replace("\\u3000", " ")
              .lowercase(Locale.getDefault())
          }
          val fullHaystack = metaHaystack + " " + body
          terms.all { fullHaystack.contains(it) }
        }
      }
    }
    if (filtered.isEmpty()) {
      container.addView(TextView(this).apply {
        text = if (terms.isEmpty()) "还没有笔记，点右上角「+ 新建」开始记录" else "未找到匹配的笔记"
        gravity = Gravity.CENTER
        setTextColor(Color.parseColor("#9C9A90"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        setPadding(dp(12f), dp(28f), dp(12f), dp(28f))
      })
      return
    }
    val th = FloatingBubbleStore.loadThemePalette(this)
    val itemBg = if (th.isDark) th.paperWarm else Color.WHITE
    val subColor = if (th.isDark) Color.parseColor("#9B958C") else Color.parseColor("#75736A")
    for (note in filtered) {
      val isSelected = note.id == editingNoteId
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(11f), dp(9f), dp(11f), dp(9f))
        background = GradientDrawable().apply {
          setColor(if (isSelected) th.accentMist else itemBg)
          cornerRadius = dp(11f).toFloat()
          setStroke(dp(1f).coerceAtLeast(1), if (isSelected) th.accent else th.paperDeep)
        }
        setOnClickListener { openExistingNoteInCard(note) }
      }
      val topRow = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }
      val baseTitle = note.title.ifBlank { note.preview.take(18).ifBlank { "无标题笔记" } }
      topRow.addView(TextView(this).apply {
        text = if (note.pinned) "📌 $baseTitle" else baseTitle
        setTextColor(th.ink)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        typeface = Typeface.DEFAULT_BOLD
        isSingleLine = true
      }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
      val shortTime = if (note.updatedAt.length >= 16) note.updatedAt.substring(5, 16).replace("T", " ") else ""
      if (shortTime.isNotEmpty()) {
        topRow.addView(TextView(this).apply {
          text = shortTime
          setTextColor(subColor)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
          setPadding(dp(6f), 0, 0, 0)
        })
      }
      row.addView(topRow)

      if (note.category.isNotBlank()) {
        row.addView(TextView(this).apply {
          text = "📁 \${note.category}"
          setTextColor(th.accent)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
          setPadding(0, dp(2f), 0, 0)
          isSingleLine = true
        })
      }
      val previewLine = note.preview.trim()
      if (previewLine.isNotEmpty()) {
        row.addView(TextView(this).apply {
          text = previewLine
          setTextColor(subColor)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
          maxLines = 2
          setPadding(0, dp(3f), 0, 0)
        })
      }
      container.addView(
        row,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          bottomMargin = dp(6f)
        },
      )
    }
  }

  private fun openFloatingImageEditor(imageIndex: Int) {
    if (imageIndex < 0 || imageIndex >= draftImages.size) return
    val path = draftImages[imageIndex]
    val wm = windowManager ?: return
    dismissFloatingImageEditor()
    floatingCardView?.visibility = View.GONE
    val overlay = FloatingImageEditorOverlay.create(
      context = this,
      imagePath = path,
      onCancel = {
        dismissFloatingImageEditor()
        floatingCardView?.visibility = View.VISIBLE
      },
      onSaved = { newPath ->
        dismissFloatingImageEditor()
        if (imageIndex in draftImages.indices) {
          draftImages[imageIndex] = newPath
        }
        floatingCardView?.visibility = View.VISIBLE
        refreshAttachmentsStrip()
        Toast.makeText(this, "图片编辑已更新 ✓", Toast.LENGTH_SHORT).show()
      },
    )
    if (overlay == null) {
      floatingCardView?.visibility = View.VISIBLE
      Toast.makeText(this, "无法读取该图片", Toast.LENGTH_SHORT).show()
      return
    }
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    )
    try {
      wm.addView(overlay, params)
      imageEditorOverlay = overlay
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "add imageEditorOverlay failed", err)
      floatingCardView?.visibility = View.VISIBLE
    }
  }

  private fun dismissFloatingImageEditor() {
    val overlay = imageEditorOverlay ?: return
    imageEditorOverlay = null
    try { windowManager?.removeView(overlay) } catch (_: Throwable) {}
  }

  private fun decodeThumbnail(path: String, reqSize: Int): Bitmap? {
    return try {
      val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, opts)
      var sample = 1
      while (opts.outWidth / sample > reqSize * 2 || opts.outHeight / sample > reqSize * 2) {
        sample *= 2
      }
      BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
    } catch (_: Throwable) {
      null
    }
  }

  private fun refreshAttachmentsStrip() {
    val container = cardThumbContainer ?: return
    val scroll = cardThumbScroll ?: return
    container.removeAllViews()
    if (draftImages.isEmpty() && draftAudios.isEmpty()) {
      scroll.visibility = View.GONE
      return
    }
    scroll.visibility = View.VISIBLE

    val sizePx = dp(66f)
    for ((idx, path) in draftImages.toList().withIndex()) {
      val wrapper = FrameLayout(this).apply {
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#ECE6D8"))
          cornerRadius = dp(10f).toFloat()
        }
        clipToOutline = true
        setOnClickListener { openFloatingImageEditor(idx) }
      }
      val img = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        decodeThumbnail(path, sizePx)?.let { setImageBitmap(it) }
      }
      wrapper.addView(img, FrameLayout.LayoutParams(sizePx, sizePx))

      // 底部半透明「✎ 编辑」条，一目了然点击即可裁剪/画笔/箭头/马赛克标注
      val editStrip = TextView(this).apply {
        text = "✎ 编辑"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f)
        gravity = Gravity.CENTER
        setBackgroundColor(Color.parseColor("#A61A1A18"))
        setPadding(0, dp(2f), 0, dp(2f))
      }
      wrapper.addView(
        editStrip,
        FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT).apply {
          gravity = Gravity.BOTTOM
        },
      )

      val badgeSize = dp(19f)
      wrapper.addView(
        TextView(this).apply {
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
            refreshAttachmentsStrip()
          }
        },
        FrameLayout.LayoutParams(badgeSize, badgeSize).apply {
          gravity = Gravity.TOP or Gravity.END
          topMargin = dp(3f)
          rightMargin = dp(3f)
        },
      )
      container.addView(
        wrapper,
        LinearLayout.LayoutParams(sizePx, sizePx).apply { rightMargin = dp(8f) },
      )
    }

    val audioTh = FloatingBubbleStore.loadThemePalette(this)
    for ((idx, path) in draftAudios.toList().withIndex()) {
      val chip = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(10f), dp(6f), dp(8f), dp(6f))
        background = GradientDrawable().apply {
          setColor(audioTh.accentMist)
          cornerRadius = dp(12f).toFloat()
          setStroke(dp(1f).coerceAtLeast(1), audioTh.paperDeep)
        }
      }
      val name = File(path).name
      val label = if (name.startsWith("float_rec_")) "🎙️ 录音 \${idx + 1}" else "🎵 \${name.take(12)}"
      chip.addView(TextView(this).apply {
        text = label
        setTextColor(audioTh.accent)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        typeface = Typeface.DEFAULT_BOLD
      })
      chip.addView(TextView(this).apply {
        text = " ×"
        setTextColor(audioTh.inkSoft)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        setPadding(dp(4f), 0, 0, 0)
        setOnClickListener {
          draftAudios.remove(path)
          refreshAttachmentsStrip()
        }
      })
      container.addView(
        chip,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          rightMargin = dp(8f)
        },
      )
    }
  }

  private fun dismissFloatingCard(restoreBubble: Boolean) {
    dismissFloatingImageEditor()
    val view = floatingCardView
    if (view != null) {
      try {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(view.windowToken, 0)
      } catch (_: Throwable) {}
      try { windowManager?.removeView(view) } catch (_: Throwable) {}
    }
    floatingCardView = null
    floatingCardParams = null
    cardTitleInput = null
    cardBodyInput = null
    cardThumbContainer = null
    cardThumbScroll = null
    cardShotHintBar = null
    micBtnContainer = null
    micIconView = null
    micTimerText = null
    headerBackBtn = null
    headerTitleText = null
    headerNewBtn = null
    editorPageContainer = null
    listPageContainer = null
    listItemsContainer = null
    listSearchInput = null
    existingPreviewCard = null
    existingPreviewMeta = null
    existingPreviewBody = null
    saveBtnText = null
    if (restoreBubble) {
      bubbleView?.visibility = View.VISIBLE
      bubbleView?.alpha = 1f
      scheduleIdleDim()
    }
  }

  private fun saveFloatingDraftInPlace() {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    syncDraftFromCardInputs()
    val targetId = editingNoteId
    val mode = editingUpdateMode
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    val audios = draftAudios.filter { File(it).exists() }
    if (targetId == null && title.isEmpty() && body.isEmpty() && images.isEmpty() && audios.isEmpty()) {
      Toast.makeText(this, "请先输入内容或添加图片/录音", Toast.LENGTH_SHORT).show()
      return
    }
    if (targetId != null && mode == "append" && body.isEmpty() && images.isEmpty() && audios.isEmpty() && title.isEmpty()) {
      Toast.makeText(this, "请先输入追加内容或添加图片/录音", Toast.LENGTH_SHORT).show()
      return
    }
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      targetNoteId = targetId,
      updateMode = mode,
      title = title,
      text = body,
      imagePaths = images,
      audioPaths = audios,
      openEditor = false,
    )
    editingNoteId = null
    editingUpdateMode = null
    editingExistingPreview = ""
    editingExistingMediaCount = 0
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    draftAudios.clear()
    dismissFloatingCard(restoreBubble = true)
    MainActivity.tryDispatchPendingQuickNotes()
    Toast.makeText(this, if (targetId != null) "已更新原笔记 ✓" else "已保存至素记 ✓", Toast.LENGTH_SHORT).show()
  }

  private fun openFullEditorWithDraft() {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    syncDraftFromCardInputs()
    val targetId = editingNoteId
    val mode = editingUpdateMode
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    val audios = draftAudios.filter { File(it).exists() }
    editingNoteId = null
    editingUpdateMode = null
    editingExistingPreview = ""
    editingExistingMediaCount = 0
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    draftAudios.clear()
    dismissFloatingCard(restoreBubble = false)
    applyBubbleVisibility(false)
    val effectiveMode = if (targetId != null && body.isEmpty() && images.isEmpty() && audios.isEmpty()) "open" else mode
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      targetNoteId = targetId,
      updateMode = effectiveMode,
      title = title,
      text = body,
      imagePaths = images,
      audioPaths = audios,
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
    } catch (_: Throwable) {}
  }

  private fun hideTrashZone() {
    val zone = trashView ?: return
    trashView = null
    try { windowManager?.removeView(zone) } catch (_: Throwable) {}
  }

  private fun dismissTemporarilyByDrag() {
    FloatingBubbleStore.setTemporarilyDismissed(this, true)
    Toast.makeText(this, "已关闭悬浮球，下次打开素记时自动恢复", Toast.LENGTH_SHORT).show()
    stopSelf()
  }

  private fun snapToNearestEdge(view: View, params: WindowManager.LayoutParams, sizePx: Int, marginPx: Int) {
    val wm = windowManager ?: return
    val (width, height) = realDisplaySize()
    params.y = params.y.coerceIn(dp(28f), (height - sizePx - dp(24f)).coerceAtLeast(dp(28f)))
    val targetX = if (params.x + sizePx / 2 < width / 2) marginPx else (width - sizePx - marginPx).coerceAtLeast(marginPx)
    snapAnimator?.cancel()
    snapAnimator = ValueAnimator.ofInt(params.x, targetX).apply {
      duration = 220L
      interpolator = DecelerateInterpolator()
      addUpdateListener { anim ->
        params.x = anim.animatedValue as Int
        try { wm.updateViewLayout(view, params) } catch (_: Throwable) {}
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
      bubbleView?.animate()?.alpha(0.78f)?.setDuration(260L)?.start()
    }
    idleDimRunnable = runnable
    ui.postDelayed(runnable, 3000L)
  }

  override fun onDestroy() {
    ui.removeCallbacksAndMessages(null)
    if (activeService?.get() === this) {
      activeService = null
    }
    if (isRecordingAudio) stopVoiceRecording(save = false)
    cancelIdleDim()
    snapAnimator?.cancel()
    dismissQuickMenu()
    dismissQuickVoicePill(restoreBubble = false)
    dismissFloatingCard(restoreBubble = false)
    hideTrashZone()
    bubbleView?.let {
      try { windowManager?.removeView(it) } catch (_: Throwable) {}
    }
    bubbleView = null
    super.onDestroy()
  }

  companion object {
    private const val TAG = "FloralFloatingBubble"
    private const val CHANNEL_ID = "floral_quick_bubble"
    private const val NOTIFICATION_ID = 17322
    private const val ACTION_STOP = "com.suji.notes.ACTION_STOP_FLOATING"
    private const val EXTRA_SHOW_BUBBLE = "show_bubble"
    private const val PAGE_EDITOR = 0
    private const val PAGE_LIST = 1

    @Volatile
    private var activeService: WeakReference<FloatingBubbleService>? = null

    @Volatile
    var isAppInForeground: Boolean = false
      private set

    fun setAppInForeground(inFg: Boolean) {
      isAppInForeground = inFg
      if (inFg) {
        activeService?.get()?.applyBubbleVisibility(false)
      }
    }

    fun canDrawOverlays(context: Context): Boolean =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

    fun isEnabled(context: Context): Boolean = FloatingBubbleStore.isEnabled(context)

    fun setEnabledPref(context: Context, enabled: Boolean) {
      FloatingBubbleStore.setEnabled(context, enabled)
    }

    fun setBubbleVisible(visible: Boolean) {
      activeService?.get()?.applyBubbleVisibility(visible)
    }

    fun refreshTheme() {
      activeService?.get()?.applyThemeToBubble()
    }

    fun onScreenshotCaptured(filePath: String) {
      activeService?.get()?.handleScreenshotCaptured(filePath)
    }

    fun onScreenshotCancelled() {
      activeService?.get()?.handleScreenshotCancelled()
    }

    fun onImagesPicked(paths: List<String>) {
      activeService?.get()?.handleImagesPicked(paths)
    }

    fun onAudiosPicked(paths: List<String>) {
      activeService?.get()?.handleAudiosPicked(paths)
    }

    fun onMediaPickerCancelled() {
      activeService?.get()?.handleMediaPickerCancelled()
    }

    fun onMicPermissionResult(granted: Boolean) {
      activeService?.get()?.handleMicPermissionResult(granted)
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
      try { context.stopService(Intent(context, FloatingBubbleService::class.java)) } catch (_: Throwable) {}
    }
  }
}
`;

const floatingImageEditorKotlin = `package com.suji.notes

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File
import java.io.FileOutputStream
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * v1.5.2：悬浮窗内原地全屏图片编辑器（零 App 切换，直接在当前应用上层裁剪/涂鸦/荧光笔/箭头/矩形/马赛克）。
 * 所有坐标均以归一化原图比例 [0..1] 存储，导出时以原图全分辨率渲染，清晰无损。
 */
object FloatingImageEditorOverlay {
  private const val TOOL_CROP = 0
  private const val TOOL_BRUSH = 1
  private const val TOOL_HIGHLIGHTER = 2
  private const val TOOL_ARROW = 3
  private const val TOOL_RECT = 4
  private const val TOOL_MOSAIC = 5

  private data class StrokeAction(
    val tool: Int,
    val color: Int,
    val points: MutableList<PointF> = mutableListOf(),
    var x1: Float = 0f,
    var y1: Float = 0f,
    var x2: Float = 0f,
    var y2: Float = 0f,
  )

  private class AnnotateCanvasView(
    context: Context,
    private val sourceBitmap: Bitmap,
  ) : View(context) {
    private val dp = context.resources.displayMetrics.density
    var currentTool: Int = TOOL_CROP
    var currentColor: Int = Color.parseColor("#D93829")
    val actions = mutableListOf<StrokeAction>()
    private var activeAction: StrokeAction? = null

    // 归一化裁剪框 [0..1]
    var cropRect: RectF? = null
    private var dragCropStart: PointF? = null

    private val imgDest = RectF()
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val drawPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val dimPaint = Paint().apply { color = Color.parseColor("#88000000") }
    private val cropBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      style = Paint.Style.STROKE
      strokeWidth = 2f * dp
    }
    private val mosaicPaint = Paint().apply { style = Paint.Style.FILL }

    private fun updateImageRect() {
      val vw = width.toFloat().coerceAtLeast(1f)
      val vh = height.toFloat().coerceAtLeast(1f)
      val pad = 12f * dp
      val availW = (vw - pad * 2).coerceAtLeast(1f)
      val availH = (vh - pad * 2).coerceAtLeast(1f)
      val scale = min(availW / sourceBitmap.width.toFloat(), availH / sourceBitmap.height.toFloat())
      val dw = sourceBitmap.width * scale
      val dh = sourceBitmap.height * scale
      val left = (vw - dw) / 2f
      val top = (vh - dh) / 2f
      imgDest.set(left, top, left + dw, top + dh)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
      super.onSizeChanged(w, h, oldw, oldh)
      updateImageRect()
    }

    private fun toNormX(x: Float): Float =
      ((x - imgDest.left) / imgDest.width().coerceAtLeast(1f)).coerceIn(0f, 1f)

    private fun toNormY(y: Float): Float =
      ((y - imgDest.top) / imgDest.height().coerceAtLeast(1f)).coerceIn(0f, 1f)

    override fun onTouchEvent(event: MotionEvent): Boolean {
      if (imgDest.width() <= 1f) updateImageRect()
      val nx = toNormX(event.x)
      val ny = toNormY(event.y)

      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          if (currentTool == TOOL_CROP) {
            dragCropStart = PointF(nx, ny)
            cropRect = RectF(nx, ny, nx, ny)
          } else {
            val action = StrokeAction(currentTool, currentColor, x1 = nx, y1 = ny, x2 = nx, y2 = ny)
            if (currentTool == TOOL_BRUSH || currentTool == TOOL_HIGHLIGHTER) {
              action.points.add(PointF(nx, ny))
            }
            activeAction = action
          }
          invalidate()
          return true
        }
        MotionEvent.ACTION_MOVE -> {
          if (currentTool == TOOL_CROP) {
            val s = dragCropStart ?: return true
            cropRect = RectF(min(s.x, nx), min(s.y, ny), max(s.x, nx), max(s.y, ny))
          } else {
            val a = activeAction ?: return true
            if (a.tool == TOOL_BRUSH || a.tool == TOOL_HIGHLIGHTER) {
              a.points.add(PointF(nx, ny))
            } else {
              a.x2 = nx
              a.y2 = ny
            }
          }
          invalidate()
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (currentTool == TOOL_CROP) {
            val r = cropRect
            if (r != null && (r.width() < 0.04f || r.height() < 0.04f)) {
              cropRect = null
            }
            dragCropStart = null
          } else {
            activeAction?.let { a ->
              actions.add(a)
              activeAction = null
            }
          }
          invalidate()
          return true
        }
      }
      return super.onTouchEvent(event)
    }

    private fun drawActionOn(canvas: Canvas, action: StrokeAction, dest: RectF, baseBitmap: Bitmap) {
      val w = dest.width()
      val h = dest.height()
      val unit = min(w, h)
      when (action.tool) {
        TOOL_BRUSH -> {
          if (action.points.size < 2) return
          drawPaint.color = action.color
          drawPaint.alpha = 255
          drawPaint.strokeWidth = (unit * 0.009f).coerceAtLeast(3f)
          val p = Path()
          p.moveTo(dest.left + action.points[0].x * w, dest.top + action.points[0].y * h)
          for (i in 1 until action.points.size) {
            p.lineTo(dest.left + action.points[i].x * w, dest.top + action.points[i].y * h)
          }
          canvas.drawPath(p, drawPaint)
        }
        TOOL_HIGHLIGHTER -> {
          if (action.points.size < 2) return
          drawPaint.color = action.color
          drawPaint.alpha = 105
          drawPaint.strokeWidth = (unit * 0.032f).coerceAtLeast(12f)
          val p = Path()
          p.moveTo(dest.left + action.points[0].x * w, dest.top + action.points[0].y * h)
          for (i in 1 until action.points.size) {
            p.lineTo(dest.left + action.points[i].x * w, dest.top + action.points[i].y * h)
          }
          canvas.drawPath(p, drawPaint)
        }
        TOOL_RECT -> {
          drawPaint.color = action.color
          drawPaint.alpha = 255
          drawPaint.strokeWidth = (unit * 0.0085f).coerceAtLeast(3f)
          val r = RectF(
            dest.left + min(action.x1, action.x2) * w,
            dest.top + min(action.y1, action.y2) * h,
            dest.left + max(action.x1, action.x2) * w,
            dest.top + max(action.y1, action.y2) * h,
          )
          canvas.drawRoundRect(r, 4f, 4f, drawPaint)
        }
        TOOL_ARROW -> {
          drawPaint.color = action.color
          drawPaint.alpha = 255
          val sw = (unit * 0.009f).coerceAtLeast(3.5f)
          drawPaint.strokeWidth = sw
          val sx = dest.left + action.x1 * w
          val sy = dest.top + action.y1 * h
          val ex = dest.left + action.x2 * w
          val ey = dest.top + action.y2 * h
          canvas.drawLine(sx, sy, ex, ey, drawPaint)
          val angle = atan2((ey - sy).toDouble(), (ex - sx).toDouble())
          val headLen = sw * 4.2f
          val wing = Math.toRadians(28.0)
          val xA = ex - (headLen * cos(angle - wing)).toFloat()
          val yA = ey - (headLen * sin(angle - wing)).toFloat()
          val xB = ex - (headLen * cos(angle + wing)).toFloat()
          val yB = ey - (headLen * sin(angle + wing)).toFloat()
          canvas.drawLine(ex, ey, xA, yA, drawPaint)
          canvas.drawLine(ex, ey, xB, yB, drawPaint)
        }
        TOOL_MOSAIC -> {
          val nLeft = min(action.x1, action.x2)
          val nTop = min(action.y1, action.y2)
          val nRight = max(action.x1, action.x2)
          val nBottom = max(action.y1, action.y2)
          val block = (unit * 0.028f).coerceAtLeast(8f)
          var y = dest.top + nTop * h
          val yEnd = dest.top + nBottom * h
          val xStart = dest.left + nLeft * w
          val xEnd = dest.left + nRight * w
          while (y < yEnd) {
            var x = xStart
            while (x < xEnd) {
              val bx = (((x - dest.left) / w) * baseBitmap.width).toInt().coerceIn(0, baseBitmap.width - 1)
              val by = (((y - dest.top) / h) * baseBitmap.height).toInt().coerceIn(0, baseBitmap.height - 1)
              mosaicPaint.color = baseBitmap.getPixel(bx, by)
              canvas.drawRect(x, y, min(x + block, xEnd), min(y + block, yEnd), mosaicPaint)
              x += block
            }
            y += block
          }
        }
      }
    }

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      if (imgDest.width() <= 1f) updateImageRect()
      canvas.drawBitmap(sourceBitmap, null, imgDest, bitmapPaint)
      for (a in actions) drawActionOn(canvas, a, imgDest, sourceBitmap)
      activeAction?.let { drawActionOn(canvas, it, imgDest, sourceBitmap) }

      cropRect?.let { r ->
        val cLeft = imgDest.left + r.left * imgDest.width()
        val cTop = imgDest.top + r.top * imgDest.height()
        val cRight = imgDest.left + r.right * imgDest.width()
        val cBottom = imgDest.top + r.bottom * imgDest.height()
        canvas.drawRect(imgDest.left, imgDest.top, imgDest.right, cTop, dimPaint)
        canvas.drawRect(imgDest.left, cBottom, imgDest.right, imgDest.bottom, dimPaint)
        canvas.drawRect(imgDest.left, cTop, cLeft, cBottom, dimPaint)
        canvas.drawRect(cRight, cTop, imgDest.right, cBottom, dimPaint)
        canvas.drawRect(cLeft, cTop, cRight, cBottom, cropBorderPaint)
      }
    }

    fun undo(): Boolean {
      if (actions.isNotEmpty()) {
        actions.removeAt(actions.lastIndex)
        invalidate()
        return true
      }
      if (cropRect != null) {
        cropRect = null
        invalidate()
        return true
      }
      return false
    }

    fun renderOutputBitmap(): Bitmap {
      val full = sourceBitmap.copy(Bitmap.Config.ARGB_8888, true)
      val canvas = Canvas(full)
      val fullDest = RectF(0f, 0f, full.width.toFloat(), full.height.toFloat())
      for (a in actions) {
        drawActionOn(canvas, a, fullDest, sourceBitmap)
      }
      val cr = cropRect ?: return full
      val left = (cr.left * full.width).toInt().coerceIn(0, full.width - 2)
      val top = (cr.top * full.height).toInt().coerceIn(0, full.height - 2)
      val right = (cr.right * full.width).toInt().coerceIn(left + 2, full.width)
      val bottom = (cr.bottom * full.height).toInt().coerceIn(top + 2, full.height)
      val cropped = Bitmap.createBitmap(full, left, top, right - left, bottom - top)
      if (cropped !== full) full.recycle()
      return cropped
    }
  }

  private fun dp(context: Context, v: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, context.resources.displayMetrics).toInt()

  private fun statusBarTopPx(context: Context): Int {
    val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    val h = if (resId > 0) context.resources.getDimensionPixelSize(resId) else dp(context, 34f)
    return h.coerceAtLeast(dp(context, 28f))
  }

  fun create(
    context: Context,
    imagePath: String,
    onCancel: () -> Unit,
    onSaved: (String) -> Unit,
  ): View? {
    val bitmap = try {
      BitmapFactory.decodeFile(imagePath)
    } catch (_: Throwable) {
      null
    } ?: return null

    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.parseColor("#EB141715"))
      setPadding(dp(context, 10f), statusBarTopPx(context) + dp(context, 8f), dp(context, 10f), dp(context, 18f))
    }

    val canvasView = AnnotateCanvasView(context, bitmap)

    // 顶部操作条（取消 / 撤销 / 清裁剪 / 完成）
    val topBar = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(context, 10f), dp(context, 7f), dp(context, 10f), dp(context, 7f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F5FAF7F0"))
        cornerRadius = dp(context, 14f).toFloat()
      }
    }

    fun makeTopBtn(label: String, primary: Boolean = false, onClick: () -> Unit): TextView = TextView(context).apply {
      text = label
      setTextColor(if (primary) Color.WHITE else Color.parseColor("#3D3D38"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = if (primary) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
      setPadding(dp(context, 11f), dp(context, 6f), dp(context, 11f), dp(context, 6f))
      background = GradientDrawable().apply {
        setColor(if (primary) Color.parseColor("#2D5A3D") else Color.parseColor("#ECE6D8"))
        cornerRadius = dp(context, 9f).toFloat()
      }
      setOnClickListener { onClick() }
    }

    topBar.addView(makeTopBtn("取消") {
      bitmap.recycle()
      onCancel()
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
      rightMargin = dp(context, 8f)
    })
    topBar.addView(makeTopBtn("↩ 撤销") { canvasView.undo() })
    topBar.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
    topBar.addView(makeTopBtn("✓ 完成", primary = true) {
      val outBmp = canvasView.renderOutputBitmap()
      val outFile = File(context.cacheDir, "float_edit_\${System.currentTimeMillis()}.png")
      val ok = try {
        FileOutputStream(outFile).use { fos ->
          outBmp.compress(Bitmap.CompressFormat.PNG, 95, fos)
          fos.flush()
        }
        true
      } catch (_: Throwable) {
        false
      } finally {
        outBmp.recycle()
        bitmap.recycle()
      }
      if (ok && outFile.exists()) onSaved(outFile.absolutePath) else onCancel()
    })

    root.addView(topBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    root.addView(canvasView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    // 底部工具 + 色板条
    val bottomDock = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(context, 10f), dp(context, 8f), dp(context, 10f), dp(context, 8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F5FAF7F0"))
        cornerRadius = dp(context, 14f).toFloat()
      }
    }

    val toolBtns = mutableListOf<Pair<Int, TextView>>()
    fun refreshToolSelection() {
      for ((toolId, tv) in toolBtns) {
        val active = toolId == canvasView.currentTool
        tv.setTextColor(if (active) Color.WHITE else Color.parseColor("#3D3D38"))
        tv.background = GradientDrawable().apply {
          setColor(if (active) Color.parseColor("#2D5A3D") else Color.parseColor("#EFEAE0"))
          cornerRadius = dp(context, 9f).toFloat()
        }
      }
    }

    val toolRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val toolDefs = listOf(
      Pair(TOOL_CROP, "✂ 裁剪"),
      Pair(TOOL_BRUSH, "✏ 画笔"),
      Pair(TOOL_ARROW, "↗ 箭头"),
      Pair(TOOL_RECT, "⬜ 框选"),
      Pair(TOOL_HIGHLIGHTER, "🖍 荧光"),
      Pair(TOOL_MOSAIC, "▦ 马赛克"),
    )
    for ((id, label) in toolDefs) {
      val btn = TextView(context).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        typeface = Typeface.DEFAULT_BOLD
        setPadding(dp(context, 10f), dp(context, 6f), dp(context, 10f), dp(context, 6f))
        setOnClickListener {
          canvasView.currentTool = id
          refreshToolSelection()
        }
      }
      toolBtns.add(Pair(id, btn))
      toolRow.addView(
        btn,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          rightMargin = dp(context, 6f)
        },
      )
    }
    refreshToolSelection()
    val toolScroll = HorizontalScrollView(context).apply {
      isHorizontalScrollBarEnabled = false
      addView(toolRow)
    }
    bottomDock.addView(toolScroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    val colorRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(0, dp(context, 8f), 0, 0)
    }
    val colors = listOf(
      Color.parseColor("#D93829"),
      Color.parseColor("#E6A23C"),
      Color.parseColor("#2D7A4D"),
      Color.parseColor("#2563EB"),
      Color.parseColor("#1F2421"),
      Color.parseColor("#FFFFFF"),
    )
    val swatchViews = mutableListOf<Pair<Int, View>>()
    fun refreshSwatches() {
      for ((c, v) in swatchViews) {
        val active = c == canvasView.currentColor
        v.background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(c)
          setStroke(
            dp(context, if (active) 2.5f else 1.2f).coerceAtLeast(1),
            if (active) Color.parseColor("#2D5A3D") else Color.parseColor("#B8B4AA"),
          )
        }
        v.scaleX = if (active) 1.18f else 1f
        v.scaleY = if (active) 1.18f else 1f
      }
    }
    val swatchSize = dp(context, 24f)
    for (c in colors) {
      val v = View(context).apply {
        setOnClickListener {
          canvasView.currentColor = c
          if (canvasView.currentTool == TOOL_CROP) {
            canvasView.currentTool = TOOL_BRUSH
            refreshToolSelection()
          }
          refreshSwatches()
        }
      }
      swatchViews.add(Pair(c, v))
      colorRow.addView(
        v,
        LinearLayout.LayoutParams(swatchSize, swatchSize).apply {
          leftMargin = dp(context, 7f)
          rightMargin = dp(context, 7f)
        },
      )
    }
    refreshSwatches()
    bottomDock.addView(colorRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    root.addView(bottomDock, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    return root
  }
}
`;

const files = [
  { name: "NativeDiagLogger.kt", content: nativeDiagLoggerKotlin },
  { name: "FloralAccessibilityService.kt", content: accessibilityServiceKotlin },
  { name: "FloatingMediaPickerActivity.kt", content: floatingMediaPickerKotlin },
  { name: "FloatingImageEditor.kt", content: floatingImageEditorKotlin },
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
