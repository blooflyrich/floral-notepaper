package com.suji.notes.ui.design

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
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.suji.notes.ui.theme.LocalSujiColors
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

/**
 * Apple Liquid Glass 连续光学玻璃容器（零色带割裂、严格贴合任意 `shape`）：
 * - 修复旧版局部 `drawRect` 硬裁大半径径向渐变造成的 36%/62% 横向分界线割裂；所有光晕一律全容器尺寸连续衰减；
 * - `enablePrism = false`（底栏胶囊、圆形麦克风、同步浮窗、2A 菜单）：1:1 `.floral-glass-pill` 匀净通透磨砂石英玻璃；
 * - `enablePrism = true`（瀑布流/列表液态玻璃卡片）：全容器柔和顶部天光 + 底部连续棱镜焦散微光 + 单层 `createOutline` 描边。
 */
@Composable
fun SujiGlassSurface(
    modifier: Modifier = Modifier,
    hazeState: HazeState? = null,
    shape: Shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
    prismTint: Color? = null,
    enablePrism: Boolean = true,
    elevation: Dp = 6.dp,
    blurRadius: Dp = 20.dp,
    content: @Composable BoxScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val tintAccent = prismTint ?: colors.accent
    val baseFill = if (enablePrism) {
        if (colors.isDark) {
            colors.paperWarm.copy(alpha = if (hazeState != null) 0.56f else 0.84f)
        } else {
            colors.cloud.copy(alpha = if (hazeState != null) 0.62f else 0.88f)
        }
    } else {
        if (colors.isDark) {
            colors.paperWarm.copy(alpha = if (hazeState != null) 0.74f else 0.90f)
        } else {
            colors.cloud.copy(alpha = if (hazeState != null) 0.76f else 0.92f)
        }
    }

    val sheenBrush = remember(colors, tintAccent, enablePrism) {
        if (enablePrism) {
            Brush.linearGradient(
                colors = listOf(
                    if (colors.isDark) Color.White.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.36f),
                    Color.Transparent,
                    tintAccent.copy(alpha = if (colors.isDark) 0.09f else 0.07f)
                )
            )
        } else {
            Brush.verticalGradient(
                0.0f to Color.White.copy(alpha = if (colors.isDark) 0.09f else 0.34f),
                0.38f to Color.White.copy(alpha = if (colors.isDark) 0.02f else 0.06f),
                1.0f to Color.Transparent
            )
        }
    }

    val rimBrush = remember(colors, tintAccent, enablePrism) {
        if (enablePrism) {
            Brush.verticalGradient(
                listOf(
                    if (colors.isDark) Color.White.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.92f),
                    tintAccent.copy(alpha = if (colors.isDark) 0.18f else 0.14f),
                    colors.prismCool.copy(alpha = if (colors.isDark) 0.14f else 0.12f)
                )
            )
        } else {
            Brush.verticalGradient(
                listOf(
                    if (colors.isDark) Color.White.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.88f),
                    if (colors.isDark) Color.White.copy(alpha = 0.08f) else colors.paperDeep.copy(alpha = 0.42f)
                )
            )
        }
    }

    val hazeMod = if (hazeState != null) {
        Modifier.hazeEffect(
            state = hazeState,
            style = HazeStyle(
                backgroundColor = colors.paper,
                tint = HazeTint(baseFill),
                blurRadius = blurRadius,
                noiseFactor = 0.015f
            )
        )
    } else {
        Modifier.background(baseFill)
    }

    val ambientShadow = if (enablePrism) {
        tintAccent.copy(alpha = if (colors.isDark) 0.24f else 0.11f)
    } else {
        colors.ink.copy(alpha = if (colors.isDark) 0.32f else 0.07f)
    }

    Box(
        modifier = modifier
            .shadow(
                elevation = elevation,
                shape = shape,
                ambientColor = ambientShadow,
                spotColor = colors.ink.copy(alpha = if (colors.isDark) 0.40f else 0.10f)
            )
            .clip(shape)
            .then(hazeMod)
            .background(sheenBrush)
            .drawWithContent {
                drawContent()
                val w = size.width
                val h = size.height
                if (enablePrism && w > 1f && h > 1f) {
                    val diag = max(w, h)
                    // 全容器连续顶部柔光（绝不截断矩形边界，零横切线）
                    drawRect(
                        brush = Brush.radialGradient(
                            0.0f to Color.White.copy(alpha = if (colors.isDark) 0.12f else 0.42f),
                            0.45f to Color.White.copy(alpha = if (colors.isDark) 0.03f else 0.12f),
                            1.0f to Color.Transparent,
                            center = Offset(w * 0.26f, 0f),
                            radius = diag * 0.82f
                        )
                    )
                    // 全容器连续底部棱镜焦散微光（平滑淡出至透明，零分界割裂）
                    drawRect(
                        brush = Brush.radialGradient(
                            0.0f to tintAccent.copy(alpha = if (colors.isDark) 0.16f else 0.11f),
                            0.48f to colors.prismCool.copy(alpha = if (colors.isDark) 0.06f else 0.045f),
                            1.0f to Color.Transparent,
                            center = Offset(w * 0.78f, h),
                            radius = diag * 0.72f
                        )
                    )
                }
                // 唯一一层严格贴合 shape 的光学渐变描边
                val outline = shape.createOutline(size, layoutDirection, this)
                drawOutline(
                    outline = outline,
                    brush = rimBrush,
                    style = Stroke(width = 0.85.dp.toPx())
                )
            },
        content = content
    )
}
