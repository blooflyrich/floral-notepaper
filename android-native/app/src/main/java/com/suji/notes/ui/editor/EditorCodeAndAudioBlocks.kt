package com.suji.notes.ui.editor

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.MediaPlayer
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.theme.LocalSujiColors
import kotlinx.coroutines.delay
import java.io.File
import kotlin.math.roundToInt

/**
 * 1:1 v3.2.2 代码块卡片：移动端右上角常驻清晰「复制」按钮，点击秒切「已复制 ✓」。
 */
@Composable
fun CodeBlockCard(
    language: String,
    code: String,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val context = LocalContext.current
    var copied by remember(code) { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1600L)
            copied = false
        }
    }

    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp)
            .clip(shape)
            .background(colors.paperWarm.copy(alpha = if (colors.isDark) 0.92f else 0.85f))
            .border(0.65.dp, colors.paperDeep.copy(alpha = 0.70f), shape)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.paperDeep.copy(alpha = if (colors.isDark) 0.35f else 0.32f))
                .padding(horizontal = 11.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = language.ifBlank { "code" },
                fontSize = 10.5.sp,
                fontFamily = FontFamily.Monospace,
                color = colors.inkFaint
            )
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (copied) colors.accentMist else colors.paper.copy(alpha = 0.65f))
                    .clickable {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        cm?.setPrimaryClip(ClipData.newPlainText("suji-code", code))
                        copied = true
                    }
                    .padding(horizontal = 8.dp, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.5.dp)
            ) {
                Icon(
                    imageVector = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
                    contentDescription = sujiString(R.string.tr_markdown_copy),
                    tint = if (copied) colors.accent else colors.inkSoft,
                    modifier = Modifier.size(11.dp)
                )
                Text(
                    text = if (copied) sujiString(R.string.tr_markdown_copied) else sujiString(R.string.tr_markdown_copy),
                    fontSize = 10.5.sp,
                    color = if (copied) colors.accent else colors.inkSoft,
                    maxLines = 1,
                    softWrap = false
                )
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Text(
                text = code,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.5.sp,
                lineHeight = 19.sp,
                color = colors.ink
            )
        }
    }
}

private object EditorAudioCoordinator {
    var activeStop: (() -> Unit)? = null
    fun claim(stopCurrent: () -> Unit) {
        if (activeStop !== stopCurrent) activeStop?.invoke()
        activeStop = stopCurrent
    }
    fun release(stopCurrent: () -> Unit) {
        if (activeStop === stopCurrent) activeStop = null
    }
}

/**
 * 极简清透宣纸语音条（支持播放/暂停、进度拖拽、真实时长显示、多条音频互斥暂停）。
 */
