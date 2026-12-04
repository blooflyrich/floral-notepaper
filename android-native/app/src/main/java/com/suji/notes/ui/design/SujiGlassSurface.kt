package com.suji.notes.ui.design

import android.graphics.BlurMaskFilter
import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiColors
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import dev.chrisbanes.haze.hazeSource
import kotlin.math.max

/**
 * 1:1 复刻 `v3.2.2` 手工宣纸底纹层（独立于内容层，作为兄弟 `bgHazeState` 的实时采样源）：
 * 液态玻璃卡片直接透出背后的宣纸竹帘细纹，杜绝父子自引用模糊失灵。
 */
@Composable
fun PaperBackgroundLayer(
    bgHazeState: HazeState? = null,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val baseMod = modifier
        .fillMaxSize()
        .background(colors.paper)
        .let { if (bgHazeState != null) it.hazeSource(bgHazeState) else it }

    Box(modifier = baseMod) {
        PaperTextureOverlay(
            texture = colors.paperTexture,
            isDark = colors.isDark
        )
    }
}

@Composable
fun PaperTextureOverlay(
    texture: String,
    isDark: Boolean,
    modifier: Modifier = Modifier
) {
    if (texture == "off") return
    val colors = LocalSujiColors.current
    val isRich = texture == "rich"

    val laidAlpha = when {
        isRich && isDark -> 0.055f
        isRich -> 0.48f
        isDark -> 0.028f
        else -> 0.28f
    }
    val laidColor = if (isDark) colors.ink.copy(alpha = laidAlpha) else colors.paperDeep.copy(alpha = laidAlpha)
    val chainAlpha = if (isDark) 0.042f else 0.34f
    val chainColor = if (isDark) colors.ink.copy(alpha = chainAlpha) else colors.paperDeep.copy(alpha = chainAlpha)
    val sheenColor = if (isDark) {
        Color.White.copy(alpha = if (isRich) 0.045f else 0.03f)
    } else {
        Color.White.copy(alpha = if (isRich) 0.42f else 0.30f)
    }

    Canvas(modifier = modifier.fillMaxSize()) {
        val w = size.width
        val h = size.height

        drawRect(
            brush = Brush.radialGradient(
                colors = listOf(sheenColor, Color.Transparent),
                center = Offset(w * 0.5f, 0f),
                radius = (w * 0.72f).coerceAtLeast(1f)
            )
        )

        val laidStep = (if (isRich) 5.dp else 6.dp).toPx().coerceAtLeast(5f)
        val laidStroke = 0.75.dp.toPx().coerceAtLeast(1f)
        var y = laidStep
        while (y < h) {
            drawLine(color = laidColor, start = Offset(0f, y), end = Offset(w, y), strokeWidth = laidStroke)
            y += laidStep
        }

        if (isRich) {
            val chainStep = 42.dp.toPx().coerceAtLeast(48f)
            val chainStroke = 0.85.dp.toPx().coerceAtLeast(1f)
            var x = chainStep * 0.65f
            while (x < w) {
                drawLine(color = chainColor, start = Offset(x, 0f), end = Offset(x, h), strokeWidth = chainStroke)
                x += chainStep
            }
        }
    }
}

private class GlassShadowPaints(
    val contact: android.graphics.Paint,
    val ambient: android.graphics.Paint,
    val caustic: android.graphics.Paint,
    val scale: Float
)

