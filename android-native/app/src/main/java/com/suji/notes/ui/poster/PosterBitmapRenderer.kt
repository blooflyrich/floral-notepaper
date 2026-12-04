package com.suji.notes.ui.poster

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.ui.graphics.toArgb
import com.suji.notes.ui.editor.LatexBitmapCache
import com.suji.notes.ui.media.AnnotatorBitmapIo
import com.suji.notes.ui.media.AnnotatorSpec
import com.suji.notes.ui.poster.PosterCanvasDecorations.CONTENT_W
import com.suji.notes.ui.poster.PosterCanvasDecorations.INNER_PAD_X
import com.suji.notes.ui.poster.PosterCanvasDecorations.LOGICAL_WIDTH
import com.suji.notes.ui.poster.PosterCanvasDecorations.withAlpha
import com.suji.notes.ui.state.PosterNoteData
import com.suji.notes.ui.theme.SujiFontManager
import com.suji.notes.ui.theme.TagPigments
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 1:1 复刻 v3.2.2 通栏宣纸长图核心排版与渲染器（1500px Retina 清晰度，超长笔记自动降倍率防 OOM）。
 */
object PosterBitmapRenderer {
    private const val MAX_LOGICAL_HEIGHT = 11_500f
    private const val MIN_LOGICAL_HEIGHT = 480f
    private const val MAX_PIXEL_AREA = 24_000_000L

    private sealed interface LaidItem {
        val y: Float
        data class Heading(val lines: List<String>, val fontSize: Float, val lineHeight: Float, override val y: Float) : LaidItem
        data class Paragraph(val lines: List<String>, override val y: Float) : LaidItem
        data class Quote(val lines: List<String>, override val y: Float, val h: Float) : LaidItem
        data class ListRow(val prefix: String, val lines: List<String>, val checked: Boolean?, override val y: Float) : LaidItem
        data class Code(val lines: List<String>, override val y: Float, val h: Float) : LaidItem
        data class Math(val bmp: Bitmap, val drawW: Float, val drawH: Float, override val y: Float) : LaidItem
        data class Divider(override val y: Float) : LaidItem
        data class Audio(override val y: Float, val h: Float) : LaidItem
        data class Image(val bmp: Bitmap, val drawW: Float, val drawH: Float, override val y: Float) : LaidItem
    }

    suspend fun render(
        context: Context,
        note: PosterNoteData,
        palette: PosterPalette,
        rawOptions: PosterOptions,
        labels: PosterLabels,
        resolveMediaFile: (String) -> File
    ): Bitmap = withContext(Dispatchers.Default) {
        val opts = rawOptions.normalized()
        val bodyTf = runCatching { SujiFontManager.getOrLoadHarmonyTypeface(context) }.getOrElse { Typeface.SANS_SERIF }
        val serifBold = Typeface.create(Typeface.SERIF, Typeface.BOLD)
        val bodyMed = Typeface.create(bodyTf, Typeface.BOLD)
        val monoTf = Typeface.MONOSPACE

        val blocks = PosterContentParser.parse(note.content, note.isPlain)
        val decodedImages = mutableMapOf<String, Bitmap>()
        for (src in blocks.filterIsInstance<PosterBlock.Image>().map { it.src }.distinct()) {
            if (AnnotatorSpec.isRemoteImageRef(src)) continue
            AnnotatorBitmapIo.decodeBitmapWithExif(resolveMediaFile(src), maxEdge = 1500)?.let { decodedImages[src] = it }
        }

        try {
            val mp = Paint(Paint.ANTI_ALIAS_FLAG)
            val displayTitle = note.title.trim().ifEmpty { labels.untitled }
            mp.typeface = serifBold; mp.textSize = 31f
            val titleLines = wrapText(mp, displayTitle, CONTENT_W)

            val metaParts = buildList {
                if (opts.showDate) PosterContentParser.formatPosterDate(note.updatedAt).takeIf { it.isNotEmpty() }?.let(::add)
                if (note.category.isNotBlank()) add(note.category.trim())
                if (opts.showWordCount) add("${note.wordCount} ${labels.wordCountSuffix}")
            }

            val headerTop = 64f
            val metaY = headerTop + 20f + titleLines.size * 46f + 8f
            val tagLayouts = layoutTags(mp, bodyMed, note.tags, opts.showTags, palette.isDark, metaY, metaParts.isNotEmpty())
            val dividerY = tagLayouts.lastOrNull()?.let { it.y + it.h + 20f } ?: (metaY + if (metaParts.isNotEmpty()) 32f else 12f)

            val (items, bodyEndY) = measureBodyBlocks(mp, blocks, decodedImages, palette.inkArgb, serifBold, bodyTf, monoTf, dividerY + 28f, labels.emptyBody)

            val trimmedFooter = opts.footerText.trim()
            val trimmedSeal = opts.sealText.trim().take(4)
            val hasFooter = trimmedFooter.isNotEmpty() || trimmedSeal.isNotEmpty()
            val footerTop = bodyEndY + if (hasFooter) 28f else 16f
            val totalH = (footerTop + if (hasFooter) 96f else 44f).coerceIn(MIN_LOGICAL_HEIGHT, MAX_LOGICAL_HEIGHT)

            var scale = 2f
            while ((LOGICAL_WIDTH * scale).toLong() * (totalH * scale).toLong() > MAX_PIXEL_AREA && scale > 1f) {
                scale -= 0.25f
            }
            val outBmp = Bitmap.createBitmap(
                (LOGICAL_WIDTH * scale).roundToInt().coerceAtLeast(1),
                (totalH * scale).roundToInt().coerceAtLeast(1),
                Bitmap.Config.ARGB_8888
            )
            val canvas = Canvas(outBmp)
            canvas.scale(scale, scale)

            PosterCanvasDecorations.drawPaperBaseAndFrame(canvas, totalH, palette, opts.showPaperTexture)
            PosterCanvasDecorations.drawHeader(canvas, headerTop, titleLines, metaY, metaParts, tagLayouts, dividerY, palette, serifBold, bodyMed, monoTf)
            drawBodyItems(canvas, items, palette, serifBold, bodyTf, monoTf, labels.voiceBadge)
            if (hasFooter) {
                PosterCanvasDecorations.drawFooter(canvas, footerTop, trimmedFooter, trimmedSeal, opts.sealStyle, palette, serifBold, bodyTf)
            }
            if (opts.watermarkEnabled && opts.watermarkText.isNotBlank()) {
                PosterCanvasDecorations.drawDiagonalWatermark(canvas, totalH, opts.watermarkText, opts.watermarkDensity, palette.isDark, bodyTf)
            }
            outBmp
        } finally {
            decodedImages.values.forEach { if (!it.isRecycled) it.recycle() }
        }
    }

