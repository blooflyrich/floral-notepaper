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

const accessibilityServiceKotlin = `package com.floral_notepaper.app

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
import java.lang.ref.WeakReference

/**
 * v1.5.1：参考 FV 悬浮球的 Android 11+ 官方无障碍快捷截屏服务。
 *
 * 相比 MediaProjection：
 * - 开启一次后永久免授权弹窗，不再每次截屏都弹系统录屏确认框；
 * - 直接从 SurfaceFlinger 抓取全屏 HardwareBuffer，彻底根治三星 S24U（One UI / Android 14+）
 *   单应用投射导致的黑屏问题；
 * - 不监听任何页面事件、不读取任何输入框或节点树，仅在用户主动点截屏时触发。
 */
class FloralAccessibilityService : AccessibilityService() {
  override fun onServiceConnected() {
    super.onServiceConnected()
    activeService = WeakReference(this)
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService connected (sdk=\${Build.VERSION.SDK_INT})")
    MainActivity.notifyFloatingStateIfAlive()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // 刻意留空：仅使用 canTakeScreenshot 能力，不采集任何事件。
  }

  override fun onInterrupt() {
    // 无状态，无需处理。
  }

  override fun onUnbind(intent: Intent?): Boolean {
    if (activeService?.get() === this) {
      activeService = null
    }
    MainActivity.notifyFloatingStateIfAlive()
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (activeService?.get() === this) {
      activeService = null
    }
    super.onDestroy()
  }

  companion object {
    private const val TAG = "FloralA11yShot"
    private val ui = Handler(Looper.getMainLooper())

    @Volatile
    private var activeService: WeakReference<FloralAccessibilityService>? = null

    fun isSupported(): Boolean = Build.VERSION.SDK_INT >= 30

    fun isReady(): Boolean = isSupported() && activeService?.get() != null

    fun openAccessibilitySettings(context: Context) {
      try {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        Toast.makeText(
          context,
          "请开启「已安装的应用 → 花笺快捷截屏」（三星若置灰：应用信息右上角⋮→允许受限设置）",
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
      val svc = activeService?.get()
      if (svc == null) {
        onFailed("尚未开启「花笺快捷截屏」无障碍服务")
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
                ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS -> "请重新授权「花笺快捷截屏」"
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

const floatingMediaPickerKotlin = `package com.floral_notepaper.app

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
        Toast.makeText(this, "截屏超时，建议开启「花笺快捷截屏」无障碍服务", Toast.LENGTH_SHORT).show()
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
      val ch = NotificationChannel(CHANNEL_ID, "花笺截屏速记", NotificationManager.IMPORTANCE_LOW)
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
  fun readClipboardImage(): String = activity.readClipboardImageJson()

  @JavascriptInterface
  fun shareBackupFile(filePath: String): Boolean = activity.shareBackupZipFile(filePath)

  @JavascriptInterface
  fun isQuickScreenshotReady(): Boolean = FloralAccessibilityService.isReady()

  @JavascriptInterface
  fun openQuickScreenshotSettings() {
    FloralAccessibilityService.openAccessibilitySettings(activity)
  }
}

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
        startActivity(Intent.createChooser(sendIntent, "保存或分享花笺全量备份"))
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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.MediaRecorder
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
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.hypot

object FloatingBubbleStore {
  private const val PREFS = "floral_floating_bubble"
  private const val KEY_ENABLED = "enabled"
  private const val KEY_TEMP_DISMISSED = "temp_dismissed"
  private const val KEY_POS_X = "pos_x"
  private const val KEY_POS_Y = "pos_y"
  private const val KEY_CARD_W = "card_w"
  private const val KEY_CARD_H = "card_h"
  private const val KEY_PENDING = "pending_quick_notes"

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

/** 自绘四大编辑器图标（图片 / 剪贴板图片 / 音频文件 / 麦克风录音），风格与花笺主编辑器一致。 */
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
      val ch = NotificationChannel(CHANNEL_ID, "花笺速记悬浮球", NotificationManager.IMPORTANCE_LOW)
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
      .setContentTitle("花笺悬浮速记已就绪")
      .setContentText("点击悬浮球可呼出可调大小悬浮窗、截屏插图或录音")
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

