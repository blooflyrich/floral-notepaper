package com.suji.notes.ui.design

import android.graphics.BitmapFactory
import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.crossfade
import com.suji.notes.ui.theme.LocalSujiColors
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 全局自定义背景图视觉规格（1:1 对齐 `v3.2.2 BackgroundLayer.tsx` 与 `AppConfig` 字段）。
 */
@Immutable
data class SujiBackgroundSpec(
    val imagePath: String = "",
    val displayName: String = "",
    val fit: String = "cover",
    val dim: Float = 0.25f,
    val blur: Float = 0f,
    val scale: Float = 1f,
    val positionX: Float = 50f,
    val positionY: Float = 50f
) {
    val hasImage: Boolean get() = imagePath.isNotBlank()
}

val LocalSujiBackground = staticCompositionLocalOf { SujiBackgroundSpec() }

/**
 * 1:1 复刻 `v3.2.2` 手工宣纸底纹与自定义背景图层（独立于内容层，作为兄弟 `bgHazeState` 的实时采样源）：
 * - 自定义背景支持填充 / 完整 / 平铺、遮罩透明度、缩放、横纵定位与 Android 12+ GPU 实时模糊；
 * - 液态玻璃卡片与浮窗可自然透出底层宣纸细纹或自定义壁纸。
 */
@Composable
fun PaperBackgroundLayer(
    bgHazeState: HazeState? = null,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val bg = LocalSujiBackground.current
    val bgFile = remember(bg.imagePath) {
        bg.imagePath.trim().takeIf { it.isNotEmpty() }?.let(::File)?.takeIf { it.exists() && it.length() > 0L }
    }
    val baseMod = modifier
        .fillMaxSize()
        .background(colors.paper)
        .let { if (bgHazeState != null) it.hazeSource(bgHazeState) else it }

    Box(modifier = baseMod.clipToBounds()) {
        if (bgFile != null) {
            CustomBackgroundImageLayer(file = bgFile, spec = bg)
            val dimAlpha = bg.dim.coerceIn(0f, 1f)
            if (dimAlpha > 0.005f) {
                Box(modifier = Modifier.fillMaxSize().background(colors.paper.copy(alpha = dimAlpha)))
            }
        }
        PaperTextureOverlay(
            texture = colors.paperTexture,
            isDark = colors.isDark,
            modifier = if (bgFile != null) Modifier.alpha(0.45f) else Modifier
        )
    }
}

@Composable
private fun CustomBackgroundImageLayer(
    file: File,
    spec: SujiBackgroundSpec
) {
    val context = LocalContext.current
    val hx = (spec.positionX / 100f).coerceIn(0f, 1f)
    val hy = (spec.positionY / 100f).coerceIn(0f, 1f)
    val safeScale = spec.scale.coerceIn(0.5f, 2f)
    val safeBlur = spec.blur.coerceIn(0f, 20f)
    val blurMod = if (safeBlur > 0.25f && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Modifier.blur(safeBlur.dp)
    } else {
        Modifier
    }
    val transformMod = Modifier
        .fillMaxSize()
        .graphicsLayer {
            scaleX = safeScale
            scaleY = safeScale
            transformOrigin = TransformOrigin(hx, hy)
        }
        .then(blurMod)

    if (spec.fit == "repeat") {
        var tiledBitmap by remember(file.absolutePath) { mutableStateOf<ImageBitmap?>(null) }
        LaunchedEffect(file.absolutePath, file.lastModified()) {
            tiledBitmap = withContext(Dispatchers.IO) {
                runCatching { decodeDownsampledForTile(file) }.getOrNull()
            }
        }
        val bmp = tiledBitmap
        if (bmp != null) {
            Box(
                modifier = transformMod.drawWithCache {
                    val brush = ShaderBrush(ImageShader(bmp, TileMode.Repeated, TileMode.Repeated))
                    onDrawBehind { drawRect(brush = brush) }
                }
            )
        }
        return
    }

    val request = remember(file.absolutePath, file.lastModified()) {
        ImageRequest.Builder(context)
            .data(file)
            .crossfade(160)
            .build()
    }
    AsyncImage(
        model = request,
        contentDescription = null,
        contentScale = if (spec.fit == "contain") ContentScale.Fit else ContentScale.Crop,
        alignment = BiasAlignment(hx * 2f - 1f, hy * 2f - 1f),
        modifier = transformMod
    )
}

private fun decodeDownsampledForTile(file: File): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (bounds.outWidth / sample > 1024 || bounds.outHeight / sample > 1024) {
        sample *= 2
    }
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeFile(file.absolutePath, opts)?.asImageBitmap()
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
