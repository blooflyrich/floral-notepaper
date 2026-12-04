package com.suji.notes.ui.media

import android.graphics.Bitmap
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.suji.notes.R
import com.suji.notes.core.sujiString
import kotlin.math.hypot
import kotlin.math.max

internal data class TextEditRequest(
    val anchor: NormalizedPoint,
    val initialText: String = "",
    val initialTextBg: Boolean = true,
    val editingObjectId: String? = null
)

/**
 * 1:1 复刻 v3.2.2 交互的图片标注画布（默认「选择」模式）：
 * - 任意模式下支持**双指缩放（1×~4.5×）与双指平移**（自动取消未成型误触点）；
 * - 选择模式下：单指拖角点/箭头端点缩放变形、单指拖标注对象自由移动、双击文字改字、单指拖空白平移图片、双击空白重置/放大；
 * - 绘制/打码模式下实时预览，松手落盘；裁剪模式下四隅 L 型手柄 + 三分线引导；
 * - 在 `PointerEventPass.Main` 全量消费手势，绝不与 `SujiSwipeBackContainer` 冲突。
 */
@Composable
internal fun ImageAnnotatorCanvas(
    baseBitmap: Bitmap,
    objects: List<AnnotatorObject>,
    selectedId: String?,
    activeTool: AnnotatorTool,
    activeColorArgb: Int,
    activeWidthFraction: Float,
    cropActive: Boolean,
    cropRect: NormalizedRect,
    viewport: ViewportTransform,
    onViewportChange: (ViewportTransform) -> Unit,
    onSelectObject: (String?) -> Unit,
    onCommitObjects: (List<AnnotatorObject>, selectIdAfter: String?) -> Unit,
    onAddNewObject: (AnnotatorObject) -> Unit,
    onCropRectChange: (NormalizedRect) -> Unit,
    onRequestTextEdit: (TextEditRequest) -> Unit,
    modifier: Modifier = Modifier
) {
    val density = LocalDensity.current
    val handleRadiusPx = with(density) { 10.dp.toPx() }
    val imageBitmap = remember(baseBitmap) { baseBitmap.asImageBitmap() }
    var boxSize by remember { mutableStateOf(IntSize.Zero) }
    var draftObject by remember { mutableStateOf<AnnotatorObject?>(null) }
    var liveOverride by remember { mutableStateOf<AnnotatorObject?>(null) }
    val lastTapRef = remember { arrayOf<Triple<Long, Offset, String?>?>(null) }

    val fitRect = remember(boxSize, baseBitmap.width, baseBitmap.height) {
        AnnotatorSpec.computeFitImageRect(
            boxSize.width.toFloat(), boxSize.height.toFloat(),
            baseBitmap.width.toFloat(), baseBitmap.height.toFloat()
        )
    }

    val stateRef = rememberUpdatedState(
        CanvasGestureSnapshot(
            boxSize = boxSize, fit = fitRect, objects = objects, selectedId = selectedId,
            tool = activeTool, colorArgb = activeColorArgb, widthFrac = activeWidthFraction,
            cropActive = cropActive, cropRect = cropRect, viewport = viewport,
            handleHitPx = with(density) { 26.dp.toPx() },
            onViewport = onViewportChange, onSelect = onSelectObject,
            onCommitObjects = onCommitObjects, onAddNew = onAddNewObject,
            onCropChange = onCropRectChange, onTextEdit = onRequestTextEdit,
            onDraft = { draftObject = it }, onLiveOverride = { liveOverride = it },
            lastTapRef = lastTapRef
        )
    )

    Box(
        modifier = modifier
            .fillMaxSize()
            .clipToBounds()
            .onSizeChanged { boxSize = it }
            .pointerInput(Unit) { handleAnnotatorGestures { stateRef.value } },
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = viewport.scale
                    scaleY = viewport.scale
                    translationX = viewport.offsetX
                    translationY = viewport.offsetY
                }
        ) {
            Image(
                bitmap = imageBitmap,
                contentDescription = sujiString(R.string.tr_annotator_title),
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize()
            )
            Canvas(modifier = Modifier.fillMaxSize()) {
                if (fitRect.width <= 1f || fitRect.height <= 1f) return@Canvas
                val nc = drawContext.canvas.nativeCanvas
                clipRect(fitRect.left, fitRect.top, fitRect.right, fitRect.bottom) {
                    for (obj in objects) {
                        val rendered = if (liveOverride?.id == obj.id) liveOverride!! else obj
                        AnnotatorBitmapIo.drawObjectOnCanvas(nc, baseBitmap, rendered, fitRect.left, fitRect.top, fitRect.width, fitRect.height)
                    }
                    draftObject?.let {
                        AnnotatorBitmapIo.drawObjectOnCanvas(nc, baseBitmap, it, fitRect.left, fitRect.top, fitRect.width, fitRect.height)
                    }
                }
                if (!cropActive && activeTool == AnnotatorTool.SELECT && selectedId != null) {
                    val target = liveOverride?.takeIf { it.id == selectedId } ?: objects.firstOrNull { it.id == selectedId }
                    if (target != null) {
                        val invHandle = (handleRadiusPx / viewport.scale.coerceAtLeast(1f)).coerceAtLeast(5f)
                        AnnotatorBitmapIo.drawSelectionOverlay(nc, target, fitRect.left, fitRect.top, fitRect.width, fitRect.height, invHandle)
                    }
                }
                if (cropActive) {
                    drawCropMask(nc, fitRect, cropRect, (with(density) { 18.dp.toPx() } / viewport.scale.coerceAtLeast(1f)))
                }
            }
        }
    }
}

