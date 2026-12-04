package com.suji.notes.ui.media

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.suji.notes.R
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * 涂鸦标注交互画布（3 文件拆分之 2）：
 * - 在 `PointerEventPass.Main` 全量消费手势，杜绝与底层 `SujiSwipeBackContainer` 冲突；
 * - 实时绘制平滑二次贝塞尔画笔、半透明荧光笔、矢量箭头、圆角框选与描边文字标注。
 */
@Composable
internal fun ImageAnnotatorCanvas(
    imageBitmap: ImageBitmap,
    strokes: List<AnnotatorStroke>,
    activeTool: AnnotatorTool,
    activeColorArgb: Int,
    activeWidthFraction: Float,
    onCommitStroke: (AnnotatorStroke) -> Unit,
    onRequestTextLabel: (NormalizedPoint) -> Unit,
    modifier: Modifier = Modifier
) {
    var boxSize by remember { mutableStateOf(IntSize.Zero) }
    var draftStroke by remember { mutableStateOf<AnnotatorStroke?>(null) }

    val latestTool by rememberUpdatedState(activeTool)
    val latestColor by rememberUpdatedState(activeColorArgb)
    val latestWidth by rememberUpdatedState(activeWidthFraction)
    val latestCommit by rememberUpdatedState(onCommitStroke)
    val latestTextReq by rememberUpdatedState(onRequestTextLabel)

    val fitRect = remember(boxSize, imageBitmap.width, imageBitmap.height) {
        AnnotatorSpec.computeFitImageRect(
            canvasW = boxSize.width.toFloat(),
            canvasH = boxSize.height.toFloat(),
            imageW = imageBitmap.width.toFloat(),
            imageH = imageBitmap.height.toFloat()
        )
    }
    val latestFitRect by rememberUpdatedState(fitRect)

    val textOutlinePaint = remember {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
        }
    }
    val textFillPaint = remember {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .onSizeChanged { boxSize = it }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    down.consume()
                    val rect = latestFitRect
                    if (rect.width <= 1f || rect.height <= 1f) return@awaitEachGesture
                    val startPt = rect.toNormalized(down.position.x, down.position.y)
                    val tool = latestTool
                    if (tool == AnnotatorTool.TEXT) {
                        if (rect.contains(down.position.x, down.position.y)) {
                            latestTextReq(startPt)
                        }
                        return@awaitEachGesture
                    }
                    val color = latestColor
                    val widthFrac = latestWidth
                    val points = mutableListOf(startPt)
                    draftStroke = AnnotatorStroke(tool, color, widthFrac, points.toList())

                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Main)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: event.changes.firstOrNull()
                        if (change == null || !change.pressed) {
                            change?.consume()
                            break
                        }
                        change.consume()
                        val cur = rect.toNormalized(change.position.x, change.position.y)
                        when (tool) {
                            AnnotatorTool.BRUSH, AnnotatorTool.HIGHLIGHTER -> {
                                val prev = points.last()
                                if (hypot((cur.x - prev.x).toDouble(), (cur.y - prev.y).toDouble()) > 0.0025) {
                                    points.add(cur)
                                    draftStroke = AnnotatorStroke(tool, color, widthFrac, points.toList())
                                }
                            }
                            AnnotatorTool.ARROW, AnnotatorTool.RECT -> {
                                val nextPts = listOf(startPt, cur)
                                draftStroke = AnnotatorStroke(tool, color, widthFrac, nextPts)
                            }
                            AnnotatorTool.TEXT -> Unit
                        }
                    }

                    val finished = draftStroke
                    draftStroke = null
                    if (finished != null && shouldKeepStroke(finished)) {
                        latestCommit(finished)
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Image(
            bitmap = imageBitmap,
            contentDescription = sujiString(R.string.tr_annotator_title),
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize()
        )
        Canvas(modifier = Modifier.fillMaxSize()) {
            if (fitRect.width <= 1f || fitRect.height <= 1f) return@Canvas
            clipRect(fitRect.left, fitRect.top, fitRect.right, fitRect.bottom) {
                for (s in strokes) {
                    drawComposeStroke(s, fitRect, textOutlinePaint, textFillPaint)
                }
                draftStroke?.let { drawComposeStroke(it, fitRect, textOutlinePaint, textFillPaint) }
            }
        }
    }
}

