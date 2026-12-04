package com.suji.notes.ui.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.media.ExifInterface
import androidx.compose.runtime.Immutable
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.editor.EditorImageAspectCache
import com.suji.notes.ui.editor.EditorMediaIo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

enum class AnnotatorTool {
    BRUSH,
    HIGHLIGHTER,
    ARROW,
    RECT,
    TEXT
}

@Immutable
data class NormalizedPoint(val x: Float, val y: Float)

@Immutable
data class AnnotatorStroke(
    val tool: AnnotatorTool,
    val colorArgb: Int,
    /** 相对 `min(imageWidth, imageHeight)` 的归一化线宽比例，确保预览与 2048px 导出视觉一致。 */
    val widthFraction: Float,
    val points: List<NormalizedPoint>,
    val text: String = ""
)

@Immutable
data class FitImageRect(
    val left: Float,
    val top: Float,
    val width: Float,
    val height: Float
) {
    val right: Float get() = left + width
    val bottom: Float get() = top + height

    fun contains(px: Float, py: Float): Boolean =
        width > 0f && height > 0f && px in left..right && py in top..bottom

    fun toNormalized(px: Float, py: Float): NormalizedPoint {
        if (width <= 0f || height <= 0f) return NormalizedPoint(0.5f, 0.5f)
        return NormalizedPoint(
            x = ((px - left) / width).coerceIn(0f, 1f),
            y = ((py - top) / height).coerceIn(0f, 1f)
        )
    }

    fun toCanvasX(nx: Float): Float = left + nx.coerceIn(0f, 1f) * width
    fun toCanvasY(ny: Float): Float = top + ny.coerceIn(0f, 1f) * height
}

/**
 * 纯 Kotlin 涂鸦撤销/重做栈（100% JVM 单测覆盖）。
 */
@Immutable
data class AnnotatorHistory(
    val strokes: List<AnnotatorStroke> = emptyList(),
    val redoStack: List<AnnotatorStroke> = emptyList()
) {
    val canUndo: Boolean get() = strokes.isNotEmpty()
    val canRedo: Boolean get() = redoStack.isNotEmpty()
    val hasChanges: Boolean get() = strokes.isNotEmpty()

    fun push(stroke: AnnotatorStroke): AnnotatorHistory =
        copy(strokes = strokes + stroke, redoStack = emptyList())

    fun undo(): AnnotatorHistory {
        if (strokes.isEmpty()) return this
        val last = strokes.last()
        return copy(strokes = strokes.dropLast(1), redoStack = redoStack + last)
    }

    fun redo(): AnnotatorHistory {
        if (redoStack.isEmpty()) return this
        val restored = redoStack.last()
        return copy(strokes = strokes + restored, redoStack = redoStack.dropLast(1))
    }

    fun clear(): AnnotatorHistory = AnnotatorHistory()
}

object AnnotatorSpec {
    /** 东方与标注高辨识度 6 色珠：朱砂红、竹青、藤黄、黛蓝、墨黑、素白。 */
    val PALETTE_ARGB: List<Int> = listOf(
        0xFFD9382E.toInt(),
        0xFF2D5A3D.toInt(),
        0xFFE5A124.toInt(),
        0xFF2B6CB0.toInt(),
        0xFF1A1A18.toInt(),
        0xFFFFFFFF.toInt()
    )

    /** 细 / 中 / 粗 归一化线宽比例（相对图片短边）。 */
    val WIDTH_PRESETS: List<Float> = listOf(0.0055f, 0.0105f, 0.0185f)

    fun isRemoteImageRef(src: String): Boolean {
        val s = src.trim()
        return s.startsWith("http://", true) || s.startsWith("https://", true) || s.startsWith("data:", true)
    }

    /** 扁平化原图备份键（避免 Rust `sanitize_file_name` 截取 basename 导致跨笔记同名冲突）。 */
    fun backupKeyForImageRef(imageRef: String): String {
        val cleaned = imageRef.trim().trimStart('/', '\\')
            .replace('/', '_')
            .replace('\\', '_')
            .replace(Regex("""[^a-zA-Z0-9._-]"""), "_")
        return cleaned.ifBlank { "unnamed.png" }
    }