private class CanvasGestureSnapshot(
    val boxSize: IntSize,
    val fit: FitImageRect,
    val objects: List<AnnotatorObject>,
    val selectedId: String?,
    val tool: AnnotatorTool,
    val colorArgb: Int,
    val widthFrac: Float,
    val cropActive: Boolean,
    val cropRect: NormalizedRect,
    val viewport: ViewportTransform,
    val handleHitPx: Float,
    val onViewport: (ViewportTransform) -> Unit,
    val onSelect: (String?) -> Unit,
    val onCommitObjects: (List<AnnotatorObject>, String?) -> Unit,
    val onAddNew: (AnnotatorObject) -> Unit,
    val onCropChange: (NormalizedRect) -> Unit,
    val onTextEdit: (TextEditRequest) -> Unit,
    val onDraft: (AnnotatorObject?) -> Unit,
    val onLiveOverride: (AnnotatorObject?) -> Unit,
    val lastTapRef: Array<Triple<Long, Offset, String?>?>
)

private enum class DragKind { NONE, PAN_IMAGE, MOVE_OBJECT, RESIZE_OBJECT, DRAW_OBJECT, CROP_CORNER, CROP_MOVE, PINCH }

private suspend fun PointerInputScope.handleAnnotatorGestures(read: () -> CanvasGestureSnapshot) {
    val slop = viewConfiguration.touchSlop
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        down.consume()
        val s0 = read()
        val cw = s0.boxSize.width.toFloat(); val ch = s0.boxSize.height.toFloat()
        if (s0.fit.width <= 1f || s0.fit.height <= 1f) return@awaitEachGesture

        val startScreen = down.position
        val startNorm = s0.viewport.screenToNormalized(startScreen.x, startScreen.y, cw, ch, s0.fit, clamp = false)
        val clampedStart = NormalizedPoint(startNorm.x.coerceIn(0f, 1f), startNorm.y.coerceIn(0f, 1f))
        val hRadX = s0.handleHitPx / (s0.fit.width * s0.viewport.scale).coerceAtLeast(1f)
        val hRadY = s0.handleHitPx / (s0.fit.height * s0.viewport.scale).coerceAtLeast(1f)

        var mode = DragKind.NONE
        var activeHandle = AnnotatorHandle.NONE
        var targetObj: AnnotatorObject? = null
        var anchorBounds = NormalizedRect(0f, 0f, 1f, 1f)
        var baseCrop = s0.cropRect
        var baseVp = s0.viewport
        var draftPts = mutableListOf(clampedStart)
        var moved = false
        var prevPinchDist = 0f
        var prevPinchCenter = Offset.Zero

        if (s0.cropActive) {
            val chHit = hitCropCorner(clampedStart, s0.cropRect, hRadX * 1.2f, hRadY * 1.2f)
            if (chHit != AnnotatorHandle.NONE) { mode = DragKind.CROP_CORNER; activeHandle = chHit }
            else if (s0.cropRect.contains(clampedStart.x, clampedStart.y)) mode = DragKind.CROP_MOVE
            else mode = DragKind.PAN_IMAGE
        } else if (s0.tool == AnnotatorTool.SELECT) {
            val sel = s0.objects.firstOrNull { it.id == s0.selectedId }
            val hHit = sel?.let { AnnotatorSpec.hitTestHandle(it, startNorm, s0.fit.width, s0.fit.height, hRadX, hRadY) } ?: AnnotatorHandle.NONE
            if (sel != null && hHit != AnnotatorHandle.NONE) {
                mode = DragKind.RESIZE_OBJECT; targetObj = sel; activeHandle = hHit
                anchorBounds = AnnotatorSpec.computeObjectBounds(sel, s0.fit.width, s0.fit.height)
            } else {
                val hitObj = AnnotatorSpec.hitTestObject(s0.objects, startNorm, s0.fit.width, s0.fit.height, max(hRadX, hRadY) * 0.9f)
                if (hitObj != null) {
                    mode = DragKind.MOVE_OBJECT; targetObj = hitObj; s0.onSelect(hitObj.id)
                } else {
                    mode = DragKind.PAN_IMAGE
                }
            }
        } else if (s0.tool != AnnotatorTool.TEXT && s0.tool != AnnotatorTool.STEP) {
            mode = DragKind.DRAW_OBJECT
        }

        var currentLive: AnnotatorObject? = null
        var currentDraft: AnnotatorObject? = null

        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Main)
            val pressed = ev.changes.filter { it.pressed }
            ev.changes.forEach { it.consume() }
            if (pressed.isEmpty()) break

            if (pressed.size >= 2) {
                val p0 = pressed[0].position; val p1 = pressed[1].position
                val dist = hypot((p1.x - p0.x).toDouble(), (p1.y - p0.y).toDouble()).toFloat().coerceAtLeast(10f)
                val center = (p0 + p1) * 0.5f
                if (mode != DragKind.PINCH) {
                    mode = DragKind.PINCH; moved = true
                    currentDraft = null; currentLive = null
                    s0.onDraft(null); s0.onLiveOverride(null)
                    prevPinchDist = dist; prevPinchCenter = center
                    baseVp = read().viewport
                } else {
                    val factor = dist / prevPinchDist.coerceAtLeast(10f)
                    val panDelta = center - prevPinchCenter
                    val next = AnnotatorSpec.clampViewport(baseVp.scale * factor, baseVp.offsetX + panDelta.x, baseVp.offsetY + panDelta.y, s0.fit, cw, ch)
                    s0.onViewport(next)
                    baseVp = next; prevPinchDist = dist; prevPinchCenter = center
                }
                continue
            }

            if (mode == DragKind.PINCH) continue
            val pos = pressed.first().position
            if (!moved && hypot((pos.x - startScreen.x).toDouble(), (pos.y - startScreen.y).toDouble()) > slop * 0.55f) {
                moved = true
            }
            if (!moved) continue

            val curNorm = s0.viewport.screenToNormalized(pos.x, pos.y, cw, ch, s0.fit, clamp = false)
            val clampedCur = NormalizedPoint(curNorm.x.coerceIn(0f, 1f), curNorm.y.coerceIn(0f, 1f))
            when (mode) {
                DragKind.PAN_IMAGE -> {
                    val dx = pos.x - startScreen.x; val dy = pos.y - startScreen.y
                    s0.onViewport(AnnotatorSpec.clampViewport(baseVp.scale, baseVp.offsetX + dx, baseVp.offsetY + dy, s0.fit, cw, ch))
                }
                DragKind.MOVE_OBJECT -> targetObj?.let { orig ->
                    val updated = AnnotatorSpec.translateObject(orig, curNorm.x - startNorm.x, curNorm.y - startNorm.y)
                    currentLive = updated; s0.onLiveOverride(updated)
                }
                DragKind.RESIZE_OBJECT -> targetObj?.let { orig ->
                    val updated = AnnotatorSpec.resizeObject(orig, activeHandle, clampedCur, anchorBounds)
                    currentLive = updated; s0.onLiveOverride(updated)
                }
                DragKind.DRAW_OBJECT -> {
                    if (s0.tool == AnnotatorTool.BRUSH || s0.tool == AnnotatorTool.HIGHLIGHTER) {
                        val last = draftPts.last()
                        if (hypot((clampedCur.x - last.x).toDouble(), (clampedCur.y - last.y).toDouble()) > 0.0025) draftPts.add(clampedCur)
                        currentDraft = AnnotatorObject(tool = s0.tool, colorArgb = s0.colorArgb, widthFraction = s0.widthFrac, points = draftPts.toList())
                    } else {
                        currentDraft = AnnotatorObject(tool = s0.tool, colorArgb = s0.colorArgb, widthFraction = s0.widthFrac, points = listOf(clampedStart, clampedCur))
                    }
                    s0.onDraft(currentDraft)
                }
                DragKind.CROP_CORNER -> s0.onCropChange(resizeCropRect(baseCrop, activeHandle, clampedCur))
                DragKind.CROP_MOVE -> {
                    val dx = clampedCur.x - clampedStart.x; val dy = clampedCur.y - clampedStart.y
                    val w = baseCrop.width; val h = baseCrop.height
                    val nl = (baseCrop.left + dx).coerceIn(0f, 1f - w)
                    val nt = (baseCrop.top + dy).coerceIn(0f, 1f - h)
                    s0.onCropChange(NormalizedRect(nl, nt, nl + w, nt + h))
                }
                else -> Unit
            }
        }

        s0.onDraft(null); s0.onLiveOverride(null)
        if (mode == DragKind.PINCH) return@awaitEachGesture

        val live = currentLive
        if (live != null) {
            s0.onCommitObjects(s0.objects.map { if (it.id == live.id) live else it }, live.id)
            return@awaitEachGesture
        }
        val draft = currentDraft
        if (draft != null && AnnotatorSpec.isValidNewObject(draft)) {
            val finalized = if (draft.tool in setOf(AnnotatorTool.RECT, AnnotatorTool.ELLIPSE, AnnotatorTool.MOSAIC)) {
                draft.copy(points = AnnotatorSpec.normalizeBoxPoints(draft.points.first(), draft.points.last()))
            } else draft
            s0.onAddNew(finalized)
            return@awaitEachGesture
        }

        if (!moved && !s0.cropActive) {
            handleSingleOrDoubleTap(s0, down.uptimeMillis, startScreen, clampedStart, targetObj, cw, ch)
        }
    }
}

