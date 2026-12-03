package com.suji.notes.ui.home

import android.graphics.Bitmap
import androidx.compose.ui.graphics.Color
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.TagPigments
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 1:1 复刻 v3.2.2 `NoteCardWall.tsx` 封面元信息缓存与 12×12 棱镜主色采样引擎：
 * - 首帧锁定已缓存封面宽高比（1.05..2.2），彻底消灭切回瀑布流顶端跳动换位；
 * - 离屏缩放至 12×12 按色度加权提取封面真实主色，跳过纯黑/纯白底像素；
 * - 实时随浅色/暗夜及莫奈色盘经 `MonetEngine.harmonizeGlassTint` 温润规整折射光。
 */
object CoverMetaCache {

    private const val MAX_ENTRIES = 200
    const val DEFAULT_ASPECT = 4f / 3f

    private val lock = Any()

    private val aspectMap = object : LinkedHashMap<String, Float>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Float>?): Boolean =
            size > MAX_ENTRIES
    }

    private val rawRgbMap = object : LinkedHashMap<String, IntArray>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, IntArray>?): Boolean =
            size > MAX_ENTRIES
    }

    fun getAspect(key: String): Float? = synchronized(lock) { aspectMap[key] }

    fun putAspect(key: String, width: Int, height: Int): Float {
        if (width <= 0 || height <= 0) return DEFAULT_ASPECT
        val clamped = (width.toFloat() / height.toFloat()).coerceIn(1.05f, 2.2f)
        synchronized(lock) { aspectMap[key] = clamped }
        return clamped
    }

    fun getRawRgb(key: String): IntArray? = synchronized(lock) { rawRgbMap[key] }

    fun putRawRgb(key: String, rgb: IntArray) {
        if (rgb.size < 3) return
        synchronized(lock) { rawRgbMap[key] = rgb }
    }

    /**
     * 12×12 色度加权采样（必须在后台线程调用），1:1 对齐 `sampleImageRawRgb`。
     */
    fun sampleBitmapDominantRgb(bitmap: Bitmap, cacheKey: String): IntArray? {
        getRawRgb(cacheKey)?.let { return it }
        return runCatching {
            val safeBmp = if (bitmap.config == Bitmap.Config.HARDWARE) {
                bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: return null
            } else {
                bitmap
            }
            val scaled = Bitmap.createScaledBitmap(safeBmp, 12, 12, true)
            try {
                val pixels = IntArray(144)
                scaled.getPixels(pixels, 0, 12, 0, 0, 12, 12)
                var rSum = 0.0
                var gSum = 0.0
                var bSum = 0.0
                var weightSum = 0.0
                for (argb in pixels) {
                    val a = (argb ushr 24) and 0xFF
                    if (a < 128) continue
                    val r = (argb ushr 16) and 0xFF
                    val g = (argb ushr 8) and 0xFF
                    val b = argb and 0xFF
                    val mx = max(r, max(g, b))
                    val mn = min(r, min(g, b))
                    if (mx < 24 || mn > 236) continue
                    val chroma = mx - mn
                    val w = 1.0 + (chroma / 255.0) * 4.0
                    rSum += r * w
                    gSum += g * w
                    bSum += b * w
                    weightSum += w
                }
                if (weightSum <= 0.0) return null
                val rgb = intArrayOf(
                    (rSum / weightSum).roundToInt().coerceIn(0, 255),
                    (gSum / weightSum).roundToInt().coerceIn(0, 255),
                    (bSum / weightSum).roundToInt().coerceIn(0, 255)
                )
                putRawRgb(cacheKey, rgb)
                rgb
            } finally {
                if (scaled !== safeBmp) scaled.recycle()
                if (safeBmp !== bitmap) safeBmp.recycle()
            }
        }.getOrNull()
    }

    /**
     * 1:1 对齐 v3.1.1/v3.2.2 全覆盖棱镜折射优先级：
     * 1. 未防窥且有封面主色 → 封面主色规整折射；
     * 2. 否则若有印签 → 首枚东方矿物印签色规整折射；
     * 3. 否则纯文字卡 → 按 noteId 稳定哈希对当前主题主色做 ±18° 微偏移棱镜折射。
     */
    fun resolveCardPrismTint(
        note: NoteMetadata,
        coverRgb: IntArray?,
        accentHex: String,
        isDark: Boolean
    ): Color {
        if (!note.isMasked && coverRgb != null && coverRgb.size >= 3) {
            return MonetEngine.harmonizeGlassTint(
                Color(coverRgb[0], coverRgb[1], coverRgb[2]),
                isDark
            )
        }
        val firstTag = note.tags.firstOrNull { it.isNotBlank() }
        if (firstTag != null) {
            val pigmentColor = TagPigments.forTag(firstTag).color(isDark)
            return MonetEngine.harmonizeGlassTint(pigmentColor, isDark)
        }
        return MonetEngine.deriveCardPrismColor(note.id, accentHex, isDark)
    }

    fun clearForTest() {
        synchronized(lock) {
            aspectMap.clear()
            rawRgbMap.clear()
        }
    }
}
