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
import java.io.InputStream

/**
 * 编辑器图片相册读取、系统剪贴板图片识别（含文件头魔数嗅探）与悬浮球收起工具。
 */
object EditorMediaIo {

    private const val MAX_IMAGE_BYTES = 20 * 1024 * 1024

    fun hasClipboardImage(context: Context): Boolean = runCatching {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            ?: return@runCatching false
        val clip = cm.primaryClip ?: return@runCatching false
        if (clip.itemCount <= 0) return@runCatching false
        if (clip.description?.hasMimeType("image/*") == true) return@runCatching true
        for (i in 0 until clip.itemCount) {
            val item = clip.getItemAt(i) ?: continue
            val uri = item.uri ?: continue
            val mime = context.contentResolver.getType(uri).orEmpty()
            if (mime.startsWith("image/", ignoreCase = true)) return@runCatching true
            val streamTypes = runCatching { context.contentResolver.getStreamTypes(uri, "image/*") }.getOrNull()
            if (!streamTypes.isNullOrEmpty()) return@runCatching true
            if (item.text.isNullOrEmpty() && item.htmlText.isNullOrEmpty() &&
                (uri.scheme == "content" || uri.scheme == "file")
            ) return@runCatching true
        }
        false
    }.getOrDefault(false)

    suspend fun readImageUriBytes(context: Context, uri: Uri): Pair<String, ByteArray>? =
        withContext(Dispatchers.IO) {
            runCatching {
                val cr = context.contentResolver
                val mime = cr.getType(uri).orEmpty()
                val stream: InputStream = runCatching {
                    cr.openTypedAssetFileDescriptor(uri, "image/*", null)?.createInputStream()
                }.getOrNull() ?: cr.openInputStream(uri) ?: return@runCatching null
                readImageStreamBytes(stream, mime)
            }.getOrNull()
        }

    suspend fun readImageStreamBytes(stream: InputStream, fallbackMime: String = ""): Pair<String, ByteArray>? =
        withContext(Dispatchers.IO) {
            runCatching {
                val bytes = stream.use { it.readBytes() }
                if (bytes.isEmpty() || bytes.size > MAX_IMAGE_BYTES) return@runCatching null
                val ext = sniffImageExtension(bytes, fallbackMime) ?: return@runCatching null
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
                    val loaded = readImageUriBytes(context, uri)
                    if (loaded != null) return@runCatching loaded
                }
                null
            }.getOrNull()
        }

    fun sniffImageExtension(bytes: ByteArray, fallbackMime: String = ""): String? {
        if (bytes.size >= 8 &&
            bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() &&
            bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()
        ) return "png"
        if (bytes.size >= 3 &&
            bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
        ) return "jpg"
        if (bytes.size >= 6 &&
            bytes[0] == 0x47.toByte() && bytes[1] == 0x49.toByte() && bytes[2] == 0x46.toByte()
        ) return "gif"
        if (bytes.size >= 12 &&
            bytes[0] == 0x52.toByte() && bytes[1] == 0x49.toByte() &&
            bytes[2] == 0x46.toByte() && bytes[3] == 0x46.toByte() &&
            bytes[8] == 0x57.toByte() && bytes[9] == 0x45.toByte() &&
            bytes[10] == 0x42.toByte() && bytes[11] == 0x50.toByte()
        ) return "webp"
        if (bytes.size >= 2 && bytes[0] == 0x42.toByte() && bytes[1] == 0x4D.toByte()) return "bmp"
        if (bytes.size >= 12 &&
            bytes[4] == 0x66.toByte() && bytes[5] == 0x74.toByte() &&
            bytes[6] == 0x79.toByte() && bytes[7] == 0x70.toByte()
        ) return "jpg"
        if (fallbackMime.startsWith("image/", ignoreCase = true)) {
            return extensionFromMime(fallbackMime)
        }
        return null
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