private fun handleSingleOrDoubleTap(
    s: CanvasGestureSnapshot,
    nowMs: Long,
    screenPos: Offset,
    normPos: NormalizedPoint,
    hitObj: AnnotatorObject?,
    cw: Float,
    ch: Float
) {
    when (s.tool) {
        AnnotatorTool.TEXT -> s.onTextEdit(TextEditRequest(anchor = normPos, initialTextBg = true))
        AnnotatorTool.STEP -> s.onAddNew(
            AnnotatorObject(
                tool = AnnotatorTool.STEP,
                colorArgb = s.colorArgb,
                widthFraction = s.widthFrac,
                points = listOf(normPos),
                stepNumber = AnnotatorSpec.nextStepNumber(s.objects)
            )
        )
        AnnotatorTool.SELECT -> {
            val prev = s.lastTapRef[0]
            val isDouble = prev != null && (nowMs - prev.first) <= 320L &&
                hypot((screenPos.x - prev.second.x).toDouble(), (screenPos.y - prev.second.y).toDouble()) < 72.0
            if (isDouble) {
                s.lastTapRef[0] = null
                if (hitObj != null && hitObj.tool == AnnotatorTool.TEXT) {
                    s.onTextEdit(TextEditRequest(hitObj.points.first(), hitObj.text, hitObj.textBg, hitObj.id))
                } else {
                    val nextScale = if (s.viewport.scale > 1.15f) 1f else 2.2f
                    s.onViewport(AnnotatorSpec.clampViewport(nextScale, 0f, 0f, s.fit, cw, ch))
                }
            } else {
                s.lastTapRef[0] = Triple(nowMs, screenPos, hitObj?.id)
                if (hitObj == null) s.onSelect(null)
            }
        }
        else -> Unit
    }
}