@Composable
private fun rememberGlassShadowPaints(
    elevation: Dp,
    tintAccent: Color,
    isDark: Boolean
): GlassShadowPaints {
    val density = LocalDensity.current
    return remember(elevation, tintAccent, isDark, density) {
        val scale = (elevation.value / 6f).coerceIn(0.55f, 1.35f)
        fun makePaint(color: Color, blurDp: Float): android.graphics.Paint =
            android.graphics.Paint().apply {
                isAntiAlias = true
                style = android.graphics.Paint.Style.FILL
                this.color = color.toArgb()
                val blurPx = with(density) { (blurDp * scale).dp.toPx() }.coerceAtLeast(1f)
                maskFilter = BlurMaskFilter(blurPx, BlurMaskFilter.Blur.NORMAL)
            }
        val shadowBase = if (isDark) Color.Black else Color(0xFF14201C)
        GlassShadowPaints(
            contact = makePaint(shadowBase.copy(alpha = if (isDark) 0.40f else 0.11f), 3.5f),
            ambient = makePaint(shadowBase.copy(alpha = if (isDark) 0.48f else 0.15f), 14f),
            caustic = makePaint(tintAccent.copy(alpha = if (isDark) 0.28f else 0.24f), 12f),
            scale = scale
        )
    }
}

private fun DrawScope.drawGlassFloatingShadow(
    shape: Shape,
    paints: GlassShadowPaints
) {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return
    val outline = shape.createOutline(size, layoutDirection, this)
    val s = paints.scale

    fun drawLayer(paint: android.graphics.Paint, dyDp: Float, insetXDp: Float) {
        val dy = (dyDp * s).dp.toPx()
        val inset = (insetXDp * s).dp.toPx().coerceAtMost(w * 0.22f)
        drawIntoCanvas { canvas ->
            val nc = canvas.nativeCanvas
            when (outline) {
                is Outline.Rounded -> {
                    val rr = outline.roundRect
                    val rx = rr.topLeftCornerRadius.x
                    val ry = rr.topLeftCornerRadius.y
                    nc.drawRoundRect(
                        rr.left + inset,
                        rr.top + dy,
                        rr.right - inset,
                        rr.bottom + dy,
                        rx,
                        ry,
                        paint
                    )
                }
                is Outline.Rectangle -> {
                    val r = outline.rect
                    nc.drawRect(r.left + inset, r.top + dy, r.right - inset, r.bottom + dy, paint)
                }
                is Outline.Generic -> {
                    nc.save()
                    nc.translate(0f, dy)
                    nc.drawPath(outline.path.asAndroidPath(), paint)
                    nc.restore()
                }
            }
        }
    }

    // 1:1 复刻 v3.2.2 三层物理悬空投影：大半径悬空柔影 → 彩色透射焦散底影 → 近地接触影
    drawLayer(paints.ambient, dyDp = 7f, insetXDp = 3.5f)
    drawLayer(paints.caustic, dyDp = 5f, insetXDp = 2.0f)
    drawLayer(paints.contact, dyDp = 1.5f, insetXDp = 1.0f)
}

/**
 * 在内容之前绘制 1:1 `v3.2.2` 水感通透玻璃基底与双色琉璃折射池（保证封面图与墨字 100% 锐利不泛白）。
 */