private fun shouldKeepStroke(stroke: AnnotatorStroke): Boolean = when (stroke.tool) {
    AnnotatorTool.BRUSH, AnnotatorTool.HIGHLIGHTER -> stroke.points.isNotEmpty()
    AnnotatorTool.ARROW, AnnotatorTool.RECT -> {
        if (stroke.points.size < 2) false
        else {
            val a = stroke.points.first()
            val b = stroke.points.last()
            hypot((b.x - a.x).toDouble(), (b.y - a.y).toDouble()) > 0.012
        }
    }
    AnnotatorTool.TEXT -> stroke.text.isNotBlank()
}

private fun DrawScope.drawComposeStroke(
    stroke: AnnotatorStroke,
    rect: FitImageRect,
    outlinePaint: Paint,
    fillPaint: Paint
) {
    if (stroke.points.isEmpty()) return
    val minSide = min(rect.width, rect.height).coerceAtLeast(1f)
    val baseWidth = (stroke.widthFraction * minSide).coerceAtLeast(2f)
    val color = Color(stroke.colorArgb)
    when (stroke.tool) {
        AnnotatorTool.BRUSH, AnnotatorTool.HIGHLIGHTER -> {
            val isHi = stroke.tool == AnnotatorTool.HIGHLIGHTER
            val w = if (isHi) baseWidth * 3.1f else baseWidth
            val c = if (isHi) color.copy(alpha = 0.38f) else color
            val pts = stroke.points
            if (pts.size == 1) {
                drawCircle(c, radius = w / 2f, center = Offset(rect.toCanvasX(pts[0].x), rect.toCanvasY(pts[0].y)))
            } else {
                val path = Path().apply { moveTo(rect.toCanvasX(pts[0].x), rect.toCanvasY(pts[0].y)) }
                for (i in 1 until pts.size) {
                    val px = rect.toCanvasX(pts[i - 1].x)
                    val py = rect.toCanvasY(pts[i - 1].y)
                    val cx = rect.toCanvasX(pts[i].x)
                    val cy = rect.toCanvasY(pts[i].y)
                    path.quadraticTo(px, py, (px + cx) / 2f, (py + cy) / 2f)
                }
                path.lineTo(rect.toCanvasX(pts.last().x), rect.toCanvasY(pts.last().y))
                drawPath(path, color = c, style = Stroke(width = w, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
        AnnotatorTool.ARROW -> {
            if (stroke.points.size < 2) return
            val sx = rect.toCanvasX(stroke.points.first().x)
            val sy = rect.toCanvasY(stroke.points.first().y)
            val ex = rect.toCanvasX(stroke.points.last().x)
            val ey = rect.toCanvasY(stroke.points.last().y)
            val sw = baseWidth * 1.1f
            drawLine(color, Offset(sx, sy), Offset(ex, ey), strokeWidth = sw, cap = StrokeCap.Round)
            val headLen = max(baseWidth * 4.2f, minSide * 0.036f)
            val (left, right) = AnnotatorSpec.computeArrowWings(sx, sy, ex, ey, headLen)
            drawLine(color, Offset(ex, ey), Offset(left.first, left.second), strokeWidth = sw, cap = StrokeCap.Round)
            drawLine(color, Offset(ex, ey), Offset(right.first, right.second), strokeWidth = sw, cap = StrokeCap.Round)
        }
        AnnotatorTool.RECT -> {
            if (stroke.points.size < 2) return
            val x0 = rect.toCanvasX(stroke.points.first().x)
            val y0 = rect.toCanvasY(stroke.points.first().y)
            val x1 = rect.toCanvasX(stroke.points.last().x)
            val y1 = rect.toCanvasY(stroke.points.last().y)
            val r = baseWidth * 1.2f
            drawRoundRect(
                color = color,
                topLeft = Offset(min(x0, x1), min(y0, y1)),
                size = Size(max(1f, kotlin.math.abs(x1 - x0)), max(1f, kotlin.math.abs(y1 - y0))),
                cornerRadius = CornerRadius(r, r),
                style = Stroke(width = baseWidth * 1.05f, join = StrokeJoin.Round)
            )
        }
        AnnotatorTool.TEXT -> {
            val label = stroke.text.trim()
            if (label.isEmpty()) return
            val tx = rect.toCanvasX(stroke.points.first().x)
            val ty = rect.toCanvasY(stroke.points.first().y)
            val textSize = (baseWidth * 3.8f).coerceIn(minSide * 0.032f, minSide * 0.09f)
            val isLight = AnnotatorSpec.isLightColor(stroke.colorArgb)
            outlinePaint.textSize = textSize
            outlinePaint.strokeWidth = textSize * 0.16f
            outlinePaint.color = if (isLight) 0xCC161614.toInt() else 0xE6FFFFFF.toInt()
            fillPaint.textSize = textSize
            fillPaint.color = stroke.colorArgb
            val fm = fillPaint.fontMetrics
            val baseline = ty - (fm.ascent + fm.descent) / 2f
            drawContext.canvas.nativeCanvas.drawText(label, tx, baseline, outlinePaint)
            drawContext.canvas.nativeCanvas.drawText(label, tx, baseline, fillPaint)
        }
    }
}

@Composable
internal fun AnnotatorTextLabelDialog(
    visible: Boolean,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    if (!visible) return
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    var draft by remember { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(colors.paper)
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = sujiString(R.string.tr_annotator_text_dialog_title),
                style = sujiTightTextStyle(fontFamily, 15.sp, 20.sp, colors.ink, FontWeight.SemiBold)
            )
            SujiSingleLineInput(
                value = draft,
                onValueChange = { draft = it.take(40) },
                placeholder = sujiString(R.string.tr_annotator_text_dialog_hint),
                modifier = Modifier.fillMaxWidth()
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .height(34.dp)
                        .clip(RoundedCornerShape(50))
                        .clickable(onClick = onDismiss)
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = sujiString(R.string.tr_annotator_cancel),
                        style = sujiTightTextStyle(fontFamily, 13.sp, 16.sp, colors.inkFaint, FontWeight.Medium)
                    )
                }
                Box(
                    modifier = Modifier
                        .height(34.dp)
                        .clip(RoundedCornerShape(50))
                        .background(colors.accent)
                        .clickable {
                            val clean = draft.trim()
                            if (clean.isNotEmpty()) onConfirm(clean) else onDismiss()
                        }
                        .padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = sujiString(R.string.tr_annotator_text_dialog_confirm),
                        style = sujiTightTextStyle(fontFamily, 13.sp, 16.sp, colors.onAccent, FontWeight.SemiBold)
                    )
                }
            }
        }
    }
}