  private fun overlayWindowType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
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
            try { wm.updateViewLayout(v, params) } catch (_: Throwable) {}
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
        addView(TextView(context).apply {
          text = icon
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        })
        addView(TextView(context).apply {
          text = label
          setTextColor(if (highlight) Color.WHITE else Color.parseColor("#2E312D"))
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
          typeface = Typeface.DEFAULT_BOLD
          setPadding(dp(7f), 0, 0, 0)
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
      makeMenuItem("📸", "截图速记", highlight = false) { triggerScreenshotCapture(fromCard = false) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
        topMargin = itemGap
      },
    )
    menuCard.addView(
      makeMenuItem("⤢", "全屏花笺", highlight = false) { openFullEditorWithDraft() },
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
   * 1. Android 11+ 已开启「花笺快捷截屏」无障碍服务 → 隐藏悬浮元素 180ms 后直接抓取全屏，零弹窗不黑屏！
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
      showFloatingNoteCard(showShotGuide = false)
      if (granted) {
        startVoiceRecording()
      } else {
        Toast.makeText(this, "未授予麦克风权限，无法录音", Toast.LENGTH_SHORT).show()
      }
    }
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

  private fun startVoiceRecording() {
    if (isRecordingAudio) return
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
      Toast.makeText(this, "开始录音，再次点击麦克风结束", Toast.LENGTH_SHORT).show()
    } catch (err: Throwable) {
      NativeDiagLogger.error(this, TAG, "startVoiceRecording failed", err)
      try { outFile.delete() } catch (_: Throwable) {}
      Toast.makeText(this, "启动录音失败，请检查麦克风权限", Toast.LENGTH_SHORT).show()
    }
  }

