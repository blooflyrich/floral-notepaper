package com.suji.notes.ui.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.ZoomIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import dev.chrisbanes.haze.HazeState
import java.io.File
import kotlin.math.roundToInt

/**
 * 1:1 复刻 `InlineImageResizeOverlay.tsx`：点击选中图片显示顶部紧凑比例条与右下角等比例拖拽手柄
 * （消费触摸防止误触发左滑返回，拖动实时显示竹青百分比微标）。
 */
@Composable
fun ResizableNoteImageBlock(
    src: String,
    alt: String,
    widthPercent: Int?,
    selected: Boolean,
    dockHaze: HazeState,
    resolveMediaFile: (String) -> File,
    onSelectToggle: () -> Unit,
    onCommitWidth: (Int?) -> Unit,
    onPreviewFullscreen: () -> Unit,
    onAnnotate: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val density = LocalDensity.current
    val model: Any = remember(src) {
        if (src.startsWith("http://", true) || src.startsWith("https://", true)) src else resolveMediaFile(src)
    }
    var draggingPct by remember(src, widthPercent) { mutableStateOf<Int?>(null) }
    val effectivePct = draggingPct ?: widthPercent?.coerceIn(20, 100) ?: 100
    val latestCommit by rememberUpdatedState(onCommitWidth)

    BoxWithConstraints(
        modifier = modifier.fillMaxWidth().padding(vertical = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        val containerPx = with(density) { maxWidth.toPx().coerceAtLeast(120f) }
        val fraction = (effectivePct / 100f).coerceIn(0.20f, 1f)

        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (selected) {
                ImageResizeToolbar(
                    activePct = effectivePct,
                    isAdaptive = widthPercent == null && draggingPct == null,
                    dockHaze = dockHaze,
                    onStep = { delta ->
                        latestCommit((((effectivePct + delta) / 5f).roundToInt() * 5).coerceIn(20, 100))
                    },
                    onReset = { latestCommit(null) },
                    onPreview = onPreviewFullscreen,
                    onAnnotate = onAnnotate,
                    onDelete = onDelete
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth(fraction)
                    .clip(RoundedCornerShape(12.dp))
                    .border(
                        width = if (selected) 1.5.dp else 0.6.dp,
                        color = if (selected) colors.accent else colors.paperDeep.copy(alpha = 0.45f),
                        shape = RoundedCornerShape(12.dp)
                    )
                    .clickable(onClick = onSelectToggle)
            ) {
                AsyncImage(
                    model = model,
                    contentDescription = alt.ifBlank { "笔记图片" },
                    contentScale = ContentScale.FillWidth,
                    modifier = Modifier.fillMaxWidth()
                )
                if (selected) {
                    ImageResizeDragHandle(
                        containerPx = containerPx,
                        effectivePct = effectivePct,
                        draggingPct = draggingPct,
                        onDraggingPctChange = { draggingPct = it },
                        onCommit = latestCommit,
                        modifier = Modifier.align(Alignment.BottomEnd)
                    )
                }
            }
        }
    }
}

@Composable
private fun ImageResizeDragHandle(
    containerPx: Float,
    effectivePct: Int,
    draggingPct: Int?,
    onDraggingPctChange: (Int?) -> Unit,
    onCommit: (Int?) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val startPctState by rememberUpdatedState(effectivePct)
    val latestPctState by rememberUpdatedState(draggingPct)
    val onDragChange by rememberUpdatedState(onDraggingPctChange)
    val onCommitState by rememberUpdatedState(onCommit)

    Box(modifier = modifier) {
        if (draggingPct != null) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 38.dp, bottom = 10.dp)
                    .clip(RoundedCornerShape(50))
                    .background(colors.accent)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text("$draggingPct%", color = colors.onAccent, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
            }
        }
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(6.dp)
                .size(28.dp)
                .clip(CircleShape)
                .background(colors.accent)
                .border(1.5.dp, Color.White, CircleShape)
                .pointerInput(containerPx) {
                    var startPx = 0f
                    var totalDx = 0f
                    detectDragGestures(
                        onDragStart = {
                            startPx = containerPx * (startPctState / 100f)
                            totalDx = 0f
                            onDragChange(startPctState)
                        },
                        onDragEnd = {
                            val finalPct = latestPctState
                            onDragChange(null)
                            if (finalPct != null) onCommitState(finalPct)
                        },
                        onDragCancel = { onDragChange(null) }
                    ) { change, dragAmount ->
                        change.consume()
                        totalDx += dragAmount.x * 2f
                        val nextPx = (startPx + totalDx).coerceIn(containerPx * 0.2f, containerPx)
                        onDragChange(((nextPx / containerPx) * 100f).roundToInt().coerceIn(20, 100))
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Rounded.OpenInFull, "拖拽等比例缩放图片", tint = colors.onAccent, modifier = Modifier.size(14.dp))
        }
    }
}

@Composable
private fun ImageResizeToolbar(
    activePct: Int,
    isAdaptive: Boolean,
    dockHaze: HazeState,
    onStep: (Int) -> Unit,
    onReset: () -> Unit,
    onPreview: () -> Unit,
    onAnnotate: (() -> Unit)?,
    onDelete: (() -> Unit)?
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    SujiGlassSurface(hazeState = dockHaze, shape = RoundedCornerShape(50), enablePrism = false, elevation = 6.dp) {
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            EditorTinyIconChip(Icons.Rounded.Remove, "缩小 10%", enabled = activePct > 20) { onStep(-10) }
            Text("$activePct%", style = sujiTightTextStyle(FontFamily.Monospace, 11.sp, 14.sp, colors.inkSoft), modifier = Modifier.padding(horizontal = 4.dp))
            EditorTinyIconChip(Icons.Rounded.Add, "放大 10%", enabled = activePct < 100) { onStep(10) }
            Text(
                text = "适应",
                style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, if (isAdaptive) colors.inkGhost.copy(alpha = 0.5f) else colors.accent, FontWeight.Medium),
                modifier = Modifier.clip(RoundedCornerShape(50)).clickable(enabled = !isAdaptive, onClick = onReset).padding(horizontal = 7.dp, vertical = 4.dp)
            )
            Box(Modifier.padding(horizontal = 2.dp).width(0.7.dp).height(14.dp).background(colors.paperDeep.copy(alpha = 0.7f)))
            Row(
                modifier = Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onPreview).padding(horizontal = 7.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Icon(Icons.Rounded.ZoomIn, null, tint = colors.inkSoft, modifier = Modifier.size(13.dp))
                Text("大图", style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, colors.inkSoft))
            }
            if (onAnnotate != null) {
                Row(
                    modifier = Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onAnnotate).padding(horizontal = 7.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Icon(Icons.Rounded.Edit, null, tint = colors.inkSoft, modifier = Modifier.size(12.dp))
                    Text("标注", style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, colors.inkSoft))
                }
            }
            if (onDelete != null) {
                EditorTinyIconChip(Icons.Rounded.DeleteOutline, "删除图片", tint = colors.danger, onClick = onDelete)
            }
        }
    }
}

@Composable
internal fun EditorTinyIconChip(
    icon: ImageVector,
    desc: String,
    enabled: Boolean = true,
    tint: Color = LocalSujiColors.current.inkSoft,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier.size(26.dp).clip(CircleShape).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, desc, tint = if (enabled) tint else tint.copy(alpha = 0.35f), modifier = Modifier.size(14.dp))
    }
}

/**
 * 轻量高清大图查看弹窗（双指缩放 1×~4× + 双击复位，Stage 4 将升级多图画廊与标注画布）。
 */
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
