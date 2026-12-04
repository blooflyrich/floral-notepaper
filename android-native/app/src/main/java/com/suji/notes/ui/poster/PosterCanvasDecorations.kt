package com.suji.notes.ui.poster

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt

internal data class PosterTagPillLayout(
    val text: String,
    val colorArgb: Int,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float
)

/**
 * 通栏宣纸长图装饰与页眉页脚绘制模块（与 `PosterBitmapRenderer` 拆分，保持单文件 ≤450 行）：
 * - `outerPad = 0` 通栏宣纸底面 + 竹帘细横纹 + 竖向水线 + 顶部柔光天光；
 * - 极细书笺内框 + 四角轻雅印标；
 * - 题眉、矿物印签、朱砂双线/主题印章与 `-28°` 斜向平铺防盗水印。
 */
internal object PosterCanvasDecorations {
    const val LOGICAL_WIDTH = 750f
    const val FRAME_INSET = 22f
    const val INNER_PAD_X = 56f
    const val CONTENT_W = LOGICAL_WIDTH - INNER_PAD_X * 2f

    fun drawPaperBaseAndFrame(canvas: Canvas, totalH: Float, p: PosterPalette, showTexture: Boolean) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.style = Paint.Style.FILL
        paint.color = p.paperArgb
        canvas.drawRect(0f, 0f, LOGICAL_WIDTH, totalH, paint)