    /** 兼容 Windows 桌面端仅按 basename 落盘的 `attachments/originals/<basename>`。 */
    fun basenameForImageRef(imageRef: String): String {
        val base = imageRef.trim().substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("""[^a-zA-Z0-9._-]"""), "_")
        return base.ifBlank { "unnamed.png" }
    }

    fun computeFitImageRect(
        canvasW: Float,
        canvasH: Float,
        imageW: Float,
        imageH: Float
    ): FitImageRect {
        if (canvasW <= 0f || canvasH <= 0f || imageW <= 0f || imageH <= 0f) {
            return FitImageRect(0f, 0f, 0f, 0f)
        }
        val scale = min(canvasW / imageW, canvasH / imageH)
        val drawW = imageW * scale
        val drawH = imageH * scale
        return FitImageRect(
            left = (canvasW - drawW) / 2f,
            top = (canvasH - drawH) / 2f,
            width = drawW,
            height = drawH
        )
    }

    /** Rec.709 相对亮度判定（零 API 等级限制，可用于 JVM 单测）。 */
    fun isLightColor(argb: Int): Boolean {
        val r = (argb ushr 16) and 0xFF
        val g = (argb ushr 8) and 0xFF
        val b = argb and 0xFF
        return (0.2126f * r + 0.7152f * g + 0.0722f * b) / 255f > 0.65f
    }

    /** 计算矢量箭头两翼端点（`angleDeg = 28°`，复用在 Canvas 预览与 Bitmap 导出）。 */
    fun computeArrowWings(
        startX: Float,
        startY: Float,
        endX: Float,
        endY: Float,
        headLen: Float
    ): Pair<Pair<Float, Float>, Pair<Float, Float>> {
        val angle = atan2((endY - startY).toDouble(), (endX - startX).toDouble())
        val spread = Math.toRadians(28.0)
        val lx = (endX - headLen * cos(angle - spread)).toFloat()
        val ly = (endY - headLen * sin(angle - spread)).toFloat()
        val rx = (endX - headLen * cos(angle + spread)).toFloat()
        val ry = (endY - headLen * sin(angle + spread)).toFloat()
        return (lx to ly) to (rx to ry)
    }
}

/**
 * 标注位图解码、合成与原图备份/恢复 IO 封装。
 */
object AnnotatorBitmapIo {