private fun hitCropCorner(p: NormalizedPoint, r: NormalizedRect, rx: Float, ry: Float): AnnotatorHandle {
    fun near(x: Float, y: Float): Boolean {
        val dx = (p.x - x) / rx.coerceAtLeast(0.01f); val dy = (p.y - y) / ry.coerceAtLeast(0.01f)
        return dx * dx + dy * dy <= 1f
    }
    return when {
        near(r.left, r.top) -> AnnotatorHandle.TOP_LEFT
        near(r.right, r.top) -> AnnotatorHandle.TOP_RIGHT
        near(r.left, r.bottom) -> AnnotatorHandle.BOTTOM_LEFT
        near(r.right, r.bottom) -> AnnotatorHandle.BOTTOM_RIGHT
        else -> AnnotatorHandle.NONE
    }
}

private fun resizeCropRect(base: NormalizedRect, h: AnnotatorHandle, t: NormalizedPoint): NormalizedRect {
    val minS = 0.08f
    var l = base.left; var top = base.top; var r = base.right; var b = base.bottom
    when (h) {
        AnnotatorHandle.TOP_LEFT -> { l = t.x.coerceIn(0f, r - minS); top = t.y.coerceIn(0f, b - minS) }
        AnnotatorHandle.TOP_RIGHT -> { r = t.x.coerceIn(l + minS, 1f); top = t.y.coerceIn(0f, b - minS) }
        AnnotatorHandle.BOTTOM_LEFT -> { l = t.x.coerceIn(0f, r - minS); b = t.y.coerceIn(top + minS, 1f) }
        AnnotatorHandle.BOTTOM_RIGHT -> { r = t.x.coerceIn(l + minS, 1f); b = t.y.coerceIn(top + minS, 1f) }
        else -> Unit
    }
    return NormalizedRect(l, top, r, b)
}

