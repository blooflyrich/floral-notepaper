package com.suji.notes.ui.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.media.ExifInterface
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.editor.EditorImageAspectCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 图片标注共享渲染与 IO 引擎（预览 Canvas 与全分辨率 PNG 导出共用同一套绘制实现，保证 100% 像素级一致）：
 * - 支持真实像素块马赛克、高对比度文字「底色卡片」、自动递增序号标 ①②③、实心三角箭头、椭圆/矩形、90° 旋转、裁剪；
 * - 原图恢复直接解码备份字节原地替换画布，不退出标注工作台。
 */
object AnnotatorBitmapIo {

    suspend fun decodeBitmapWithExif(file: File, maxEdge: Int = 2048): Bitmap? = withContext(Dispatchers.IO) {
        if (!file.isFile) return@withContext null
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            val rawW = bounds.outWidth; val rawH = bounds.outHeight
            if (rawW <= 0 || rawH <= 0) return@runCatching null
            var sample = 1
            while (max(rawW / sample, rawH / sample) > maxEdge * 2) sample *= 2
            val decoded = BitmapFactory.decodeFile(
                file.absolutePath,
                BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
            ) ?: return@runCatching null
            val oriented = applyExifOrientation(decoded, file)
            scaleDownIfNeeded(oriented, maxEdge)
        }.getOrNull()
    }

    suspend fun decodeBytesWithLimit(bytes: ByteArray, maxEdge: Int = 2048): Bitmap? = withContext(Dispatchers.IO) {
        if (bytes.isEmpty()) return@withContext null
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val rawW = bounds.outWidth; val rawH = bounds.outHeight
            if (rawW <= 0 || rawH <= 0) return@runCatching null
            var sample = 1
            while (max(rawW / sample, rawH / sample) > maxEdge * 2) sample *= 2
            val decoded = BitmapFactory.decodeByteArray(
                bytes, 0, bytes.size,
                BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
            ) ?: return@runCatching null
            scaleDownIfNeeded(decoded, maxEdge)
        }.getOrNull()
    }

    suspend fun rotateBitmap90Cw(src: Bitmap): Bitmap = withContext(Dispatchers.Default) {
        val m = Matrix().apply { postRotate(90f) }
        Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, true)
    }

    private fun scaleDownIfNeeded(src: Bitmap, maxEdge: Int): Bitmap {
        if (max(src.width, src.height) <= maxEdge) return src
        val ratio = maxEdge.toFloat() / max(src.width, src.height).toFloat()
        val scaled = Bitmap.createScaledBitmap(
            src,
            max(1, (src.width * ratio).roundToInt()),
            max(1, (src.height * ratio).roundToInt()),
            true
        )
        if (scaled !== src) src.recycle()
        return scaled
    }

    private fun applyExifOrientation(src: Bitmap, file: File): Bitmap {
        val ext = file.extension.lowercase()
        if (ext != "jpg" && ext != "jpeg" && ext != "webp" && ext != "heic" && ext != "heif") return src
        val orient = runCatching {
            ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        val matrix = Matrix()
        when (orient) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return src
        }
        val transformed = Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, true)
        if (transformed !== src) src.recycle()
        return transformed
    }

    /** 实时预览与全分辨率 PNG 导出共用的单对象绘制函数。 */
    fun drawObjectOnCanvas(
        canvas: Canvas,
        baseBitmap: Bitmap?,
        obj: AnnotatorObject,
        left: Float,
        top: Float,
        w: Float,
        h: Float
    ) {
        if (obj.points.isEmpty() || w <= 0f || h <= 0f) return
        val minSide = min(w, h).coerceAtLeast(1f)
        val baseWidth = (obj.widthFraction * minSide).coerceAtLeast(2f)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        fun cx(nx: Float) = left + nx * w
        fun cy(ny: Float) = top + ny * h

        when (obj.tool) {
            AnnotatorTool.BRUSH, AnnotatorTool.HIGHLIGHTER -> {
                val isHi = obj.tool == AnnotatorTool.HIGHLIGHTER
                paint.style = Paint.Style.STROKE
                paint.color = obj.colorArgb
                paint.alpha = if (isHi) 96 else 255
                paint.strokeWidth = if (isHi) baseWidth * 3.4f else baseWidth
                val pts = obj.points
                if (pts.size == 1) {
                    paint.style = Paint.Style.FILL
                    canvas.drawCircle(cx(pts[0].x), cy(pts[0].y), paint.strokeWidth * 0.5f, paint)
                } else {
                    val path = Path().apply { moveTo(cx(pts[0].x), cy(pts[0].y)) }
                    for (i in 1 until pts.size) {
                        val px = cx(pts[i - 1].x); val py = cy(pts[i - 1].y)
                        val x = cx(pts[i].x); val y = cy(pts[i].y)
                        path.quadTo(px, py, (px + x) * 0.5f, (py + y) * 0.5f)
                    }
                    path.lineTo(cx(pts.last().x), cy(pts.last().y))
                    canvas.drawPath(path, paint)
                }
            }
            AnnotatorTool.ARROW -> {
                if (obj.points.size < 2) return
                val sx = cx(obj.points.first().x); val sy = cy(obj.points.first().y)
                val ex = cx(obj.points.last().x); val ey = cy(obj.points.last().y)
                val sw = baseWidth * 1.05f
                val headLen = max(sw * 3.8f, minSide * 0.032f)
                val (l, r) = AnnotatorSpec.computeArrowWings(sx, sy, ex, ey, headLen)
                // 箭杆止于实心三角底部中点，避免圆帽超出尖端
                val midX = (l.first + r.first) * 0.5f
                val midY = (l.second + r.second) * 0.5f
                paint.style = Paint.Style.STROKE; paint.color = obj.colorArgb; paint.strokeWidth = sw
                canvas.drawLine(sx, sy, midX, midY, paint)
                val tri = Path().apply {
                    moveTo(ex, ey); lineTo(l.first, l.second); lineTo(r.first, r.second); close()
                }
                paint.style = Paint.Style.FILL
                canvas.drawPath(tri, paint)
            }
            AnnotatorTool.RECT -> {
                if (obj.points.size < 2) return
                val rect = boxRectF(obj.points.first(), obj.points.last(), left, top, w, h)
                paint.style = Paint.Style.STROKE; paint.color = obj.colorArgb; paint.strokeWidth = baseWidth * 1.05f
                val r = baseWidth * 0.9f
                canvas.drawRoundRect(rect, r, r, paint)
            }
            AnnotatorTool.ELLIPSE -> {
                if (obj.points.size < 2) return
                val rect = boxRectF(obj.points.first(), obj.points.last(), left, top, w, h)
                paint.style = Paint.Style.STROKE; paint.color = obj.colorArgb; paint.strokeWidth = baseWidth * 1.05f
                canvas.drawOval(rect, paint)
            }
            AnnotatorTool.MOSAIC -> {
                if (obj.points.size < 2) return
                drawRealMosaic(canvas, baseBitmap, obj.points.first(), obj.points.last(), left, top, w, h)
            }
            AnnotatorTool.STEP -> {
                val c = obj.points.first()
                val px = cx(c.x); val py = cy(c.y)
                val radius = (minSide * 0.036f * obj.scale).coerceIn(minSide * 0.02f, minSide * 0.14f)
                paint.style = Paint.Style.FILL; paint.color = 0x45000000
                canvas.drawCircle(px, py + radius * 0.12f, radius * 1.04f, paint)
                paint.color = obj.colorArgb
                canvas.drawCircle(px, py, radius, paint)
                paint.style = Paint.Style.STROKE; paint.color = 0xFFFFFFFF.toInt(); paint.strokeWidth = max(2f, radius * 0.14f)
                canvas.drawCircle(px, py, radius, paint)
                paint.style = Paint.Style.FILL
                paint.color = if (AnnotatorSpec.isLightColor(obj.colorArgb)) 0xFF1F2421.toInt() else 0xFFFFFFFF.toInt()
                paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                paint.textAlign = Paint.Align.CENTER
                paint.textSize = radius * 1.08f
                val fm = paint.fontMetrics
                canvas.drawText(obj.stepNumber.toString(), px, py - (fm.ascent + fm.descent) * 0.5f, paint)
            }
            AnnotatorTool.TEXT -> drawTextObject(canvas, paint, obj, cx(obj.points.first().x), cy(obj.points.first().y), minSide, baseWidth)
            AnnotatorTool.SELECT -> Unit
        }
    }

    private fun drawTextObject(
        canvas: Canvas,
        paint: Paint,
        obj: AnnotatorObject,
        tx: Float,
        ty: Float,
        minSide: Float,
        baseWidth: Float
    ) {
        val lines = obj.text.trimEnd().split('\n').ifEmpty { return }
        if (lines.all { it.isBlank() }) return
        val textSize = (baseWidth * 3.8f * obj.scale).coerceIn(minSide * 0.028f, minSide * 0.18f)
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        paint.textSize = textSize
        paint.textAlign = Paint.Align.CENTER
        val lineH = textSize * 1.24f
        val maxLineW = lines.maxOf { paint.measureText(it) }.coerceAtLeast(textSize)
        val totalH = lines.size * lineH
        val isLightInk = AnnotatorSpec.isLightColor(obj.colorArgb)

        if (obj.textBg) {
            val padX = textSize * 0.56f
            val padY = textSize * 0.34f
            val rect = RectF(tx - maxLineW * 0.5f - padX, ty - totalH * 0.5f - padY, tx + maxLineW * 0.5f + padX, ty + totalH * 0.5f + padY)
            val corner = textSize * 0.34f
            paint.style = Paint.Style.FILL
            paint.color = 0x2E000000
            canvas.drawRoundRect(RectF(rect.left, rect.top + textSize * 0.08f, rect.right, rect.bottom + textSize * 0.12f), corner, corner, paint)
            // 1:1 v3.2.2：白字配深墨半透底卡，彩/墨字配暖宣纸半透底卡 + 同色细描边
            paint.color = if (isLightInk) 0xD21A1C1A.toInt() else 0xEBFFFDF8.toInt()
            canvas.drawRoundRect(rect, corner, corner, paint)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = max(1.2f, textSize * 0.07f)
            paint.color = obj.colorArgb
            canvas.drawRoundRect(rect, corner, corner, paint)
        }

        val fm = paint.fontMetrics
        val firstCenterY = ty - totalH * 0.5f + lineH * 0.5f
        lines.forEachIndexed { idx, line ->
            val baseY = firstCenterY + idx * lineH - (fm.ascent + fm.descent) * 0.5f
            if (!obj.textBg) {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = textSize * 0.16f
                paint.color = if (isLightInk) 0xCC161614.toInt() else 0xE6FFFFFF.toInt()
                canvas.drawText(line, tx, baseY, paint)
            }
            paint.style = Paint.Style.FILL
            paint.color = obj.colorArgb
            canvas.drawText(line, tx, baseY, paint)
        }
    }

    /** 真实底图采样像素块马赛克（最近邻放大，隐私遮挡锐利清晰）。 */
    private fun drawRealMosaic(
        canvas: Canvas,
        baseBitmap: Bitmap?,
        p0: NormalizedPoint,
        p1: NormalizedPoint,
        left: Float,
        top: Float,
        w: Float,
        h: Float
    ) {
        val dst = boxRectF(p0, p1, left, top, w, h)
        if (dst.width() < 2f || dst.height() < 2f) return
        val nx0 = min(p0.x, p1.x).coerceIn(0f, 1f)
        val ny0 = min(p0.y, p1.y).coerceIn(0f, 1f)
        val nx1 = max(p0.x, p1.x).coerceIn(0f, 1f)
        val ny1 = max(p0.y, p1.y).coerceIn(0f, 1f)
        if (baseBitmap != null && !baseBitmap.isRecycled && nx1 > nx0 && ny1 > ny0) {
            val sx0 = (nx0 * baseBitmap.width).roundToInt().coerceIn(0, baseBitmap.width - 1)
            val sy0 = (ny0 * baseBitmap.height).roundToInt().coerceIn(0, baseBitmap.height - 1)
            val sx1 = (nx1 * baseBitmap.width).roundToInt().coerceIn(sx0 + 1, baseBitmap.width)
            val sy1 = (ny1 * baseBitmap.height).roundToInt().coerceIn(sy0 + 1, baseBitmap.height)
            val sw = sx1 - sx0; val sh = sy1 - sy0
            val blockPx = (min(baseBitmap.width, baseBitmap.height) * 0.022f).roundToInt().coerceIn(8, 28)
            val tinyW = max(2, ceil(sw.toDouble() / blockPx).toInt()).coerceAtMost(80)
            val tinyH = max(2, ceil(sh.toDouble() / blockPx).toInt()).coerceAtMost(80)
            val ok = runCatching {
                val tiny = Bitmap.createBitmap(tinyW, tinyH, Bitmap.Config.ARGB_8888)
                Canvas(tiny).drawBitmap(baseBitmap, Rect(sx0, sy0, sx1, sy1), Rect(0, 0, tinyW, tinyH), Paint(Paint.FILTER_BITMAP_FLAG))
                val blockyPaint = Paint().apply { isFilterBitmap = false; isAntiAlias = false }
                canvas.drawBitmap(tiny, Rect(0, 0, tinyW, tinyH), dst, blockyPaint)
                tiny.recycle()
                true
            }.getOrDefault(false)
            if (ok) return
        }
        val paint = Paint().apply { style = Paint.Style.FILL; color = 0xD8CFCAC0.toInt() }
        canvas.drawRect(dst, paint)
    }

    /** 绘制选中对象的双层高对比虚线框与角点/箭头端点调节手柄。 */
    fun drawSelectionOverlay(
        canvas: Canvas,
        obj: AnnotatorObject,
        left: Float,
        top: Float,
        w: Float,
        h: Float,
        handleRadiusPx: Float
    ) {
        val shadow = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0xAA000000.toInt(); strokeWidth = handleRadiusPx * 0.34f }
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; color = 0xFFFFFFFF.toInt(); strokeWidth = handleRadiusPx * 0.18f
            pathEffect = DashPathEffect(floatArrayOf(handleRadiusPx * 0.9f, handleRadiusPx * 0.6f), 0f)
        }
        fun drawKnob(kx: Float, ky: Float) {
            val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFFFFFFFF.toInt() }
            val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0xFF2D5A3D.toInt(); strokeWidth = handleRadiusPx * 0.24f }
            canvas.drawCircle(kx, ky, handleRadiusPx * 0.72f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x55000000 })
            canvas.drawCircle(kx, ky, handleRadiusPx * 0.62f, fill)
            canvas.drawCircle(kx, ky, handleRadiusPx * 0.62f, ring)
        }
        if (obj.tool == AnnotatorTool.ARROW && obj.points.size >= 2) {
            val s = obj.points.first(); val e = obj.points.last()
            drawKnob(left + s.x * w, top + s.y * h)
            drawKnob(left + e.x * w, top + e.y * h)
            return
        }
        val b = AnnotatorSpec.computeObjectBounds(obj, w, h)
        val pad = handleRadiusPx * 0.45f
        val r = RectF(left + b.left * w - pad, top + b.top * h - pad, left + b.right * w + pad, top + b.bottom * h + pad)
        canvas.drawRoundRect(r, 4f, 4f, shadow)
        canvas.drawRoundRect(r, 4f, 4f, stroke)
        if (obj.tool != AnnotatorTool.BRUSH && obj.tool != AnnotatorTool.HIGHLIGHTER) {
            drawKnob(r.left, r.top); drawKnob(r.right, r.top)
            drawKnob(r.left, r.bottom); drawKnob(r.right, r.bottom)
        }
    }

    suspend fun renderFinalPng(
        base: Bitmap,
        objects: List<AnnotatorObject>,
        cropRect: NormalizedRect?
    ): ByteArray = withContext(Dispatchers.Default) {
        val full = base.copy(Bitmap.Config.ARGB_8888, true)
        val canvas = Canvas(full)
        val w = full.width.toFloat(); val h = full.height.toFloat()
        for (o in objects) drawObjectOnCanvas(canvas, base, o, 0f, 0f, w, h)
        val output = if (cropRect != null && cropRect.width > 0.04f && cropRect.height > 0.04f) {
            val x = (cropRect.left.coerceIn(0f, 0.96f) * full.width).roundToInt()
            val y = (cropRect.top.coerceIn(0f, 0.96f) * full.height).roundToInt()
            val cw = (cropRect.width * full.width).roundToInt().coerceIn(1, full.width - x)
            val ch = (cropRect.height * full.height).roundToInt().coerceIn(1, full.height - y)
            val cropped = Bitmap.createBitmap(full, x, y, cw, ch)
            if (cropped !== full) full.recycle()
            cropped
        } else full
        val bos = ByteArrayOutputStream()
        output.compress(Bitmap.CompressFormat.PNG, 100, bos)
        output.recycle()
        bos.toByteArray()
    }

    suspend fun restoreOriginalBytes(repo: SujiRepository, imageRef: String): ByteArray? {
        val primary = AnnotatorSpec.backupKeyForImageRef(imageRef)
        repo.restoreOriginalImage(primary)?.takeIf { it.isNotEmpty() }?.let { return it }
        val fallback = AnnotatorSpec.basenameForImageRef(imageRef)
        if (fallback != primary) {
            repo.restoreOriginalImage(fallback)?.takeIf { it.isNotEmpty() }?.let { return it }
        }
        return null
    }

    suspend fun saveAnnotatedAndBackupOriginal(
        repo: SujiRepository,
        noteId: String,
        oldRef: String,
        sourceFile: File,
        cachedOriginalBytes: ByteArray?,
        annotatedPngBytes: ByteArray
    ): Result<String> = withContext(Dispatchers.IO) {
        val trueOriginal = cachedOriginalBytes?.takeIf { it.isNotEmpty() }
            ?: restoreOriginalBytes(repo, oldRef)
            ?: runCatching { sourceFile.readBytes() }.getOrNull()
        val saved = repo.saveImageBytes(noteId, "png", annotatedPngBytes)
        saved.onSuccess { newRef ->
            if (trueOriginal != null && trueOriginal.isNotEmpty()) {
                runCatching { repo.saveOriginalImage(AnnotatorSpec.backupKeyForImageRef(newRef), trueOriginal) }
            }
            EditorImageAspectCache.warmFile(repo.resolveMediaFile(newRef))
        }
        saved
    }

    private fun boxRectF(a: NormalizedPoint, b: NormalizedPoint, left: Float, top: Float, w: Float, h: Float) =
        RectF(left + min(a.x, b.x) * w, top + min(a.y, b.y) * h, left + max(a.x, b.x) * w, top + max(a.y, b.y) * h)
}
