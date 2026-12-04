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
import androidx.compose.ui.draw.drawWithCache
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

/**
 * 为 `enablePrism = true` 液态玻璃卡片构造零逐帧分配的 `drawWithCache` 光学渲染器：
 * - `drawContent()` 之前：单层 156° 高通透水晶渐变（中段仅 12% 白度，让宣纸细纹清晰透出）+ 右下/左下双色琉璃折射池；
 * - `drawContent()` 之后：仅沿轮廓极窄边缘绘制上/左厚玻璃倒角、柔和水光底唇与 360° 亮白菲涅尔玻璃棱边。
 */
private fun Modifier.prismCrystalGlassOverlay(
    shape: Shape,
    colors: SujiColors,
    tintAccent: Color
): Modifier = drawWithCache {
    val w = size.width
    val h = size.height
    if (w <= 1f || h <= 1f) {
        return@drawWithCache onDrawWithContent { drawContent() }
    }
    val diag = max(w, h)
    val shortSide = min(w, h)
    val isDark = colors.isDark

    val crystalBase = Brush.linearGradient(
        0.00f to if (isDark) Color.White.copy(alpha = 0.12f) else Color.White.copy(alpha = 0.34f),
        0.44f to if (isDark) Color.White.copy(alpha = 0.03f) else Color.White.copy(alpha = 0.11f),
        0.78f to tintAccent.copy(alpha = if (isDark) 0.06f else 0.045f),
        1.00f to tintAccent.copy(alpha = if (isDark) 0.14f else 0.10f),
        start = Offset(0f, 0f),
        end = Offset(w * 0.42f, h)
    )
    val topSheen = Brush.radialGradient(
        0.0f to Color.White.copy(alpha = if (isDark) 0.14f else 0.26f),
        0.45f to Color.White.copy(alpha = if (isDark) 0.04f else 0.07f),
        0.75f to Color.Transparent,
        center = Offset(w * 0.24f, -h * 0.06f),
        radius = shortSide * 0.70f
    )
    val warmBreath = Brush.radialGradient(
        0.0f to colors.prismWarm.copy(alpha = if (isDark) 0.12f else 0.08f),
        0.70f to Color.Transparent,
        center = Offset(w * 0.88f, h * 0.04f),
        radius = shortSide * 0.56f
    )
    val primaryPool = Brush.radialGradient(
        0.0f to tintAccent.copy(alpha = if (isDark) 0.26f else 0.21f),
        0.48f to tintAccent.copy(alpha = if (isDark) 0.09f else 0.08f),
        0.78f to Color.Transparent,
        center = Offset(w * 0.78f, h * 1.04f),
        radius = diag * 0.68f
    )
    val coolPool = Brush.radialGradient(
        0.0f to colors.prismCool.copy(alpha = if (isDark) 0.18f else 0.13f),
        0.48f to colors.prismCool.copy(alpha = if (isDark) 0.05f else 0.04f),
        0.75f to Color.Transparent,
        center = Offset(w * 0.16f, h * 1.03f),
        radius = diag * 0.54f
    )

    val topLipPx = 3.5.dp.toPx().coerceAtMost(h * 0.20f)
    val leftLipPx = 2.5.dp.toPx().coerceAtMost(w * 0.12f)
    val bottomLipPx = 9.dp.toPx().coerceAtMost(h * 0.28f)
    val topLip = Brush.verticalGradient(
        0.0f to Color.White.copy(alpha = if (isDark) 0.24f else 0.78f),
        1.0f to Color.Transparent,
        startY = 0f,
        endY = topLipPx
    )
    val leftLip = Brush.horizontalGradient(
        0.0f to Color.White.copy(alpha = if (isDark) 0.12f else 0.44f),
        1.0f to Color.Transparent,
        startX = 0f,
        endX = leftLipPx
    )
    val bottomLip = Brush.verticalGradient(
        0.0f to Color.Transparent,
        0.60f to tintAccent.copy(alpha = if (isDark) 0.06f else 0.04f),
        1.0f to tintAccent.copy(alpha = if (isDark) 0.16f else 0.11f),
        startY = h - bottomLipPx,
        endY = h
    )
    val rimBrush = Brush.verticalGradient(
        0.00f to Color.White.copy(alpha = if (isDark) 0.28f else 0.96f),
        0.52f to Color.White.copy(alpha = if (isDark) 0.14f else 0.78f),
        1.00f to Color.White.copy(alpha = if (isDark) 0.18f else 0.88f)
    )
    val outline = shape.createOutline(size, layoutDirection, this)
    val rimStroke = Stroke(width = 1.15.dp.toPx())

    onDrawWithContent {
        drawRect(brush = crystalBase)
        drawRect(brush = topSheen)
        drawRect(brush = warmBreath)
        drawRect(brush = primaryPool)
        drawRect(brush = coolPool)
        drawContent()
        drawRect(brush = topLip)
        drawRect(brush = leftLip)
        drawRect(brush = bottomLip)
        drawOutline(outline = outline, brush = rimBrush, style = rimStroke)
    }
}