private fun DrawScope.drawPrismGlassBackdrop(
    colors: SujiColors,
    tintAccent: Color
) {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return
    val diag = max(w, h)

    // 1. 156° 通透水晶斜向渐变（中段仅 ~30% 白度，让宣纸底纹在非图片区自然呼吸透出）
    drawRect(
        brush = Brush.linearGradient(
            0.0f to if (colors.isDark) Color.White.copy(alpha = 0.15f) else Color.White.copy(alpha = 0.64f),
            0.46f to if (colors.isDark) Color.White.copy(alpha = 0.05f) else Color.White.copy(alpha = 0.30f),
            1.0f to tintAccent.copy(alpha = if (colors.isDark) 0.14f else 0.11f),
            start = Offset(0f, 0f),
            end = Offset(w * 0.42f, h)
        )
    )
    // 2. 顶部天光柔晕（全容器衰减，零横切线）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.18f else 0.62f),
            0.42f to Color.White.copy(alpha = if (colors.isDark) 0.05f else 0.20f),
            0.78f to Color.Transparent,
            center = Offset(w * 0.26f, -h * 0.04f),
            radius = diag * 0.85f
        )
    )
    // 3. 右上微暖天光呼吸感
    drawRect(
        brush = Brush.radialGradient(
            0.0f to colors.prismWarm.copy(alpha = if (colors.isDark) 0.14f else 0.11f),
            0.72f to Color.Transparent,
            center = Offset(w * 0.88f, h * 0.04f),
            radius = diag * 0.62f
        )
    )
    // 4. 竖向玻璃体深浅洗色
    drawRect(
        brush = Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.10f else 0.28f),
            0.26f to Color.Transparent,
            0.76f to if (colors.isDark) Color.Black.copy(alpha = 0.12f) else tintAccent.copy(alpha = 0.05f),
            1.0f to if (colors.isDark) Color.Black.copy(alpha = 0.22f) else tintAccent.copy(alpha = 0.15f)
        )
    )
    // 5. 右下主折射焦散光池（饱满清新琉璃色）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to tintAccent.copy(alpha = if (colors.isDark) 0.28f else 0.24f),
            0.48f to tintAccent.copy(alpha = if (colors.isDark) 0.10f else 0.09f),
            0.80f to Color.Transparent,
            center = Offset(w * 0.76f, h * 1.03f),
            radius = diag * 0.78f
        )
    )
    // 6. 左下冷棱镜副光池（与右下形成自然清透的双色液态色移）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to colors.prismCool.copy(alpha = if (colors.isDark) 0.20f else 0.16f),
            0.48f to colors.prismCool.copy(alpha = if (colors.isDark) 0.06f else 0.05f),
            0.78f to Color.Transparent,
            center = Offset(w * 0.18f, h * 1.02f),
            radius = diag * 0.62f
        )
    )
}

/**
 * 在内容之后仅沿轮廓与上下内缘绘制厚玻璃倒角高光与内弯彩光带（绝不遮雾正文或图片主体）。
 */
private fun DrawScope.drawPrismGlassBevelRim(
    shape: Shape,
    colors: SujiColors,
    tintAccent: Color
) {
    val h = size.height
    if (size.width <= 1f || h <= 1f) return
    val topBandPx = 5.dp.toPx().coerceAtMost(h * 0.25f)
    val bottomBandPx = 12.dp.toPx().coerceAtMost(h * 0.35f)

    // 顶部厚玻璃内倒角亮边（1:1 inset 0 2px 3.5px white）
    drawRect(
        brush = Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.22f else 0.68f),
            1.0f to Color.Transparent,
            startY = 0f,
            endY = topBandPx
        )
    )
    // 底部内弯玻璃折射光带（1:1 inset 0 -4px 8px refract，顶部 alpha=0 零接缝）
    drawRect(
        brush = Brush.verticalGradient(
            0.0f to Color.Transparent,
            0.55f to tintAccent.copy(alpha = if (colors.isDark) 0.08f else 0.06f),
            1.0f to tintAccent.copy(alpha = if (colors.isDark) 0.22f else 0.18f),
            startY = h - bottomBandPx,
            endY = h
        )
    )

    val outline = shape.createOutline(size, layoutDirection, this)
    // 内层厚玻璃柔和倒角环
    drawOutline(
        outline = outline,
        brush = Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.16f else 0.56f),
            0.45f to Color.Transparent,
            1.0f to tintAccent.copy(alpha = if (colors.isDark) 0.20f else 0.18f)
        ),
        style = Stroke(width = 2.0.dp.toPx())
    )
    // 外层锐利水晶高光棱边
    drawOutline(
        outline = outline,
        brush = Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.28f else 0.94f),
            0.55f to Color.White.copy(alpha = if (colors.isDark) 0.12f else 0.58f),
            1.0f to tintAccent.copy(alpha = if (colors.isDark) 0.28f else 0.26f)
        ),
        style = Stroke(width = 1.0.dp.toPx())
    )
}