private fun drawCropMask(canvas: android.graphics.Canvas, fit: FitImageRect, c: NormalizedRect, arm: Float) {
    val cr = RectF(fit.toCanvasX(c.left), fit.toCanvasY(c.top), fit.toCanvasX(c.right), fit.toCanvasY(c.bottom))
    val dim = Paint().apply { color = 0x99000000.toInt() }
    canvas.drawRect(fit.left, fit.top, fit.right, cr.top, dim)
    canvas.drawRect(fit.left, cr.bottom, fit.right, fit.bottom, dim)
    canvas.drawRect(fit.left, cr.top, cr.left, cr.bottom, dim)
    canvas.drawRect(cr.right, cr.top, fit.right, cr.bottom, dim)
    val grid = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x66FFFFFF; strokeWidth = max(1f, arm * 0.06f); style = Paint.Style.STROKE }
    canvas.drawRect(cr, grid)
    canvas.drawLine(cr.left + cr.width() / 3f, cr.top, cr.left + cr.width() / 3f, cr.bottom, grid)
    canvas.drawLine(cr.left + cr.width() * 2f / 3f, cr.top, cr.left + cr.width() * 2f / 3f, cr.bottom, grid)
    canvas.drawLine(cr.left, cr.top + cr.height() / 3f, cr.right, cr.top + cr.height() / 3f, grid)
    canvas.drawLine(cr.left, cr.top + cr.height() * 2f / 3f, cr.right, cr.top + cr.height() * 2f / 3f, grid)
    val corner = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt(); strokeWidth = max(3f, arm * 0.22f); strokeCap = Paint.Cap.ROUND }
    fun lMark(x: Float, y: Float, dx: Float, dy: Float) {
        canvas.drawLine(x, y, x + dx * arm, y, corner); canvas.drawLine(x, y, x, y + dy * arm, corner)
    }
    lMark(cr.left, cr.top, 1f, 1f); lMark(cr.right, cr.top, -1f, 1f)
    lMark(cr.left, cr.bottom, 1f, -1f); lMark(cr.right, cr.bottom, -1f, -1f)
}
