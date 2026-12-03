package com.suji.notes.ui.editor

import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import ru.noties.jlatexmath.JLatexMathDrawable
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 纯离线原生 LaTeX 数学公式渲染缓存引擎（基于 JLaTeXMath，零 WebView）：
 * - 按 `(formula, textSizePx, colorArgb, centered)` 在内存 `LruCache` 缓存高分位图；
 * - 精准应用真实像素尺寸 `.size(dpW, dpH)`，高分屏零模糊失真；
 * - 块级公式居中排版，无冗余外框，与 v3.2.2 KaTeX 视觉体验 1:1 对齐。
 */
object LatexBitmapCache {
    private val cache = object : LruCache<String, Bitmap>(96) {}

    fun renderAndroidBitmapSync(
        latex: String,
        textSizePx: Float,
        colorArgb: Int,
        centered: Boolean = true
    ): Bitmap? {
        val trimmed = latex.trim()
        if (trimmed.isEmpty()) return null
        val key = "$trimmed|${textSizePx.roundToInt()}|$colorArgb|$centered"
        cache.get(key)?.let { if (!it.isRecycled) return it }

        return runCatching {
            val drawable = JLatexMathDrawable.builder(trimmed)
                .textSize(textSizePx)
                .color(colorArgb)
                .padding(4)
                .align(if (centered) JLatexMathDrawable.ALIGN_CENTER else JLatexMathDrawable.ALIGN_LEFT)
                .build()
            val w = max(1, drawable.intrinsicWidth)
            val h = max(1, drawable.intrinsicHeight)
            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            drawable.setBounds(0, 0, w, h)
            drawable.draw(canvas)
            cache.put(key, bmp)
            bmp
        }.getOrNull()
    }

    fun renderSync(latex: String, textSizePx: Float, colorArgb: Int, centered: Boolean = true): ImageBitmap? =
        renderAndroidBitmapSync(latex, textSizePx, colorArgb, centered)?.asImageBitmap()
}

@Composable
fun LatexFormulaView(
    latex: String,
    color: Color,
    fontSize: TextUnit = 16.sp,
    isDisplayBlock: Boolean = true,
    modifier: Modifier = Modifier
) {
    val density = LocalDensity.current
    val textSizePx = with(density) { fontSize.toPx() * (if (isDisplayBlock) 1.24f else 1.06f) }
    val colorArgb = color.toArgb()

    val bitmap by produceState<ImageBitmap?>(initialValue = null, latex, textSizePx, colorArgb, isDisplayBlock) {
        value = withContext(Dispatchers.Default) {
            LatexBitmapCache.renderSync(latex, textSizePx, colorArgb, centered = isDisplayBlock)
        }
    }

    val bmp = bitmap
    if (bmp != null) {
        val dpW = with(density) { bmp.width.toDp() }
        val dpH = with(density) { bmp.height.toDp() }
        if (isDisplayBlock) {
            Box(
                modifier = modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Image(
                    bitmap = bmp,
                    contentDescription = latex,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.size(dpW, dpH)
                )
            }
        } else {
            Image(
                bitmap = bmp,
                contentDescription = latex,
                contentScale = ContentScale.Fit,
                modifier = modifier
                    .padding(horizontal = 2.dp)
                    .size(dpW, dpH)
            )
        }
    } else {
        Text(
            text = if (isDisplayBlock) "$$\n$latex\n$$" else "$$latex$",
            color = color.copy(alpha = 0.72f),
            fontFamily = FontFamily.Monospace,
            fontSize = 13.sp,
            modifier = modifier.padding(vertical = 2.dp)
        )
    }
}