/**
 * Apple Liquid Glass 连续光学玻璃容器（零色带割裂、严格贴合任意 `shape`）：
 * - `enablePrism = true`（瀑布流/清单/聚焦预览液态玻璃卡片）：1:1 `v3.2.2` 通透水感基底 + 底部双色琉璃折射池 + 厚玻璃内外倒角棱边 + 三层悬空立体投影（含彩色透射底影）；
 * - `enablePrism = false`（底栏胶囊、圆形麦克风、同步浮窗、2A 菜单、编辑页工具浮层）：匀净通透磨砂石英玻璃。
 */
@Composable
fun SujiGlassSurface(
    modifier: Modifier = Modifier,
    hazeState: HazeState? = null,
    shape: Shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
    prismTint: Color? = null,
    enablePrism: Boolean = true,
    elevation: Dp = 6.dp,
    blurRadius: Dp = if (enablePrism) 13.dp else 20.dp,
    content: @Composable BoxScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val tintAccent = prismTint ?: colors.accent
    val useRichShadow = enablePrism && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
    val shadowPaints = if (useRichShadow) rememberGlassShadowPaints(elevation, tintAccent, colors.isDark) else null

    val hazeTintColor = if (enablePrism) {
        if (colors.isDark) {
            colors.paperWarm.copy(alpha = if (hazeState != null) 0.34f else 0.82f)
        } else {
            if (hazeState != null) Color.White.copy(alpha = 0.14f) else colors.cloud.copy(alpha = 0.86f)
        }
    } else {
        if (colors.isDark) {
            colors.paperWarm.copy(alpha = if (hazeState != null) 0.74f else 0.90f)
        } else {
            colors.cloud.copy(alpha = if (hazeState != null) 0.76f else 0.92f)
        }
    }

    val frostedSheen = remember(colors.isDark) {
        Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.09f else 0.34f),
            0.38f to Color.White.copy(alpha = if (colors.isDark) 0.02f else 0.06f),
            1.0f to Color.Transparent
        )
    }
    val frostedRim = remember(colors) {
        Brush.verticalGradient(
            listOf(
                if (colors.isDark) Color.White.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.88f),
                if (colors.isDark) Color.White.copy(alpha = 0.08f) else colors.paperDeep.copy(alpha = 0.42f)
            )
        )
    }

    val shadowMod = if (shadowPaints != null) {
        Modifier.drawBehind { drawGlassFloatingShadow(shape, shadowPaints) }
    } else {
        Modifier.shadow(
            elevation = elevation,
            shape = shape,
            ambientColor = if (enablePrism) tintAccent.copy(alpha = 0.16f) else colors.ink.copy(alpha = if (colors.isDark) 0.32f else 0.08f),
            spotColor = colors.ink.copy(alpha = if (colors.isDark) 0.40f else 0.11f)
        )
    }

    val hazeMod = if (hazeState != null) {
        Modifier.hazeEffect(
            state = hazeState,
            style = HazeStyle(
                backgroundColor = colors.paper,
                tint = HazeTint(hazeTintColor),
                blurRadius = blurRadius,
                noiseFactor = if (enablePrism) 0.012f else 0.015f
            )
        )
    } else {
        Modifier.background(hazeTintColor)
    }

    Box(
        modifier = modifier
            .then(shadowMod)
            .clip(shape)
            .then(hazeMod)
            .then(if (!enablePrism) Modifier.background(frostedSheen) else Modifier)
            .drawWithContent {
                if (enablePrism) {
                    drawPrismGlassBackdrop(colors, tintAccent)
                }
                drawContent()
                if (enablePrism) {
                    drawPrismGlassBevelRim(shape, colors, tintAccent)
                } else {
                    val outline = shape.createOutline(size, layoutDirection, this)
                    drawOutline(outline = outline, brush = frostedRim, style = Stroke(width = 0.85.dp.toPx()))
                }
            },
        content = content
    )
}