    suspend fun decodeBitmapWithExif(file: File, maxEdge: Int = 2048): Bitmap? = withContext(Dispatchers.IO) {
        if (!file.isFile) return@withContext null
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            val rawW = bounds.outWidth
            val rawH = bounds.outHeight
            if (rawW <= 0 || rawH <= 0) return@runCatching null

            var sample = 1
            while (max(rawW / sample, rawH / sample) > maxEdge * 2) sample *= 2
            val opts = BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val decoded = BitmapFactory.decodeFile(file.absolutePath, opts) ?: return@runCatching null
            val oriented = applyExifOrientation(decoded, file)
            if (max(oriented.width, oriented.height) > maxEdge) {
                val ratio = maxEdge.toFloat() / max(oriented.width, oriented.height).toFloat()
                val scaled = Bitmap.createScaledBitmap(
                    oriented,
                    max(1, (oriented.width * ratio).toInt()),
                    max(1, (oriented.height * ratio).toInt()),
                    true
                )
                if (scaled !== oriented) oriented.recycle()
                scaled
            } else {
                oriented
            }
        }.getOrNull()
    }

    private fun applyExifOrientation(src: Bitmap, file: File): Bitmap {
        val ext = file.extension.lowercase()
        if (ext != "jpg" && ext != "jpeg" && ext != "webp" && ext != "heic" && ext != "heif") return src
        val orient = runCatching {
            ExifInterface(file.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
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

    suspend fun renderAnnotationsToPng(base: Bitmap, strokes: List<AnnotatorStroke>): ByteArray =
        withContext(Dispatchers.Default) {
            val out = base.copy(Bitmap.Config.ARGB_8888, true)
            val canvas = Canvas(out)
            val w = out.width.toFloat()
            val h = out.height.toFloat()
            val minSide = min(w, h).coerceAtLeast(1f)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
            }
            for (s in strokes) {
                drawStrokeOnAndroidCanvas(canvas, paint, s, w, h, minSide)
            }
            val bos = ByteArrayOutputStream()
            out.compress(Bitmap.CompressFormat.PNG, 100, bos)
            out.recycle()
            bos.toByteArray()
        }

    private fun drawStrokeOnAndroidCanvas(
        canvas: Canvas,
        paint: Paint,
        stroke: AnnotatorStroke,
        w: Float,
        h: Float,
        minSide: Float
    ) {
        if (stroke.points.isEmpty()) return
        val baseWidth = (stroke.widthFraction * minSide).coerceAtLeast(2f)
        when (stroke.tool) {
            AnnotatorTool.BRUSH, AnnotatorTool.HIGHLIGHTER -> {
                paint.style = Paint.Style.STROKE
                paint.color = stroke.colorArgb
                paint.alpha = if (stroke.tool == AnnotatorTool.HIGHLIGHTER) 96 else 255
                paint.strokeWidth = if (stroke.tool == AnnotatorTool.HIGHLIGHTER) baseWidth * 3.1f else baseWidth
                val pts = stroke.points
                if (pts.size == 1) {
                    canvas.drawPoint(pts[0].x * w, pts[0].y * h, paint)
                } else {
                    val path = Path().apply { moveTo(pts[0].x * w, pts[0].y * h) }
                    for (i in 1 until pts.size) {
                        val px = pts[i - 1].x * w
                        val py = pts[i - 1].y * h
                        val cx = pts[i].x * w
                        val cy = pts[i].y * h
                        path.quadTo(px, py, (px + cx) / 2f, (py + cy) / 2f)
                    }
                    path.lineTo(pts.last().x * w, pts.last().y * h)
                    canvas.drawPath(path, paint)
                }
            }
            AnnotatorTool.ARROW -> {
                if (stroke.points.size < 2) return
                val p0 = stroke.points.first()
                val p1 = stroke.points.last()
                val sx = p0.x * w; val sy = p0.y * h
                val ex = p1.x * w; val ey = p1.y * h
                paint.style = Paint.Style.STROKE
                paint.color = stroke.colorArgb
                paint.alpha = 255
                paint.strokeWidth = baseWidth * 1.1f
                canvas.drawLine(sx, sy, ex, ey, paint)
                val headLen = max(baseWidth * 4.2f, minSide * 0.036f)
                val (left, right) = AnnotatorSpec.computeArrowWings(sx, sy, ex, ey, headLen)
                canvas.drawLine(ex, ey, left.first, left.second, paint)
                canvas.drawLine(ex, ey, right.first, right.second, paint)
            }
            AnnotatorTool.RECT -> {
                if (stroke.points.size < 2) return
                val p0 = stroke.points.first()
                val p1 = stroke.points.last()
                val rect = RectF(
                    min(p0.x, p1.x) * w, min(p0.y, p1.y) * h,
                    max(p0.x, p1.x) * w, max(p0.y, p1.y) * h
                )
                paint.style = Paint.Style.STROKE
                paint.color = stroke.colorArgb
                paint.alpha = 255
                paint.strokeWidth = baseWidth * 1.05f
                canvas.drawRoundRect(rect, baseWidth * 1.2f, baseWidth * 1.2f, paint)
            }
            AnnotatorTool.TEXT -> {
                val label = stroke.text.trim()
                if (label.isEmpty()) return
                val anchor = stroke.points.first()
                val tx = anchor.x * w
                val ty = anchor.y * h
                val textSize = (baseWidth * 3.8f).coerceIn(minSide * 0.032f, minSide * 0.09f)
                paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                paint.textSize = textSize
                paint.textAlign = Paint.Align.CENTER
                val fm = paint.fontMetrics
                val baseline = ty - (fm.ascent + fm.descent) / 2f
                val isLightInk = AnnotatorSpec.isLightColor(stroke.colorArgb)
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = textSize * 0.16f
                paint.color = if (isLightInk) 0xCC161614.toInt() else 0xE6FFFFFF.toInt()
                canvas.drawText(label, tx, baseline, paint)
                paint.style = Paint.Style.FILL
                paint.color = stroke.colorArgb
                paint.alpha = 255
                canvas.drawText(label, tx, baseline, paint)
            }
        }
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
        annotatedPngBytes: ByteArray
    ): Result<String> = withContext(Dispatchers.IO) {
        val trueOriginal = restoreOriginalBytes(repo, oldRef)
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

    suspend fun restoreOriginalAndSave(
        repo: SujiRepository,
        noteId: String,
        currentRef: String
    ): Result<String> = withContext(Dispatchers.IO) {
        val original = restoreOriginalBytes(repo, currentRef)
            ?: return@withContext Result.failure(IllegalStateException("original_not_found"))
        val ext = EditorMediaIo.sniffImageExtension(original) ?: "png"
        val saved = repo.saveImageBytes(noteId, ext, original)
        saved.onSuccess { newRef ->
            EditorImageAspectCache.warmFile(repo.resolveMediaFile(newRef))
        }
        saved
    }
}