    private fun measureBodyBlocks(
        mp: Paint,
        blocks: List<PosterBlock>,
        decodedImages: Map<String, Bitmap>,
        inkArgb: Int,
        serifBold: Typeface,
        bodyTf: Typeface,
        monoTf: Typeface,
        startY: Float,
        emptyBodyLabel: String
    ): Pair<List<LaidItem>, Float> {
        val items = mutableListOf<LaidItem>()
        var y = startY
        for (b in blocks) {
            when (b) {
                is PosterBlock.Heading -> {
                    val fs = when (b.level) { 1 -> 23f; 2 -> 20f; else -> 18f }
                    val lh = (fs * 1.56f).roundToInt().toFloat()
                    mp.typeface = serifBold; mp.textSize = fs
                    val lines = wrapText(mp, b.text, CONTENT_W)
                    y += 14f; items.add(LaidItem.Heading(lines, fs, lh, y)); y += lines.size * lh + 14f
                }
                is PosterBlock.Paragraph -> {
                    mp.typeface = bodyTf; mp.textSize = 17.5f
                    val lines = wrapText(mp, b.text, CONTENT_W)
                    items.add(LaidItem.Paragraph(lines, y)); y += lines.size * 32f + 18f
                }
                is PosterBlock.Quote -> {
                    mp.typeface = bodyTf; mp.textSize = 16f
                    val lines = wrapText(mp, b.text, CONTENT_W - 34f)
                    val h = lines.size * 30f + 22f
                    items.add(LaidItem.Quote(lines, y, h)); y += h + 18f
                }
                is PosterBlock.ListItem -> {
                    mp.typeface = bodyTf; mp.textSize = 17.5f
                    val lines = wrapText(mp, b.text, CONTENT_W - 28f)
                    items.add(LaidItem.ListRow(b.prefix, lines, b.checked, y)); y += lines.size * 31f + 11f
                }
                is PosterBlock.Code -> {
                    mp.typeface = monoTf; mp.textSize = 13.5f
                    val lines = wrapText(mp, b.text, CONTENT_W - 30f)
                    val h = lines.size * 23f + 26f
                    items.add(LaidItem.Code(lines, y, h)); y += h + 18f
                }
                is PosterBlock.MathBlock -> {
                    val mathBmp = LatexBitmapCache.renderAndroidBitmapSync(b.latex, 34f, inkArgb, centered = true)
                    if (mathBmp != null) {
                        val drawW = min(CONTENT_W - 16f, mathBmp.width * 0.56f)
                        val drawH = (drawW / mathBmp.width.coerceAtLeast(1)) * mathBmp.height
                        items.add(LaidItem.Math(mathBmp, drawW, drawH, y + 6f)); y += drawH + 28f
                    } else {
                        mp.typeface = monoTf; mp.textSize = 14f
                        val lines = wrapText(mp, b.latex, CONTENT_W - 30f)
                        val h = lines.size * 23f + 24f
                        items.add(LaidItem.Code(lines, y, h)); y += h + 18f
                    }
                }
                PosterBlock.Divider -> { items.add(LaidItem.Divider(y)); y += 28f }
                PosterBlock.AudioBadge -> { items.add(LaidItem.Audio(y, 40f)); y += 56f }
                is PosterBlock.Image -> {
                    val bmp = decodedImages[b.src] ?: continue
                    if (bmp.width <= 0 || bmp.height <= 0) continue
                    val targetW = min(CONTENT_W, bmp.width.toFloat())
                    val drawH = min(860f, (targetW / bmp.width) * bmp.height)
                    val drawW = (drawH / bmp.height) * bmp.width
                    items.add(LaidItem.Image(bmp, drawW, drawH, y)); y += drawH + 24f
                }
            }
        }
        if (items.isEmpty()) {
            items.add(LaidItem.Paragraph(listOf(emptyBodyLabel), y)); y += 50f
        }
        return items to y
    }

