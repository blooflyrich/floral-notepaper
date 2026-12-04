package com.suji.notes.ui.editor

import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.webkit.MimeTypeMap
import com.suji.notes.FloatingBubbleService
import com.suji.notes.FloatingBubbleStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 编辑器图片相册读取、剪贴板图片粘贴与收起桌面悬浮球辅助工具（≤ 90 行）。
 */
object EditorMediaIo {

    private const val MAX_IMAGE_BYTES = 20 * 1024 * 1024

    suspend fun readImageUriBytes(context: Context, uri: Uri): Pair<String, ByteArray>? =
        withContext(Dispatchers.IO) {
            runCatching {
                val cr = context.contentResolver
                val mime = cr.getType(uri).orEmpty()
                val ext = extensionFromMime(mime)
                val bytes = cr.openInputStream(uri)?.use { it.readBytes() } ?: return@runCatching null
                if (bytes.isEmpty() || bytes.size > MAX_IMAGE_BYTES) return@runCatching null
                ext to bytes
            }.getOrNull()
        }

    suspend fun readClipboardImageBytes(context: Context): Pair<String, ByteArray>? =
        withContext(Dispatchers.IO) {
            runCatching {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    ?: return@runCatching null
                val clip = cm.primaryClip ?: return@runCatching null
                if (clip.itemCount <= 0) return@runCatching null
                for (i in 0 until clip.itemCount) {
                    val uri = clip.getItemAt(i)?.uri ?: continue
                    val mime = context.contentResolver.getType(uri).orEmpty()
                    if (mime.startsWith("image/", ignoreCase = true) ||
                        uri.toString().contains("image", ignoreCase = true)
                    ) {
                        val loaded = readImageUriBytes(context, uri)
                        if (loaded != null) return@runCatching loaded
                    }
                }
                null
            }.getOrNull()
        }

    fun collapseToFloatingBubble(context: Context, onToast: (String) -> Unit) {
        if (!FloatingBubbleService.canDrawOverlays(context)) {
            onToast("请先授予悬浮窗显示权限")
            return
        }
        FloatingBubbleStore.setTemporarilyDismissed(context, false)
        FloatingBubbleService.start(context, showBubble = true)
        context.findActivity()?.moveTaskToBack(true)
    }

    private fun extensionFromMime(mime: String): String {
        val mapped = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime.lowercase())
        return when (mapped?.lowercase()) {
            "jpeg", "jpg" -> "jpg"
            "png" -> "png"
            "webp" -> "webp"
            "gif" -> "gif"
            else -> "png"
        }
    }

    private tailrec fun Context.findActivity(): Activity? = when (this) {
        is Activity -> this
        is ContextWrapper -> baseContext.findActivity()
        else -> null
    }
}