/**
 * Apple Liquid Glass 连续光学玻璃容器（120fps `drawWithCache` 零逐帧分配，严格贴合任意 `shape`）：
 * - `enablePrism = true, blurRadius = 0.dp`（宣纸背景上的瀑布流/清单玻璃卡片）：跳过会抹平 6dp 宣纸细纹并拖慢滚帧的卡片级 GPU 模糊，直接以高通透晶体层（中段 89% 透明）透出背后宣纸纹路 + 双色底部琉璃折射 + 360° 亮白菲涅尔棱边 + HWUI 硬件解析悬空立体影；
 * - `enablePrism = false`（底栏胶囊、圆形麦克风、同步浮窗、2A 菜单、编辑页工具浮层）：匀净通透磨砂石英玻璃（走 `dockHaze` 实时模糊）。
 */
@Composable
fun SujiGlassSurface(
    modifier: Modifier = Modifier,
    hazeState: HazeState? = null,
    shape: Shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
    prismTint: Color? = null,
    enablePrism: Boolean = true,
    elevation: Dp = 6.dp,
    blurRadius: Dp = if (enablePrism) 0.dp else 20.dp,
    content: @Composable BoxScope.() -> Unit
) {
    val colors = LocalSujiColors.current
    val tintAccent = prismTint ?: colors.accent
    val useCrystalSeeThrough = enablePrism && blurRadius <= 0.dp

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

    // 纯 HWUI 硬件解析阴影（零 BlurMaskFilter / 零 clipOutPath 模板开销，120Hz 滚动零掉帧）；
    // 卡片态调高 ambient/spot 色彩权重，使浅宣纸上自然浮现「悬空柔影 + 彩色折射光晕」
    val effectiveElevation = if (enablePrism) (elevation + 3.dp) else elevation
    val ambientShadow = if (enablePrism) {
        tintAccent.copy(alpha = if (colors.isDark) 0.78f else 0.85f)
    } else {
        colors.ink.copy(alpha = if (colors.isDark) 0.36f else 0.10f)
    }
    val spotShadow = if (enablePrism) {
        if (colors.isDark) Color.Black.copy(alpha = 0.85f) else Color(0xFF14201C).copy(alpha = 0.36f)
    } else {
        colors.ink.copy(alpha = if (colors.isDark) 0.44f else 0.14f)
    }

    val hazeMod = when {
        useCrystalSeeThrough -> Modifier
        hazeState != null -> Modifier.hazeEffect(
            state = hazeState,
            style = HazeStyle(
                backgroundColor = colors.paper,
                tint = HazeTint(hazeTintColor),
                blurRadius = blurRadius,
                noiseFactor = if (enablePrism) 0.008f else 0.015f
            )
        )
        else -> Modifier.background(hazeTintColor)
    }

    val overlayMod = if (enablePrism) {
        Modifier.prismCrystalGlassOverlay(shape = shape, colors = colors, tintAccent = tintAccent)
    } else {
        Modifier
            .background(frostedSheen)
            .drawWithCache {
                val outline = shape.createOutline(size, layoutDirection, this)
                val stroke = Stroke(width = 0.85.dp.toPx())
                onDrawWithContent {
                    drawContent()
                    drawOutline(outline = outline, brush = frostedRim, style = stroke)
                }
            }
    }

    Box(
        modifier = modifier
            .shadow(
                elevation = effectiveElevation,
                shape = shape,
                clip = false,
                ambientColor = ambientShadow,
                spotColor = spotShadow
            )
            .clip(shape)
            .then(hazeMod)
            .then(overlayMod),
        content = content
    )
}
