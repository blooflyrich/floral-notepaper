package com.suji.notes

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
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService connected (sdk=${Build.VERSION.SDK_INT})")
    MainActivity.notifyFloatingStateIfAlive()
  }

  override fun onRebind(intent: Intent?) {
    super.onRebind(intent)
    activeService = this
    NativeDiagLogger.log(this, TAG, "FloralAccessibilityService rebind (sdk=${Build.VERSION.SDK_INT})")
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
                val outFile = File(svc.cacheDir, "quick_shot_${System.currentTimeMillis()}.png")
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
                    NativeDiagLogger.log(svc, TAG, "a11y screenshot ok: ${outFile.absolutePath} (${outFile.length()} B)")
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