  private fun stopVoiceRecording(save: Boolean) {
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
      draftAudios.add(file.absolutePath)
      refreshAttachmentsStrip()
      Toast.makeText(this, "录音已添加 ✓", Toast.LENGTH_SHORT).show()
    } else if (file != null) {
      try { file.delete() } catch (_: Throwable) {}
    }
  }

  private fun startRecordingTimer() {
    recTickRunnable?.let { ui.removeCallbacks(it) }
    val tick = object : Runnable {
      override fun run() {
        if (!isRecordingAudio) return
        val secs = ((System.currentTimeMillis() - recordingStartedAtMs) / 1000L).coerceAtLeast(0L)
        micTimerText?.text = String.format(Locale.US, "%02d:%02d", secs / 60, secs % 60)
        ui.postDelayed(this, 500L)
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
      box.background = GradientDrawable().apply {
        setColor(Color.TRANSPARENT)
        cornerRadius = dp(8f).toFloat()
      }
      icon.activeColor = Color.parseColor("#6E6C64")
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

    val dm = resources.displayMetrics
    val minW = dp(264f)
    val maxW = (dm.widthPixels - dp(12f)).coerceAtLeast(minW)
    val minH = dp(272f)
    val maxH = (dm.heightPixels * 0.82f).toInt().coerceAtLeast(minH)
    val defaultW = (dm.widthPixels - dp(24f)).coerceAtMost(dp(384f)).coerceIn(minW, maxW)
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
      x = ((dm.widthPixels - initW) / 2).coerceAtLeast(dp(6f))
      y = dp(60f)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
    }

    val cardFrame = FrameLayout(this).apply {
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

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }

    // 1. 顶部可拖动标题栏
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(14f), dp(9f), dp(10f), dp(9f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F1ECE0"))
        cornerRadii = floatArrayOf(
          dp(18f).toFloat(), dp(18f).toFloat(),
          dp(18f).toFloat(), dp(18f).toFloat(),
          0f, 0f, 0f, 0f,
        )
      }
    }
    header.addView(View(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#2D5A3D"))
      }
    }, LinearLayout.LayoutParams(dp(8f), dp(8f)))
    header.addView(TextView(this).apply {
      text = "花笺悬浮窗"
      setTextColor(Color.parseColor("#3D3D38"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(8f), 0, 0, 0)
    }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

    fun makeHeaderBtn(label: String, onClick: () -> Unit): TextView = TextView(this).apply {
      text = label
      setTextColor(Color.parseColor("#5C5B54"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      gravity = Gravity.CENTER
      setPadding(dp(9f), dp(4f), dp(9f), dp(4f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#E6E0D0"))
        cornerRadius = dp(8f).toFloat()
      }
      setOnClickListener { onClick() }
    }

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
          val curDm = resources.displayMetrics
          val dx = (ev.rawX - dragDownX).toInt()
          val dy = (ev.rawY - dragDownY).toInt()
          cardParams.x = (dragStartX + dx).coerceIn(0, (curDm.widthPixels - cardParams.width).coerceAtLeast(0))
          cardParams.y = (dragStartY + dy).coerceIn(dp(24f), (curDm.heightPixels - dp(120f)).coerceAtLeast(dp(24f)))
          try { wm.updateViewLayout(cardFrame, cardParams) } catch (_: Throwable) {}
          true
        }
        else -> false
      }
    }
    card.addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    // 2. 四大媒体快捷工具栏（插入图片 / 粘贴剪贴板图片 / 插入音频 / 现场录音）
    val mediaBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(10f), dp(5f), dp(10f), dp(4f))
      setBackgroundColor(Color.parseColor("#F6F2E8"))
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
      val icon = ToolbarIconView(this, iconType)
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
    val micIcon = ToolbarIconView(this, ToolbarIconView.ICON_MIC)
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
      setTextColor(Color.parseColor("#ABA69A"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
    })

    card.addView(mediaBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    card.addView(View(this).apply { setBackgroundColor(Color.parseColor("#EAE3D3")) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)))

    // 3. 主体编辑区（weight=1f 随悬浮窗高度自由拉伸）
    val contentBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14f), dp(8f), dp(14f), dp(12f))
    }

    val titleEdit = EditText(this).apply {
      hint = "标题（可选，默认取首行）"
      setText(draftTitle)
      setTextColor(Color.parseColor("#1A1A18"))
      setHintTextColor(Color.parseColor("#A4A298"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
      typeface = Typeface.DEFAULT_BOLD
      isSingleLine = true
      background = null
      setPadding(0, dp(2f), 0, dp(5f))
    }
    cardTitleInput = titleEdit
    contentBox.addView(titleEdit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    contentBox.addView(View(this).apply { setBackgroundColor(Color.parseColor("#EFE9DB")) },
      LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)))

    val bodyEdit = EditText(this).apply {
      hint = "随手记录想法，不打断当前页面…"
      setText(draftBody)
      setTextColor(Color.parseColor("#2E2E2A"))
      setHintTextColor(Color.parseColor("#A4A298"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.TOP or Gravity.START
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      isVerticalScrollBarEnabled = true
      background = null
      setPadding(0, dp(7f), 0, dp(6f))
    }
    cardBodyInput = bodyEdit
    contentBox.addView(bodyEdit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

    // 三星 / Android 11+ 未开启无障碍快捷截屏时的友好引导条（零反复弹窗、不黑屏）
    val shotGuide = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = if (showShotGuide) View.VISIBLE else View.GONE
      setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#EEF5F0"))
        cornerRadius = dp(10f).toFloat()
        setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#CFE2D5"))
      }
    }
    shotGuide.addView(TextView(this).apply {
      text = "免弹窗不黑屏截屏（兼容三星 S24U）：开启「花笺快捷截屏」一次授权即可永久一键截屏，也可直接贴系统刚截的图。"
      setTextColor(Color.parseColor("#355942"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
    })
    val guideBtns = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, dp(6f), 0, 0)
    }
    fun makeGuidePill(label: String, primary: Boolean, onClick: () -> Unit): TextView = TextView(this).apply {
      text = label
      setTextColor(if (primary) Color.WHITE else Color.parseColor("#2D5A3D"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
      background = GradientDrawable().apply {
        setColor(if (primary) Color.parseColor("#2D5A3D") else Color.parseColor("#DCECE2"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { onClick() }
    }
    guideBtns.addView(makeGuidePill("开启无弹窗截屏", primary = true) {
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

    // 附件缩略图 & 音频条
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

    // 底部操作栏：截屏插图 + 清空 + 保存笔记（右侧留出右下角缩放手柄位置）
    val footer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(2f), dp(14f), 0)
    }

    footer.addView(TextView(this).apply {
      text = "📸 截屏插图"
      setTextColor(Color.parseColor("#2D5A3D"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(11f), dp(7f), dp(11f), dp(7f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#E6F0EA"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { triggerScreenshotCapture(fromCard = true) }
    })

    footer.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))

    footer.addView(TextView(this).apply {
      text = "清空"
      setTextColor(Color.parseColor("#8A8A80"))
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

    footer.addView(TextView(this).apply {
      text = "保存笔记"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(14f), dp(7f), dp(14f), dp(7f))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#2D5A3D"))
        cornerRadius = dp(99f).toFloat()
      }
      setOnClickListener { saveFloatingDraftInPlace() }
    })

    contentBox.addView(footer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    card.addView(contentBox, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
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
          val curDm = resources.displayMetrics
          val curMaxW = (curDm.widthPixels - dp(12f)).coerceAtLeast(minW)
          val curMaxH = (curDm.heightPixels * 0.82f).toInt().coerceAtLeast(minH)
          val nextW = (resizeStartW + (ev.rawX - resizeDownX).toInt()).coerceIn(minW, curMaxW)
          val nextH = (resizeStartH + (ev.rawY - resizeDownY).toInt()).coerceIn(minH, curMaxH)
          cardParams.width = nextW
          cardParams.height = nextH
          if (cardParams.x + nextW > curDm.widthPixels) {
            cardParams.x = (curDm.widthPixels - nextW).coerceAtLeast(0)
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
      refreshAttachmentsStrip()
      cardFrame.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(170L).setInterpolator(DecelerateInterpolator()).start()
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

    val sizePx = dp(60f)
    for (path in draftImages.toList()) {
      val wrapper = FrameLayout(this).apply {
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#ECE6D8"))
          cornerRadius = dp(10f).toFloat()
        }
        clipToOutline = true
      }
      val img = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        decodeThumbnail(path, sizePx)?.let { setImageBitmap(it) }
      }
      wrapper.addView(img, FrameLayout.LayoutParams(sizePx, sizePx))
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

    for ((idx, path) in draftAudios.toList().withIndex()) {
      val chip = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(10f), dp(6f), dp(8f), dp(6f))
        background = GradientDrawable().apply {
          setColor(Color.parseColor("#E9EFEA"))
          cornerRadius = dp(12f).toFloat()
          setStroke(dp(1f).coerceAtLeast(1), Color.parseColor("#D1DFD5"))
        }
      }
      val name = File(path).name
      val label = if (name.startsWith("float_rec_")) "🎙️ 录音 \${idx + 1}" else "🎵 \${name.take(12)}"
      chip.addView(TextView(this).apply {
        text = label
        setTextColor(Color.parseColor("#2D5A3D"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        typeface = Typeface.DEFAULT_BOLD
      })
      chip.addView(TextView(this).apply {
        text = " ×"
        setTextColor(Color.parseColor("#8A8A80"))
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
    if (restoreBubble) {
      bubbleView?.visibility = View.VISIBLE
      bubbleView?.alpha = 1f
      scheduleIdleDim()
    }
  }

  private fun saveFloatingDraftInPlace() {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    syncDraftFromCardInputs()
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    val audios = draftAudios.filter { File(it).exists() }
    if (title.isEmpty() && body.isEmpty() && images.isEmpty() && audios.isEmpty()) {
      Toast.makeText(this, "请先输入内容或添加图片/录音", Toast.LENGTH_SHORT).show()
      return
    }
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
      title = title,
      text = body,
      imagePaths = images,
      audioPaths = audios,
      openEditor = false,
    )
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    draftAudios.clear()
    dismissFloatingCard(restoreBubble = true)
    MainActivity.tryDispatchPendingQuickNotes()
    Toast.makeText(this, "已保存至花笺 ✓", Toast.LENGTH_SHORT).show()
  }

  private fun openFullEditorWithDraft() {
    if (isRecordingAudio) stopVoiceRecording(save = true)
    syncDraftFromCardInputs()
    val title = draftTitle.trim()
    val body = draftBody.trim()
    val images = draftImages.filter { File(it).exists() }
    val audios = draftAudios.filter { File(it).exists() }
    draftTitle = ""
    draftBody = ""
    draftImages.clear()
    draftAudios.clear()
    dismissFloatingCard(restoreBubble = false)
    applyBubbleVisibility(false)
    FloatingBubbleStore.enqueueQuickNote(
      context = this,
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
    Toast.makeText(this, "已关闭悬浮球，下次打开花笺时自动恢复", Toast.LENGTH_SHORT).show()
    stopSelf()
  }

  private fun snapToNearestEdge(view: View, params: WindowManager.LayoutParams, sizePx: Int, marginPx: Int) {
    val wm = windowManager ?: return
    val width = resources.displayMetrics.widthPixels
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
      bubbleView?.animate()?.alpha(0.68f)?.setDuration(260L)?.start()
    }
    idleDimRunnable = runnable
    ui.postDelayed(runnable, 3000L)
  }

  override fun onDestroy() {
    if (activeService?.get() === this) {
      activeService = null
    }
    if (isRecordingAudio) stopVoiceRecording(save = false)
    cancelIdleDim()
    snapAnimator?.cancel()
    dismissQuickMenu()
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
    private const val ACTION_STOP = "com.floral_notepaper.app.ACTION_STOP_FLOATING"
    private const val EXTRA_SHOW_BUBBLE = "show_bubble"

    @Volatile
    private var activeService: WeakReference<FloatingBubbleService>? = null

    fun canDrawOverlays(context: Context): Boolean =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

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

const files = [
  { name: "NativeDiagLogger.kt", content: nativeDiagLoggerKotlin },
  { name: "FloralAccessibilityService.kt", content: accessibilityServiceKotlin },
  { name: "FloatingMediaPickerActivity.kt", content: floatingMediaPickerKotlin },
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