        // 莫奈彩宣专属双韵水彩氛围晕染（左上暖调 + 右下冷调 + 长图腰部柔光）
        val warmWash = p.washWarmArgb
        val coolWash = p.washCoolArgb
        if (warmWash != null && coolWash != null) {
            val topR = max(LOGICAL_WIDTH * 0.92f, minOf(totalH * 0.65f, 920f))
            paint.shader = RadialGradient(
                LOGICAL_WIDTH * 0.14f, minOf(totalH * 0.12f, 160f), topR,
                withAlpha(warmWash, if (p.isDark) 0.24f else 0.22f),
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(0f, 0f, LOGICAL_WIDTH, totalH, paint)
            paint.shader = RadialGradient(
                LOGICAL_WIDTH * 0.88f, max(totalH * 0.86f, totalH - 180f), topR,
                withAlpha(coolWash, if (p.isDark) 0.22f else 0.20f),
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(0f, 0f, LOGICAL_WIDTH, totalH, paint)
            if (totalH > 1400f) {
                paint.shader = RadialGradient(
                    LOGICAL_WIDTH * 0.82f, totalH * 0.42f, LOGICAL_WIDTH * 0.85f,
                    withAlpha(warmWash, if (p.isDark) 0.14f else 0.12f),
                    Color.TRANSPARENT,
                    Shader.TileMode.CLAMP
                )
                canvas.drawRect(0f, 0f, LOGICAL_WIDTH, totalH, paint)
            }
            paint.shader = null
        }

        if (showTexture) {
            val sheenAlpha = when {
                p.isDark -> 10
                warmWash != null -> 34 // 莫奈彩宣克制白光，避免冲淡纸面晕染色度
                else -> 86
            }
            paint.shader = RadialGradient(
                LOGICAL_WIDTH * 0.5f, 0f, max(LOGICAL_WIDTH, 680f),
                Color.argb(sheenAlpha, 255, 255, 255),
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
            )
            canvas.drawRect(0f, 0f, LOGICAL_WIDTH, totalH, paint)
            paint.shader = null

            // 竹帘细横纹（每 6px 一道极清透同色细线）
            paint.style = Paint.Style.STROKE
            paint.color = if (p.isDark) Color.argb(6, 255, 255, 255) else withAlpha(p.paperDeepArgb, 0.20f)
            paint.strokeWidth = 0.65f
            var ly = 6f
            while (ly < totalH) {
                canvas.drawLine(0f, ly, LOGICAL_WIDTH, ly, paint)
                ly += 6f
            }
            // 传统竖向水线（链线，每 50px 一道极淡竖丝）
            paint.color = if (p.isDark) Color.argb(5, 255, 255, 255) else withAlpha(p.paperDeepArgb, 0.13f)
            paint.strokeWidth = 0.55f
            var lx = 38f
            while (lx < LOGICAL_WIDTH) {
                canvas.drawLine(lx, 0f, lx, totalH, paint)
                lx += 50f
            }
        }

        val frameRect = RectF(FRAME_INSET, FRAME_INSET, LOGICAL_WIDTH - FRAME_INSET, totalH - FRAME_INSET)
        paint.style = Paint.Style.STROKE
        paint.color = if (warmWash != null) withAlpha(p.accentArgb, if (p.isDark) 0.42f else 0.34f)
        else withAlpha(p.paperDeepArgb, if (p.isDark) 0.55f else 0.65f)
        paint.strokeWidth = 1f
        canvas.drawRoundRect(frameRect, 8f, 8f, paint)

        paint.color = withAlpha(p.accentArgb, if (warmWash != null) 0.68f else 0.44f)
        paint.strokeWidth = 1.2f
        paint.strokeCap = Paint.Cap.ROUND
        val off = 12f; val len = 11f
        fun corner(cx: Float, cy: Float, dx: Float, dy: Float) {
            canvas.drawLine(cx, cy + dy * len, cx, cy, paint)
            canvas.drawLine(cx, cy, cx + dx * len, cy, paint)
        }
        corner(frameRect.left + off, frameRect.top + off, 1f, 1f)
        corner(frameRect.right - off, frameRect.top + off, -1f, 1f)
        corner(frameRect.left + off, frameRect.bottom - off, 1f, -1f)
        corner(frameRect.right - off, frameRect.bottom - off, -1f, -1f)
    }

    fun drawHeader(
        canvas: Canvas,
        headerTop: Float,
        titleLines: List<String>,
        metaY: Float,
        metaParts: List<String>,
        tagLayouts: List<PosterTagPillLayout>,
        dividerY: Float,
        p: PosterPalette,
        serifBold: Typeface,
        bodyMed: Typeface,
        monoTf: Typeface
    ) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = p.accentArgb
        canvas.drawRoundRect(RectF(INNER_PAD_X, headerTop, INNER_PAD_X + 32f, headerTop + 3f), 1.5f, 1.5f, paint)

        paint.color = p.inkArgb; paint.typeface = serifBold; paint.textSize = 31f
        val titleAsc = -paint.fontMetrics.ascent
        titleLines.forEachIndexed { idx, line ->
            canvas.drawText(line, INNER_PAD_X, headerTop + 20f + idx * 46f + titleAsc, paint)
        }

        if (metaParts.isNotEmpty()) {
            paint.color = p.inkFaintArgb; paint.typeface = monoTf; paint.textSize = 12.5f
            canvas.drawText(metaParts.joinToString("  ·  "), INNER_PAD_X, metaY - paint.fontMetrics.ascent, paint)
        }

        if (tagLayouts.isNotEmpty()) {
            paint.typeface = bodyMed; paint.textSize = 12f
            val fm = paint.fontMetrics
            for (tag in tagLayouts) {
                val rect = RectF(INNER_PAD_X + tag.x, tag.y, INNER_PAD_X + tag.x + tag.w, tag.y + tag.h)
                paint.style = Paint.Style.FILL; paint.color = withAlpha(tag.colorArgb, 0.09f)
                canvas.drawRoundRect(rect, 12f, 12f, paint)
                paint.style = Paint.Style.STROKE; paint.strokeWidth = 0.9f; paint.color = withAlpha(tag.colorArgb, 0.28f)
                canvas.drawRoundRect(rect, 12f, 12f, paint)
                paint.style = Paint.Style.FILL; paint.color = tag.colorArgb
                canvas.drawText(tag.text, rect.left + 10f, rect.centerY() - (fm.ascent + fm.descent) / 2f, paint)
            }
        }

        paint.style = Paint.Style.FILL; paint.color = withAlpha(p.accentArgb, 0.72f)
        canvas.drawCircle(INNER_PAD_X + 2.5f, dividerY, 2.5f, paint)
        paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f
        paint.color = withAlpha(p.paperDeepArgb, if (p.isDark) 0.7f else 0.85f)
        canvas.drawLine(INNER_PAD_X + 12f, dividerY, INNER_PAD_X + CONTENT_W, dividerY, paint)
    }

    fun drawFooter(
        canvas: Canvas,
        footerTop: Float,
        footerText: String,
        sealText: String,
        sealStyle: PosterSealStyle,
        p: PosterPalette,
        serifBold: Typeface,
        bodyTf: Typeface
    ) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f; paint.color = p.paperDeepArgb
        canvas.drawLine(INNER_PAD_X, footerTop, INNER_PAD_X + CONTENT_W, footerTop, paint)

