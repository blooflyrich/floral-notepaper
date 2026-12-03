package com.suji.notes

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
        val outFile = File(cacheDir, "${prefix}_${System.currentTimeMillis()}_${idx}.$ext")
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
