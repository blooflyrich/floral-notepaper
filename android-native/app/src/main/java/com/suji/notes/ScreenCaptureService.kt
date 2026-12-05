package com.suji.notes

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
            val outFile = File(cacheDir, "quick_shot_${System.currentTimeMillis()}.png")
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
