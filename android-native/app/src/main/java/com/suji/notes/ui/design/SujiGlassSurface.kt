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
import kotlin.math.min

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
            contact = makePaint(shadowBase.copy(alpha = if (isDark) 0.42f else 0.13f), 3.0f),
            ambient = makePaint(shadowBase.copy(alpha = if (isDark) 0.50f else 0.15f), 13.5f),
            caustic = makePaint(tintAccent.copy(alpha = if (isDark) 0.28f else 0.22f), 11.5f),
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

    // 1:1 CSS box-shadow：先用 clipOutPath 彻底挖空卡片内部，杜绝任何阴影色漏进透明玻璃体导致发闷实心
    val cardPath = android.graphics.Path().apply {
        when (outline) {
            is Outline.Rounded -> {
                val rr = outline.roundRect
                addRoundRect(
                    rr.left, rr.top, rr.right, rr.bottom,
                    floatArrayOf(
                        rr.topLeftCornerRadius.x, rr.topLeftCornerRadius.y,
                        rr.topRightCornerRadius.x, rr.topRightCornerRadius.y,
                        rr.bottomRightCornerRadius.x, rr.bottomRightCornerRadius.y,
                        rr.bottomLeftCornerRadius.x, rr.bottomLeftCornerRadius.y
                    ),
                    android.graphics.Path.Direction.CW
                )
            }
            is Outline.Rectangle -> {
                val r = outline.rect
                addRect(r.left, r.top, r.right, r.bottom, android.graphics.Path.Direction.CW)
            }
            is Outline.Generic -> set(outline.path.asAndroidPath())
        }
    }

    drawIntoCanvas { canvas ->
        val nc = canvas.nativeCanvas
        nc.save()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nc.clipOutPath(cardPath)
        }
        fun drawLayer(paint: android.graphics.Paint, dyDp: Float, insetXDp: Float) {
            val dy = (dyDp * s).dp.toPx()
            val inset = (insetXDp * s).dp.toPx().coerceAtMost(w * 0.22f)
            when (outline) {
                is Outline.Rounded -> {
                    val rr = outline.roundRect
                    nc.drawRoundRect(
                        rr.left + inset, rr.top + dy, rr.right - inset, rr.bottom + dy,
                        rr.topLeftCornerRadius.x, rr.topLeftCornerRadius.y, paint
                    )
                }
                is Outline.Rectangle -> {
                    val r = outline.rect
                    nc.drawRect(r.left + inset, r.top + dy, r.right - inset, r.bottom + dy, paint)
                }
                is Outline.Generic -> {
                    nc.save(); nc.translate(0f, dy); nc.drawPath(outline.path.asAndroidPath(), paint); nc.restore()
                }
            }
        }
        // 三层卡外物理悬空投影：大半径悬空柔影 → 彩色透射焦散底影 → 贴边接触影
        drawLayer(paints.ambient, dyDp = 6.5f, insetXDp = 3.0f)
        drawLayer(paints.caustic, dyDp = 4.5f, insetXDp = 1.8f)
        drawLayer(paints.contact, dyDp = 1.5f, insetXDp = 0.8f)
        nc.restore()
    }
}

/**
 * 1:1 `v3.2.2` 清透水感水晶玻璃基底与双色底部折射池（绘于 `drawContent()` 之前）：
 * 中段仅保留极低白度（12%–14%）让宣纸自然透出呼吸感，底部保持清澈水润折射而非实心色块。
 */
private fun DrawScope.drawPrismGlassBackdrop(
    colors: SujiColors,
    tintAccent: Color
) {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return
    val diag = max(w, h)
    val shortSide = min(w, h)

    // 1. 单层 156° 高通透水晶渐变（中段仅 12% 白度，拒绝乳白实心感）
    drawRect(
        brush = Brush.linearGradient(
            0.00f to if (colors.isDark) Color.White.copy(alpha = 0.12f) else Color.White.copy(alpha = 0.34f),
            0.44f to if (colors.isDark) Color.White.copy(alpha = 0.03f) else Color.White.copy(alpha = 0.12f),
            0.78f to tintAccent.copy(alpha = if (colors.isDark) 0.06f else 0.045f),
            1.00f to tintAccent.copy(alpha = if (colors.isDark) 0.14f else 0.10f),
            start = Offset(0f, 0f),
            end = Offset(w * 0.42f, h)
        )
    )
    // 2. 顶部短半径水光天映（仅轻吻上缘，绝不漫灌中段把卡片刷白）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.14f else 0.28f),
            0.45f to Color.White.copy(alpha = if (colors.isDark) 0.04f else 0.08f),
            0.75f to Color.Transparent,
            center = Offset(w * 0.24f, -h * 0.06f),
            radius = shortSide * 0.72f
        )
    )
    // 3. 右上微弱暖天光
    drawRect(
        brush = Brush.radialGradient(
            0.0f to colors.prismWarm.copy(alpha = if (colors.isDark) 0.12f else 0.08f),
            0.70f to Color.Transparent,
            center = Offset(w * 0.88f, h * 0.04f),
            radius = shortSide * 0.56f
        )
    )
    // 4. 右下清透琉璃主折射池（水润通透不厚重）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to tintAccent.copy(alpha = if (colors.isDark) 0.26f else 0.20f),
            0.48f to tintAccent.copy(alpha = if (colors.isDark) 0.09f else 0.075f),
            0.78f to Color.Transparent,
            center = Offset(w * 0.78f, h * 1.04f),
            radius = diag * 0.68f
        )
    )
    // 5. 左下冷棱镜副光池（自然双色呼吸渐变）
    drawRect(
        brush = Brush.radialGradient(
            0.0f to colors.prismCool.copy(alpha = if (colors.isDark) 0.18f else 0.13f),
            0.48f to colors.prismCool.copy(alpha = if (colors.isDark) 0.05f else 0.04f),
            0.75f to Color.Transparent,
            center = Offset(w * 0.16f, h * 1.03f),
            radius = diag * 0.54f
        )
    )
}