        var sealReserved = 0f
        if (sealText.isNotEmpty()) {
            paint.typeface = serifBold; paint.textSize = 13f
            val sealW = max(52f, ceil(paint.measureText(sealText)) + 22f)
            val sealRect = RectF(INNER_PAD_X + CONTENT_W - sealW, footerTop + 22f, INNER_PAD_X + CONTENT_W, footerTop + 50f)
            sealReserved = sealW + 16f
            val isCinnabar = sealStyle == PosterSealStyle.CINNABAR
            val strokeColor = if (isCinnabar) (if (p.isDark) 0xFFE06C64.toInt() else 0xFFB93B32.toInt()) else p.accentArgb
            val bgColor = if (isCinnabar) withAlpha(strokeColor, if (p.isDark) 0.14f else 0.08f) else p.accentMistArgb

            paint.style = Paint.Style.FILL; paint.color = bgColor
            canvas.drawRoundRect(sealRect, 6f, 6f, paint)
            paint.style = Paint.Style.STROKE; paint.strokeWidth = 1.3f; paint.color = strokeColor
            canvas.drawRoundRect(sealRect, 6f, 6f, paint)
            if (isCinnabar) {
                val inner = RectF(sealRect.left + 2.5f, sealRect.top + 2.5f, sealRect.right - 2.5f, sealRect.bottom - 2.5f)
                paint.strokeWidth = 0.7f; paint.color = withAlpha(strokeColor, 0.42f)
                canvas.drawRoundRect(inner, 4f, 4f, paint)
            }
            paint.style = Paint.Style.FILL; paint.color = strokeColor; paint.textAlign = Paint.Align.CENTER
            val fm = paint.fontMetrics
            canvas.drawText(sealText, sealRect.centerX(), sealRect.centerY() - (fm.ascent + fm.descent) / 2f, paint)
            paint.textAlign = Paint.Align.LEFT
        }

        if (footerText.isNotEmpty()) {
            paint.style = Paint.Style.FILL; paint.color = p.inkFaintArgb
            paint.typeface = bodyTf; paint.textSize = 12f
            val maxW = max(120f, CONTENT_W - sealReserved)
            var line = footerText
            while (line.length > 1 && paint.measureText(line) > maxW) line = line.dropLast(2) + "…"
            canvas.drawText(line, INNER_PAD_X, footerTop + 29f - paint.fontMetrics.ascent, paint)
        }
    }

    fun drawDiagonalWatermark(
        canvas: Canvas,
        totalH: Float,
        rawText: String,
        density: PosterWatermarkDensity,
        isDark: Boolean,
        bodyTf: Typeface
    ) {
        val clean = rawText.trim()
        if (clean.isEmpty()) return
        val alpha = when (density) {
            PosterWatermarkDensity.LIGHT -> if (isDark) 0.065f else 0.055f
            PosterWatermarkDensity.MEDIUM -> if (isDark) 0.115f else 0.095f
            PosterWatermarkDensity.STRONG -> if (isDark) 0.185f else 0.16f
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = bodyTf
            textSize = 18f
            textAlign = Paint.Align.CENTER
            color = if (isDark) withAlpha(0xFFEBE5DA.toInt(), alpha) else withAlpha(0xFF2A2620.toInt(), alpha)
        }
        val stepX = max(210f, max(80f, paint.measureText(clean)) + 92f)
        val stepY = 152f
        val diag = hypot(LOGICAL_WIDTH.toDouble(), totalH.toDouble()).toFloat()

        canvas.save()
        canvas.translate(LOGICAL_WIDTH / 2f, totalH / 2f)
        canvas.rotate(-28.1f)
        var row = 0
        var ry = -diag / 2f - stepY
        while (ry <= diag / 2f + stepY) {
            val offsetX = if (row % 2 == 0) 0f else stepX / 2f
            var rx = -diag / 2f - stepX
            while (rx <= diag / 2f + stepX) {
                canvas.drawText(clean, rx + offsetX, ry, paint)
                rx += stepX
            }
            row++
            ry += stepY
        }
        canvas.restore()
    }

    fun withAlpha(argb: Int, frac: Float): Int {
        val a = (frac.coerceIn(0f, 1f) * 255f).roundToInt()
        return (a shl 24) or (argb and 0x00FFFFFF)
    }
}