@Composable
internal fun AnnotatorDiscardDialog(onCancel: () -> Unit, onConfirmDiscard: () -> Unit) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    Dialog(onDismissRequest = onCancel) {
        Column(
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.paper).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(sujiString(R.string.tr_annotator_discard_title), style = sujiTightTextStyle(fontFamily, 15.5.sp, 20.sp, colors.ink, FontWeight.SemiBold))
            Text(sujiString(R.string.tr_annotator_discard_message), style = sujiTightTextStyle(fontFamily, 13.sp, 19.sp, colors.inkSoft))
            Row(modifier = Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.End) {
                Box(Modifier.height(34.dp).clip(RoundedCornerShape(50)).clickable(onClick = onCancel).padding(horizontal = 14.dp), Alignment.Center) {
                    Text(sujiString(R.string.tr_annotator_cancel), style = sujiTightTextStyle(fontFamily, 13.sp, 16.sp, colors.inkFaint, FontWeight.Medium))
                }
                Box(Modifier.height(34.dp).clip(RoundedCornerShape(50)).background(colors.danger).clickable(onClick = onConfirmDiscard).padding(horizontal = 16.dp), Alignment.Center) {
                    Text(sujiString(R.string.tr_annotator_discard_confirm), style = sujiTightTextStyle(fontFamily, 13.sp, 16.sp, Color.White, FontWeight.SemiBold))
                }
            }
        }
    }
}