/**
 * 360° 菲涅尔亮白水晶棱边与厚玻璃内倒角（绘于 `drawContent()` 之后，仅沿轮廓极窄边缘）：
 * 四周（含底边！）的亮白玻璃高光边将清透玻璃内部与卡外投影清晰劈开，形成「中空通透玻璃」视觉。
 */
private fun DrawScope.drawPrismGlassBevelRim(
    shape: Shape,
    colors: SujiColors,
    tintAccent: Color
) {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) return
    val topLipPx = 3.5.dp.toPx().coerceAtMost(h * 0.20f)
    val leftLipPx = 2.5.dp.toPx().coerceAtMost(w * 0.12f)
    val bottomLipPx = 9.dp.toPx().coerceAtMost(h * 0.28f)

    // 顶部与左侧厚玻璃内高光倒角（1:1 inset 0 2px 3.5px white & inset 1.5px 0 2.5px white）
    drawRect(
        brush = Brush.verticalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.24f else 0.78f),
            1.0f to Color.Transparent,
            startY = 0f,
            endY = topLipPx
        )
    )
    drawRect(
        brush = Brush.horizontalGradient(
            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.12f else 0.44f),
            1.0f to Color.Transparent,
            startX = 0f,
            endX = leftLipPx
        )
    )
    // 底部极柔和内弯折射水光带（顶部 alpha=0 零接缝）
    drawRect(
        brush = Brush.verticalGradient(
            0.0f to Color.Transparent,
            0.60f to tintAccent.copy(alpha = if (colors.isDark) 0.06f else 0.04f),
            1.0f to tintAccent.copy(alpha = if (colors.isDark) 0.16f else 0.11f),
            startY = h - bottomLipPx,
            endY = h
        )
    )

    val outline = shape.createOutline(size, layoutDirection, this)
    // 360° 连续亮白菲涅尔玻璃外棱边（含底边反光！这是区别「中空通透玻璃」与「实心渐变卡」的核心）
    drawOutline(
        outline = outline,
        brush = Brush.verticalGradient(
            0.00f to Color.White.copy(alpha = if (colors.isDark) 0.28f else 0.96f),
            0.52f to Color.White.copy(alpha = if (colors.isDark) 0.14f else 0.78f),
            1.00f to Color.White.copy(alpha = if (colors.isDark) 0.18f else 0.88f)
        ),
        style = Stroke(width = 1.15.dp.toPx())
    )
}

/**
 * Apple Liquid Glass 连续光学玻璃容器（零色带割裂、严格贴合任意 `shape`）：
 * - `enablePrism = true`（瀑布流/清单/聚焦预览液态玻璃卡片）：高通透清澈水晶基底（中段 12% 轻雾透纸）+ 底部双色水润折射池 + 360° 亮白菲涅尔高光边 + `clipOutPath` 卡外三层悬空立体影；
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
    blurRadius: Dp = if (enablePrism) 8.dp else 20.dp,
    content: @Composable BoxScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val tintAccent = prismTint ?: colors.accent
    val useRichShadow = enablePrism && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
    val shadowPaints = if (useRichShadow) rememberGlassShadowPaints(elevation, tintAccent, colors.isDark) else null

    val hazeTintColor = if (enablePrism) {
        if (colors.isDark) {
            colors.paperWarm.copy(alpha = if (hazeState != null) 0.24f else 0.78f)
        } else {
            if (hazeState != null) Color.Transparent else colors.cloud.copy(alpha = 0.78f)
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
                noiseFactor = if (enablePrism) 0.008f else 0.015f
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
