package com.suji.notes.ui.media

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Redo
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.Brush
import androidx.compose.material.icons.rounded.CropSquare
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material.icons.rounded.NorthEast
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material.icons.rounded.Title
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.SujiRepository
import com.suji.notes.core.sujiString
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.state.ImageAnnotateRequest
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import java.io.File

private data class AnnotatorToastStrings(
    val loadFailed: String,
    val saved: String,
    val saveFailed: String,
    val restored: String,
    val restoreFailed: String
)

/**
 * 全屏暗室图片涂鸦标注工作台（3 文件拆分之 3）：
 * - 画笔 / 荧光笔 / 矢量箭头 / 框选 / 文字标注 + 无限步撤销重做 + 首次原图幂等备份与一键恢复；
 * - 保存时通过 `saveImageBytes` 生成新路径并替换正文引用，零 Coil3 缓存陈旧且自动触发同步。
 */
@Composable
fun ImageAnnotatorOverlay(
    request: ImageAnnotateRequest?,
    repo: SujiRepository,
    onImageReplaced: (oldRef: String, newRef: String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit
) {
    var cached by remember { mutableStateOf<ImageAnnotateRequest?>(null) }
    if (request != null) cached = request

    AnimatedVisibility(visible = request != null, enter = fadeIn(tween(180)), exit = fadeOut(tween(150))) {
        val active = cached ?: return@AnimatedVisibility
        ImageAnnotatorSessionBody(active, repo, onImageReplaced, onDismiss, onToast)
    }
}

@Composable
private fun ImageAnnotatorSessionBody(
    request: ImageAnnotateRequest,
    repo: SujiRepository,
    onImageReplaced: (oldRef: String, newRef: String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    val sourceFile = remember(request.imageRef) { repo.resolveMediaFile(request.imageRef) }
    val msgs = AnnotatorToastStrings(
        loadFailed = sujiString(R.string.tr_annotator_load_failed),
        saved = sujiString(R.string.tr_annotator_saved),
        saveFailed = sujiString(R.string.tr_annotator_save_failed),
        restored = sujiString(R.string.tr_annotator_restored),
        restoreFailed = sujiString(R.string.tr_annotator_restore_failed)
    )
    var baseBitmap by remember(request.imageRef) { mutableStateOf<Bitmap?>(null) }
    var loading by remember(request.imageRef) { mutableStateOf(true) }
    var hasBackup by remember(request.imageRef) { mutableStateOf(false) }
    var saving by remember(request.imageRef) { mutableStateOf(false) }
    var history by remember(request.imageRef) { mutableStateOf(AnnotatorHistory()) }
    var activeTool by remember { mutableStateOf(AnnotatorTool.BRUSH) }
    var activeColorArgb by remember { mutableIntStateOf(AnnotatorSpec.PALETTE_ARGB.first()) }
    var widthIndex by remember { mutableIntStateOf(1) }
    var pendingTextAnchor by remember { mutableStateOf<NormalizedPoint?>(null) }
    var showDiscardDialog by remember { mutableStateOf(false) }

    LaunchedEffect(request.imageRef) {
        loading = true
        val bmp = AnnotatorBitmapIo.decodeBitmapWithExif(sourceFile)
        if (bmp == null) { onToast(msgs.loadFailed); onDismiss(); return@LaunchedEffect }
        baseBitmap = bmp
        hasBackup = AnnotatorBitmapIo.restoreOriginalBytes(repo, request.imageRef) != null
        loading = false
    }
    DisposableEffect(request.imageRef) {
        onDispose { baseBitmap?.let { if (!it.isRecycled) it.recycle() }; baseBitmap = null }
    }

    val requestExit = { if (!saving) { if (history.hasChanges) showDiscardDialog = true else onDismiss() } }
    BackHandler(onBack = requestExit)

    Column(modifier = Modifier.fillMaxSize().background(Color(0xFF0E100F))) {
        AnnotatorTopBar(
            canUndo = history.canUndo && !saving,
            canRedo = history.canRedo && !saving,
            hasBackup = hasBackup,
            saving = saving,
            hasChanges = history.hasChanges,
            onCancel = requestExit,
            onUndo = { history = history.undo() },
            onRedo = { history = history.redo() },
            onRestoreOriginal = {
                if (!saving && hasBackup) {
                    saving = true
                    launchRestoreOriginal(scope, repo, request, msgs, onImageReplaced, onDismiss, onToast) { saving = false }
                }
            },
            onSave = {
                val bmp = baseBitmap ?: return@AnnotatorTopBar
                if (saving) return@AnnotatorTopBar
                if (!history.hasChanges) { onDismiss(); return@AnnotatorTopBar }
                saving = true
                launchSaveAnnotated(scope, repo, request, sourceFile, bmp, history.strokes, msgs, onImageReplaced, onDismiss, onToast) { saving = false }
            }
        )
        Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), Alignment.Center) {
            val bmp = baseBitmap
            if (loading || bmp == null) {
                CircularProgressIndicator(color = Color.White.copy(alpha = 0.85f), strokeWidth = 2.dp)
            } else {
                val imageBitmap = remember(bmp) { bmp.asImageBitmap() }
                ImageAnnotatorCanvas(
                    imageBitmap = imageBitmap,
                    strokes = history.strokes,
                    activeTool = activeTool,
                    activeColorArgb = activeColorArgb,
                    activeWidthFraction = AnnotatorSpec.WIDTH_PRESETS[widthIndex],
                    onCommitStroke = { history = history.push(it) },
                    onRequestTextLabel = { pendingTextAnchor = it }
                )
            }
        }
        AnnotatorBottomToolbar(activeTool, activeColorArgb, widthIndex, { activeTool = it }, { activeColorArgb = it }, { widthIndex = it })
    }

    AnnotatorTextLabelDialog(
        visible = pendingTextAnchor != null,
        onDismiss = { pendingTextAnchor = null },
        onConfirm = { label ->
            pendingTextAnchor?.let { anchor ->
                history = history.push(AnnotatorStroke(AnnotatorTool.TEXT, activeColorArgb, AnnotatorSpec.WIDTH_PRESETS[widthIndex], listOf(anchor), label))
            }
            pendingTextAnchor = null
        }
    )
    if (showDiscardDialog) {
        AnnotatorDiscardDialog({ showDiscardDialog = false }, { showDiscardDialog = false; onDismiss() })
    }
}

