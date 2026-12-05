package com.suji.notes.ui.editor

import android.content.ClipData
import android.content.Context
import android.view.inputmethod.InputConnectionWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalTextToolbar
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.TextToolbar
import androidx.compose.ui.platform.TextToolbarStatus
import androidx.core.view.OnReceiveContentListener
import androidx.core.view.ViewCompat
import androidx.core.view.inputmethod.EditorInfoCompat
import androidx.core.view.inputmethod.InputConnectionCompat
import kotlinx.coroutines.launch

private val ACCEPTED_IMAGE_MIMES = arrayOf(
    "image/*",
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif"
)

/**
 * 为 `BasicTextField(TextFieldValue)` 全链路打通系统/输入法图片粘贴能力（不破坏中文 IME `composition`）：
 * 1. `InterceptPlatformTextInput` + `EditorInfoCompat.setContentMimeTypes` + `InputConnectionCompat.createWrapper`
 *    + `ViewCompat.setOnReceiveContentListener`：承接百度/搜狗/Gboard/三星/微信键盘剪贴板直接贴图；
 * 2. 拦截 `InputConnection.performContextMenuAction(paste)` 与 `LocalTextToolbar` 长按「粘贴」菜单：
 *    剪贴板为图片时自动插入图片，为纯文本时无损放行系统文本粘贴。
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun EditorImagePasteScope(
    enabled: Boolean,
    allowHostReceive: Boolean = enabled,
    onImageBytesPasted: (extension: String, bytes: ByteArray) -> Unit,
    onPasteFromSystemClipboard: () -> Unit,
    content: @Composable () -> Unit
) {
    val context = LocalContext.current
    val hostView = LocalView.current
    val baseToolbar = LocalTextToolbar.current
    val scope = rememberCoroutineScope()

    val enabledState by rememberUpdatedState(enabled)
    val allowHostReceiveState by rememberUpdatedState(allowHostReceive)
    val onImageState by rememberUpdatedState(onImageBytesPasted)
    val onClipboardPasteState by rememberUpdatedState(onPasteFromSystemClipboard)

    DisposableEffect(hostView) {
        val listener = OnReceiveContentListener { _, payload ->
            if (!enabledState || !allowHostReceiveState) return@OnReceiveContentListener payload
            val partitioned = payload.partition { item -> isLikelyImageClipItem(context, item) }
            val imageContent = partitioned.first
            val remaining = partitioned.second
            if (imageContent != null) {
                val clip = imageContent.clip
                for (i in 0 until clip.itemCount) {
                    val uri = clip.getItemAt(i)?.uri ?: continue
                    val mime = context.contentResolver.getType(uri).orEmpty()
                    // 在 commitContent 临时权限有效窗口内同步打开流，随后异步读取字节并写盘
                    val stream = runCatching {
                        context.contentResolver.openTypedAssetFileDescriptor(uri, "image/*", null)?.createInputStream()
                    }.getOrNull() ?: runCatching { context.contentResolver.openInputStream(uri) }.getOrNull()
                    if (stream != null) {
                        scope.launch {
                            val loaded = EditorMediaIo.readImageStreamBytes(stream, mime)
                            if (loaded != null) onImageState(loaded.first, loaded.second)
                        }
                    } else {
                        scope.launch {
                            val loaded = EditorMediaIo.readImageUriBytes(context, uri)
                            if (loaded != null) onImageState(loaded.first, loaded.second)
                        }
                    }
                }
            }
            remaining
        }
        ViewCompat.setOnReceiveContentListener(hostView, ACCEPTED_IMAGE_MIMES, listener)
        onDispose { ViewCompat.setOnReceiveContentListener(hostView, ACCEPTED_IMAGE_MIMES, null) }
    }

    val interceptor = remember(hostView, context) {
        PlatformTextInputInterceptor { request, nextHandler ->
            val wrapped = PlatformTextInputMethodRequest { outAttributes ->
                val baseIc = request.createInputConnection(outAttributes)
                if (!enabledState) return@PlatformTextInputMethodRequest baseIc
                EditorInfoCompat.setContentMimeTypes(outAttributes, ACCEPTED_IMAGE_MIMES)
                val commitWrapped = InputConnectionCompat.createWrapper(hostView, baseIc, outAttributes)
                object : InputConnectionWrapper(commitWrapped, false) {
                    override fun performContextMenuAction(id: Int): Boolean {
                        if ((id == android.R.id.paste || id == android.R.id.pasteAsPlainText) &&
                            EditorMediaIo.hasClipboardImage(context)
                        ) {
                            onClipboardPasteState()
                            return true
                        }
                        return super.performContextMenuAction(id)
                    }
                }
            }
            nextHandler.startInputMethod(wrapped)
        }
    }

    val imageAwareToolbar = remember(baseToolbar, context) {
        object : TextToolbar {
            override val status: TextToolbarStatus get() = baseToolbar.status
            override fun hide() = baseToolbar.hide()
            override fun showMenu(
                rect: Rect,
                onCopyRequested: (() -> Unit)?,
                onPasteRequested: (() -> Unit)?,
                onCutRequested: (() -> Unit)?,
                onSelectAllRequested: (() -> Unit)?
            ) {
                val hasImg = enabledState && allowHostReceiveState && EditorMediaIo.hasClipboardImage(context)
                val effectivePaste: (() -> Unit)? = when {
                    hasImg && onPasteRequested == null -> { { onClipboardPasteState(); baseToolbar.hide() } }
                    hasImg -> { { onClipboardPasteState(); baseToolbar.hide() } }
                    else -> onPasteRequested
                }
                baseToolbar.showMenu(rect, onCopyRequested, effectivePaste, onCutRequested, onSelectAllRequested)
            }
        }
    }

    CompositionLocalProvider(LocalTextToolbar provides imageAwareToolbar) {
        InterceptPlatformTextInput(interceptor = interceptor, content = content)
    }
}

private fun isLikelyImageClipItem(context: Context, item: ClipData.Item): Boolean {
    val uri = item.uri ?: return false
    val mime = context.contentResolver.getType(uri).orEmpty()
    if (mime.startsWith("image/", ignoreCase = true)) return true
    val streamTypes = runCatching { context.contentResolver.getStreamTypes(uri, "image/*") }.getOrNull()
    if (!streamTypes.isNullOrEmpty()) return true
    return uri.scheme == "content" || uri.scheme == "file"
}