    private fun layoutTags(
        paint: Paint,
        tf: Typeface,
        tags: List<String>,
        show: Boolean,
        isDark: Boolean,
        metaY: Float,
        hasMeta: Boolean
    ): List<PosterTagPillLayout> {
        if (!show) return emptyList()
        val visible = tags.filter { it.isNotBlank() }.take(6)
        if (visible.isEmpty()) return emptyList()
        paint.typeface = tf; paint.textSize = 12f
        val out = mutableListOf<PosterTagPillLayout>()
        var curX = 0f
        var curY = metaY + if (hasMeta) 28f else 4f
        for (tag in visible) {
            val label = "#$tag"
            val w = min(CONTENT_W, ceil(paint.measureText(label)) + 20f)
            if (curX > 0f && curX + w > CONTENT_W) { curX = 0f; curY += 32f }
            out.add(PosterTagPillLayout(label, TagPigments.forTag(tag).color(isDark).toArgb(), curX, curY, w, 24f))
            curX += w + 8f
        }
        return out
    }

    private fun drawBodyItems(
        canvas: Canvas,
        items: List<LaidItem>,
        p: PosterPalette,
        serifBold: Typeface,
        bodyTf: Typeface,
        monoTf: Typeface,
        voiceBadgeLabel: String
    ) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        for (item in items) {
            when (item) {
                is LaidItem.Heading -> {
                    paint.style = Paint.Style.FILL; paint.color = p.inkArgb
                    paint.typeface = serifBold; paint.textSize = item.fontSize
                    val asc = -paint.fontMetrics.ascent
                    item.lines.forEachIndexed { i, l -> canvas.drawText(l, INNER_PAD_X, item.y + i * item.lineHeight + asc, paint) }
                }
                is LaidItem.Paragraph -> {
                    paint.style = Paint.Style.FILL; paint.color = p.inkSoftArgb
                    paint.typeface = bodyTf; paint.textSize = 17.5f
                    val asc = -paint.fontMetrics.ascent
                    item.lines.forEachIndexed { i, l -> canvas.drawText(l, INNER_PAD_X, item.y + i * 32f + asc, paint) }
                }
                is LaidItem.Quote -> {
                    paint.style = Paint.Style.FILL; paint.color = p.paperWarmArgb
                    canvas.drawRoundRect(RectF(INNER_PAD_X, item.y, INNER_PAD_X + CONTENT_W, item.y + item.h), 10f, 10f, paint)
                    paint.color = p.accentArgb
                    canvas.drawRoundRect(RectF(INNER_PAD_X, item.y, INNER_PAD_X + 3.5f, item.y + item.h), 2f, 2f, paint)
                    paint.color = p.inkSoftArgb; paint.typeface = bodyTf; paint.textSize = 16f
                    val asc = -paint.fontMetrics.ascent
                    item.lines.forEachIndexed { i, l -> canvas.drawText(l, INNER_PAD_X + 19f, item.y + 11f + i * 30f + asc, paint) }
                }
                is LaidItem.ListRow -> {
                    paint.style = Paint.Style.FILL
                    paint.color = if (item.checked == true) p.accentArgb else p.inkSoftArgb
                    paint.typeface = Typeface.create(bodyTf, Typeface.BOLD); paint.textSize = 16f
                    canvas.drawText(item.prefix, INNER_PAD_X, item.y + 1.5f - paint.fontMetrics.ascent, paint)
                    paint.color = if (item.checked == true) withAlpha(p.inkSoftArgb, 0.58f) else p.inkSoftArgb
                    paint.typeface = bodyTf; paint.textSize = 17.5f
                    val asc = -paint.fontMetrics.ascent
                    item.lines.forEachIndexed { i, l -> canvas.drawText(l, INNER_PAD_X + 26f, item.y + i * 31f + asc, paint) }
                }
                is LaidItem.Code -> {
                    val r = RectF(INNER_PAD_X, item.y, INNER_PAD_X + CONTENT_W, item.y + item.h)
                    paint.style = Paint.Style.FILL; paint.color = p.paperWarmArgb; canvas.drawRoundRect(r, 10f, 10f, paint)
                    paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f; paint.color = p.paperDeepArgb; canvas.drawRoundRect(r, 10f, 10f, paint)
                    paint.style = Paint.Style.FILL; paint.color = p.inkSoftArgb; paint.typeface = monoTf; paint.textSize = 13.5f
                    val asc = -paint.fontMetrics.ascent
                    item.lines.forEachIndexed { i, l -> canvas.drawText(l, INNER_PAD_X + 15f, item.y + 13f + i * 23f + asc, paint) }
                }
                is LaidItem.Math -> {
                    val x = INNER_PAD_X + (CONTENT_W - item.drawW) / 2f
                    canvas.drawBitmap(item.bmp, Rect(0, 0, item.bmp.width, item.bmp.height), RectF(x, item.y, x + item.drawW, item.y + item.drawH), paint)
                }
                is LaidItem.Divider -> {
                    paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f; paint.color = p.paperDeepArgb
                    canvas.drawLine(INNER_PAD_X + 48f, item.y + 14f, INNER_PAD_X + CONTENT_W - 48f, item.y + 14f, paint)
                }
                is LaidItem.Audio -> {
                    val r = RectF(INNER_PAD_X, item.y, INNER_PAD_X + 210f, item.y + item.h)
                    paint.style = Paint.Style.FILL; paint.color = p.accentMistArgb; canvas.drawRoundRect(r, 20f, 20f, paint)
                    paint.style = Paint.Style.STROKE; paint.strokeWidth = 0.9f; paint.color = withAlpha(p.accentArgb, 0.30f); canvas.drawRoundRect(r, 20f, 20f, paint)
                    paint.style = Paint.Style.FILL; paint.color = p.accentArgb; canvas.drawCircle(r.left + 20f, r.centerY(), 8f, paint)
                    paint.color = p.inkSoftArgb; paint.typeface = bodyTf; paint.textSize = 13.5f
                    val fm = paint.fontMetrics
                    canvas.drawText("♪  $voiceBadgeLabel", r.left + 38f, r.centerY() - (fm.ascent + fm.descent) / 2f, paint)
                }
                is LaidItem.Image -> {
                    val imgX = INNER_PAD_X + (CONTENT_W - item.drawW) / 2f
                    val rect = RectF(imgX, item.y, imgX + item.drawW, item.y + item.drawH)
                    paint.style = Paint.Style.FILL
                    paint.color = if (p.isDark) Color.argb(56, 0, 0, 0) else Color.argb(18, 26, 26, 24)
                    canvas.drawRoundRect(RectF(rect.left + 1f, rect.top + 5f, rect.right + 1f, rect.bottom + 7f), 12f, 12f, paint)
                    canvas.save()
                    canvas.clipPath(Path().apply { addRoundRect(rect, 12f, 12f, Path.Direction.CW) })
                    canvas.drawBitmap(item.bmp, Rect(0, 0, item.bmp.width, item.bmp.height), rect, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                    canvas.restore()
                    paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f
                    paint.color = withAlpha(p.paperDeepArgb, if (p.isDark) 0.5f else 0.72f)
                    canvas.drawRoundRect(rect, 12f, 12f, paint)
                }
            }
        }
    }

    private fun wrapText(paint: Paint, text: String, maxWidth: Float): List<String> {
        val out = mutableListOf<String>()
        for (para in text.split('\n')) {
            if (para.isEmpty()) { out.add(""); continue }
            var idx = 0
            while (idx < para.length) {
                val count = paint.breakText(para, idx, para.length, true, maxWidth, null).coerceAtLeast(1)
                out.add(para.substring(idx, idx + count))
                idx += count
            }
        }
        return out
    }
}