private fun launchSaveAnnotated(
    scope: CoroutineScope,
    repo: SujiRepository,
    request: ImageAnnotateRequest,
    sourceFile: File,
    bmp: Bitmap,
    strokes: List<AnnotatorStroke>,
    msgs: AnnotatorToastStrings,
    onImageReplaced: (String, String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit,
    onErrorReset: () -> Unit
) {
    scope.launch {
        runCatching {
            val pngBytes = AnnotatorBitmapIo.renderAnnotationsToPng(bmp, strokes)
            AnnotatorBitmapIo.saveAnnotatedAndBackupOriginal(repo, request.noteId, request.imageRef, sourceFile, pngBytes).getOrThrow()
        }.onSuccess { newRef ->
            onImageReplaced(request.imageRef, newRef); onToast(msgs.saved); onDismiss()
        }.onFailure { err ->
            onErrorReset(); onToast("${msgs.saveFailed}：${err.message.orEmpty()}")
        }
    }
}

private fun launchRestoreOriginal(
    scope: CoroutineScope,
    repo: SujiRepository,
    request: ImageAnnotateRequest,
    msgs: AnnotatorToastStrings,
    onImageReplaced: (String, String) -> Unit,
    onDismiss: () -> Unit,
    onToast: (String) -> Unit,
    onErrorReset: () -> Unit
) {
    scope.launch {
        AnnotatorBitmapIo.restoreOriginalAndSave(repo, request.noteId, request.imageRef)
            .onSuccess { newRef -> onImageReplaced(request.imageRef, newRef); onToast(msgs.restored); onDismiss() }
            .onFailure { onErrorReset(); onToast(msgs.restoreFailed) }
    }
}

@Composable
private fun AnnotatorTopBar(
    canUndo: Boolean,
    canRedo: Boolean,
    hasBackup: Boolean,
    saving: Boolean,
    hasChanges: Boolean,
    onCancel: () -> Unit,
    onUndo: () -> Unit,
    onRedo: () -> Unit,
    onRestoreOriginal: () -> Unit,
    onSave: () -> Unit
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    Row(
        modifier = Modifier.fillMaxWidth().background(Color(0xFF151817)).statusBarsPadding().height(50.dp).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(Modifier.height(34.dp).clip(RoundedCornerShape(50)).clickable(enabled = !saving, onClick = onCancel).padding(horizontal = 10.dp), Alignment.Center) {
            Text(sujiString(R.string.tr_annotator_cancel), style = sujiTightTextStyle(fontFamily, 13.sp, 16.sp, Color.White.copy(alpha = 0.86f), FontWeight.Medium), maxLines = 1, softWrap = false)
        }
        Spacer(Modifier.weight(1f))
        StudioIconPill(Icons.AutoMirrored.Rounded.Undo, sujiString(R.string.tr_annotator_undo), canUndo, onUndo)
        StudioIconPill(Icons.AutoMirrored.Rounded.Redo, sujiString(R.string.tr_annotator_redo), canRedo, onRedo)
        if (hasBackup) {
            Row(
                modifier = Modifier.height(32.dp).clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.12f)).clickable(enabled = !saving, onClick = onRestoreOriginal).padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Icon(Icons.Rounded.Restore, null, tint = Color(0xFFEBC176), modifier = Modifier.size(14.dp))
                Text(sujiString(R.string.tr_annotator_restore_original), style = sujiTightTextStyle(fontFamily, 11.5.sp, 14.sp, Color(0xFFEBC176), FontWeight.Medium), maxLines = 1, softWrap = false)
            }
        }
        Spacer(Modifier.width(2.dp))
        Row(
            modifier = Modifier.height(34.dp).clip(RoundedCornerShape(50)).background(if (hasChanges) colors.accent else Color.White.copy(alpha = 0.18f)).clickable(enabled = !saving, onClick = onSave).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            if (saving) CircularProgressIndicator(color = Color.White, strokeWidth = 1.8.dp, modifier = Modifier.size(13.dp))
            Text(if (saving) sujiString(R.string.tr_annotator_saving) else sujiString(R.string.tr_annotator_save), style = sujiTightTextStyle(fontFamily, 12.5.sp, 15.sp, Color.White, FontWeight.SemiBold), maxLines = 1, softWrap = false)
        }
    }
}

