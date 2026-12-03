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
import androidx.compose.ui.geometry.Size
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

/**
 * 1:1 复刻 `v3.2.2` 手工宣纸底纹层（独立于内容层，作为兄弟 `bgHazeState` 的实时采样源）：
 * - 彻底消灭旧版把卡片 `hazeEffect` 放在自身父级 `hazeSource` 内部的自引用缺陷；
 * - 液态玻璃卡片可直接透出背后的宣纸竹帘细纹与自定义壁纸。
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
 * 4 层光学凸面液态玻璃容器（Apple Liquid Glass，严格贴合任意 `shape`）：
 * - 修复旧版写死 `CornerRadius(22.dp)` 且叠画双层边框导致圆形/胶囊出现错位重影的缺陷；
 * - 通过 `shape.createOutline(...)` 绘制唯一一层精准渐变玻璃棱线，支持圆形、胶囊、16dp/22dp 卡片。
 */
@Composable
fun SujiGlassSurface(
    modifier: Modifier = Modifier,
    hazeState: HazeState? = null,
    shape: Shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
    prismTint: Color? = null,
    elevation: Dp = 6.dp,
    blurRadius: Dp = 18.dp,
    content: @Composable BoxScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val tintAccent = prismTint ?: colors.accent
    val baseFill = if (colors.isDark) {
        colors.paperWarm.copy(alpha = if (hazeState != null) 0.54f else 0.84f)
    } else {
        colors.cloud.copy(alpha = if (hazeState != null) 0.62f else 0.88f)
    }
    val topSpec = if (colors.isDark) Color.White.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.90f)
    val midSpec = tintAccent.copy(alpha = if (colors.isDark) 0.22f else 0.16f)
    val botSpec = colors.prismCool.copy(alpha = if (colors.isDark) 0.16f else 0.14f)

    val sheenBrush = remember(colors, tintAccent) {
        Brush.linearGradient(
            colors = listOf(
                if (colors.isDark) Color.White.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.42f),
                tintAccent.copy(alpha = if (colors.isDark) 0.06f else 0.07f),
                colors.prismCool.copy(alpha = if (colors.isDark) 0.06f else 0.05f)
            )
        )
    }
    val rimBrush = remember(topSpec, midSpec, botSpec) {
        Brush.verticalGradient(listOf(topSpec, midSpec, botSpec))
    }

    val hazeMod = if (hazeState != null) {
        Modifier.hazeEffect(
            state = hazeState,
            style = HazeStyle(
                backgroundColor = colors.paper,
                tint = HazeTint(baseFill),
                blurRadius = blurRadius,
                noiseFactor = 0.025f
            )
        )
    } else {
        Modifier.background(baseFill)
    }

    Box(
        modifier = modifier
            .shadow(
                elevation = elevation,
                shape = shape,
                ambientColor = tintAccent.copy(alpha = if (colors.isDark) 0.26f else 0.12f),
                spotColor = colors.ink.copy(alpha = if (colors.isDark) 0.40f else 0.12f)
            )
            .clip(shape)
            .then(hazeMod)
            .background(sheenBrush)
            .drawWithContent {
                drawContent()
                val w = size.width
                val h = size.height
                // 第一层：顶部柔和拱形镜面高光（clip 已由外层 shape 保证）
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            Color.White.copy(alpha = if (colors.isDark) 0.13f else 0.50f),
                            Color.Transparent
                        ),
                        center = Offset(w * 0.35f, 0f),
                        radius = (w * 0.65f).coerceAtLeast(1f)
                    ),
                    size = Size(w, (h * 0.36f).coerceAtMost(76.dp.toPx()))
                )
                // 第二层：底部双色棱镜焦散折射池
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            tintAccent.copy(alpha = if (colors.isDark) 0.15f else 0.12f),
                            colors.prismCool.copy(alpha = if (colors.isDark) 0.08f else 0.06f),
                            Color.Transparent
                        ),
                        center = Offset(w * 0.78f, h),
                        radius = (w * 0.72f).coerceAtLeast(1f)
                    ),
                    topLeft = Offset(0f, (h * 0.62f).coerceAtLeast(0f)),
                    size = Size(w, h * 0.38f)
                )
                // 第三层：唯一一层严格贴合 shape 的光学渐变描边（零双边框、零圆角错位）
                val outline = shape.createOutline(size, layoutDirection, this)
                drawOutline(
                    outline = outline,
                    brush = rimBrush,
                    style = Stroke(width = 0.9.dp.toPx())
                )
            },
        content = content
    )
}