@Composable
fun InlineAudioCard(
    src: String,
    resolveMediaFile: (String) -> File,
    onDelete: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val file = remember(src) { resolveMediaFile(src) }
    var playing by remember(src) { mutableStateOf(false) }
    var durationMs by remember(src) { mutableIntStateOf(0) }
    var positionMs by remember(src) { mutableIntStateOf(0) }
    val playerHolder = remember(src) { arrayOfNulls<MediaPlayer>(1) }

    fun stopAndRelease() {
        playing = false
        runCatching { playerHolder[0]?.stop() }
        runCatching { playerHolder[0]?.release() }
        playerHolder[0] = null
        positionMs = 0
    }

    val stopCallback = remember(src) { { stopAndRelease() } }
    DisposableEffect(src) {
        onDispose {
            EditorAudioCoordinator.release(stopCallback)
            stopAndRelease()
        }
    }

    LaunchedEffect(playing) {
        while (playing) {
            val mp = playerHolder[0]
            if (mp != null && mp.isPlaying) {
                positionMs = mp.currentPosition
                if (durationMs <= 0) durationMs = mp.duration.coerceAtLeast(0)
            }
            delay(180L)
        }
    }

    fun togglePlay() {
        val current = playerHolder[0]
        if (playing && current != null) {
            runCatching { current.pause() }
            playing = false
            return
        }
        if (current != null) {
            EditorAudioCoordinator.claim(stopCallback)
            runCatching { current.start(); playing = true }
            return
        }
        if (!file.exists()) return
        EditorAudioCoordinator.claim(stopCallback)
        runCatching {
            val mp = MediaPlayer().apply {
                setDataSource(file.absolutePath)
                prepare()
                setOnCompletionListener {
                    playing = false
                    positionMs = 0
                    runCatching { seekTo(0) }
                }
            }
            playerHolder[0] = mp
            durationMs = mp.duration.coerceAtLeast(0)
            mp.start()
            playing = true
        }
    }

    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 5.dp)
            .clip(shape)
            .background(colors.accentMist.copy(alpha = if (colors.isDark) 0.45f else 0.58f))
            .border(0.65.dp, colors.accent.copy(alpha = 0.22f), shape)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Box(
            modifier = Modifier.size(32.dp).clip(CircleShape).background(colors.accent).clickable(onClick = ::togglePlay),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                contentDescription = if (playing) "暂停语音" else "播放语音",
                tint = colors.onAccent,
                modifier = Modifier.size(18.dp)
            )
        }
        Slider(
            value = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f,
            onValueChange = { frac ->
                val target = (frac * durationMs).roundToInt()
                positionMs = target
                runCatching { playerHolder[0]?.seekTo(target) }
            },
            colors = SliderDefaults.colors(
                thumbColor = colors.accent,
                activeTrackColor = colors.accent,
                inactiveTrackColor = colors.accent.copy(alpha = 0.22f)
            ),
            modifier = Modifier.weight(1f).height(28.dp)
        )
        Text(
            text = "${formatAudioMs(positionMs)}/${formatAudioMs(durationMs)}",
            fontFamily = FontFamily.Monospace,
            fontSize = 10.sp,
            color = colors.inkFaint,
            maxLines = 1,
            softWrap = false
        )
        if (onDelete != null) {
            EditorTinyIconChip(Icons.Rounded.DeleteOutline, "删除录音", tint = colors.danger, onClick = onDelete)
        }
    }
}

private fun formatAudioMs(ms: Int): String {
    val sec = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(sec / 60, sec % 60)
}

/** 轻量高清大图查看弹窗（双指缩放 1×~4× + 双击复位，Stage 4 将升级多图画廊与标注画布）。 */
@Composable
fun NoteImageLightboxDialog(
    src: String?,
    resolveMediaFile: (String) -> File,
    onDismiss: () -> Unit
) {
    if (src.isNullOrBlank()) return
    val model: Any = remember(src) {
        if (src.startsWith("http://", true) || src.startsWith("https://", true)) src else resolveMediaFile(src)
    }
    var scale by remember(src) { mutableFloatStateOf(1f) }
    var offsetX by remember(src) { mutableFloatStateOf(0f) }
    var offsetY by remember(src) { mutableFloatStateOf(0f) }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.92f))
                .pointerInput(src) {
                    detectTapGestures(
                        onDoubleTap = {
                            if (scale > 1.1f) { scale = 1f; offsetX = 0f; offsetY = 0f } else scale = 2.4f
                        },
                        onTap = { onDismiss() }
                    )
                }
                .pointerInput(src) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        val nextScale = (scale * zoom).coerceIn(1f, 4f)
                        scale = nextScale
                        if (nextScale <= 1.02f) { offsetX = 0f; offsetY = 0f }
                        else { offsetX += pan.x; offsetY += pan.y }
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            AsyncImage(
                model = model,
                contentDescription = "图片大图预览",
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    scaleX = scale; scaleY = scale; translationX = offsetX; translationY = offsetY
                }
            )
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 42.dp, end = 18.dp)
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.18f))
                    .clickable(onClick = onDismiss),
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Rounded.Close, "关闭大图", tint = Color.White, modifier = Modifier.size(20.dp))
            }
        }
    }
}