@Composable
private fun StudioIconPill(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier.size(34.dp).clip(CircleShape).alpha(if (enabled) 1f else 0.34f).background(Color.White.copy(alpha = 0.10f)).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, label, tint = Color.White, modifier = Modifier.size(17.dp))
    }
}

@Composable
private fun AnnotatorBottomToolbar(
    activeTool: AnnotatorTool,
    activeColorArgb: Int,
    widthIndex: Int,
    onSelectTool: (AnnotatorTool) -> Unit,
    onSelectColor: (Int) -> Unit,
    onSelectWidthIndex: (Int) -> Unit
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val tools = listOf(
        Triple(AnnotatorTool.BRUSH, Icons.Rounded.Brush, sujiString(R.string.tr_annotator_tool_brush)),
        Triple(AnnotatorTool.HIGHLIGHTER, Icons.Rounded.Draw, sujiString(R.string.tr_annotator_tool_highlighter)),
        Triple(AnnotatorTool.ARROW, Icons.Rounded.NorthEast, sujiString(R.string.tr_annotator_tool_arrow)),
        Triple(AnnotatorTool.RECT, Icons.Rounded.CropSquare, sujiString(R.string.tr_annotator_tool_rect)),
        Triple(AnnotatorTool.TEXT, Icons.Rounded.Title, sujiString(R.string.tr_annotator_tool_text))
    )
    val dotSizes = listOf(6.dp, 9.5.dp, 13.5.dp)

    Column(
        modifier = Modifier.fillMaxWidth().background(Color(0xFF151817)).navigationBarsPadding().padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                for (argb in AnnotatorSpec.PALETTE_ARGB) {
                    val selected = argb == activeColorArgb
                    Box(
                        modifier = Modifier.size(26.dp).clip(CircleShape)
                            .border(if (selected) 2.2.dp else 1.dp, if (selected) Color.White else Color.White.copy(alpha = 0.28f), CircleShape)
                            .padding(if (selected) 3.dp else 1.5.dp).clip(CircleShape).background(Color(argb)).clickable { onSelectColor(argb) }
                    )
                }
            }
            Row(
                modifier = Modifier.clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.09f)).padding(horizontal = 6.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                dotSizes.forEachIndexed { idx, sz ->
                    val sel = idx == widthIndex
                    Box(Modifier.size(24.dp).clip(CircleShape).background(if (sel) Color.White.copy(alpha = 0.22f) else Color.Transparent).clickable { onSelectWidthIndex(idx) }, Alignment.Center) {
                        Box(Modifier.size(sz).clip(CircleShape).background(if (sel) Color.White else Color.White.copy(alpha = 0.55f)))
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            for ((tool, icon, label) in tools) {
                val sel = tool == activeTool
                Row(
                    modifier = Modifier.height(34.dp).clip(RoundedCornerShape(50)).background(if (sel) colors.accent else Color.White.copy(alpha = 0.09f)).clickable { onSelectTool(tool) }.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(icon, null, tint = Color.White, modifier = Modifier.size(15.dp))
                    Text(label, style = sujiTightTextStyle(fontFamily, 12.sp, 14.sp, if (sel) Color.White else Color.White.copy(alpha = 0.80f), if (sel) FontWeight.SemiBold else FontWeight.Normal), maxLines = 1, softWrap = false)
                }
            }
        }
    }
}
