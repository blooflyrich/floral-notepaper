package com.suji.notes.ui.theme

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.suji.notes.core.FontChoice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

@Immutable
data class PaperThemePreset(
    val id: String,
    val name: String,
    val subtitle: String,
    val isDark: Boolean,
    val dynamic: Boolean = false,
    val paperHex: String,
    val paperWarmHex: String,
    val paperDeepHex: String,
    val inkHex: String,
    val inkSoftHex: String,
    val inkFaintHex: String,
    val inkGhostHex: String,
    val accentHex: String,
    val accentLightHex: String,
    val accentMistHex: String,
    val accentGlowHex: String,
    val stoneHex: String,
    val cloudHex: String
)

/**
 * 1:1 复刻 v3.2.2 `src/App.css` 全部 5 款东方静态纸张与动态莫奈色盘。
 */
val PAPER_THEME_PRESETS: List<PaperThemePreset> = listOf(
    PaperThemePreset(
        id = "xuan", name = "宣纸", subtitle = "暖白竹青", isDark = false,
        paperHex = "#f6f3ec", paperWarmHex = "#f0ebe0", paperDeepHex = "#e8e1d3",
        inkHex = "#1a1a18", inkSoftHex = "#3d3d38", inkFaintHex = "#8a8a80", inkGhostHex = "#b8b8ae",
        accentHex = "#2d5a3d", accentLightHex = "#3a7a52", accentMistHex = "#e8f0eb", accentGlowHex = "#d4e8da",
        stoneHex = "#6b6b62", cloudHex = "#ffffff"
    ),
    PaperThemePreset(
        id = "frost", name = "霜白", subtitle = "天青月白", isDark = false,
        paperHex = "#f6f8fb", paperWarmHex = "#edf1f7", paperDeepHex = "#dde4ee",
        inkHex = "#18202b", inkSoftHex = "#394452", inkFaintHex = "#7d8999", inkGhostHex = "#adb6c4",
        accentHex = "#2b5b7a", accentLightHex = "#3b7499", accentMistHex = "#e4eef5", accentGlowHex = "#d2e4f0",
        stoneHex = "#647182", cloudHex = "#ffffff"
    ),
    PaperThemePreset(
        id = "bamboo-mist", name = "竹露", subtitle = "浅青护眼", isDark = false,
        paperHex = "#eef4ef", paperWarmHex = "#e3ede5", paperDeepHex = "#cfe0d3",
        inkHex = "#1a241d", inkSoftHex = "#384a3d", inkFaintHex = "#748879", inkGhostHex = "#a4b6a8",
        accentHex = "#24593c", accentLightHex = "#31734f", accentMistHex = "#dcebe0", accentGlowHex = "#c8e0cf",
        stoneHex = "#5c7061", cloudHex = "#f8fcf9"
    ),
    PaperThemePreset(
        id = "parchment-dark", name = "暖羊皮", subtitle = "夜读暖暗", isDark = true,
        paperHex = "#25211c", paperWarmHex = "#302b24", paperDeepHex = "#423b32",
        inkHex = "#ece5d8", inkSoftHex = "#c2b9aa", inkFaintHex = "#9a9184", inkGhostHex = "#756d62",
        accentHex = "#68b584", accentLightHex = "#7cc998", accentMistHex = "#223328", accentGlowHex = "#2b4233",
        stoneHex = "#8f8679", cloudHex = "#1e1b17"
    ),
    PaperThemePreset(
        id = "pine-ink", name = "松烟墨", subtitle = "深邃暗黑", isDark = true,
        paperHex = "#191b1d", paperWarmHex = "#222528", paperDeepHex = "#32363b",
        inkHex = "#e5e7eb", inkSoftHex = "#b4b9c0", inkFaintHex = "#888f99", inkGhostHex = "#646b75",
        accentHex = "#4faa70", accentLightHex = "#62c285", accentMistHex = "#192c21", accentGlowHex = "#213a2b",
        stoneHex = "#838a94", cloudHex = "#131517"
    ),
    PaperThemePreset(
        id = "monet", name = "莫奈", subtitle = "随壁纸日夜", isDark = false, dynamic = true,
        paperHex = "#f4f5f2", paperWarmHex = "#eaece7", paperDeepHex = "#dce0d8",
        inkHex = "#1a1c19", inkSoftHex = "#3d423c", inkFaintHex = "#7d827b", inkGhostHex = "#adb2aa",
        accentHex = "#2d5a3d", accentLightHex = "#3a7a52", accentMistHex = "#e5ede7", accentGlowHex = "#d2e5d7",
        stoneHex = "#666b64", cloudHex = "#fcfdfb"
    )
)

fun resolvePaperThemeForMode(themeMode: String, currentPaperId: String, systemDark: Boolean): String {
    if (currentPaperId == "monet") return "monet"
    val wantDark = when (themeMode) {
        "dark" -> true
        "light" -> false
        else -> systemDark
    }
    val preset = PAPER_THEME_PRESETS.firstOrNull { it.id == currentPaperId }
        ?: PAPER_THEME_PRESETS.first()
    return when {
        preset.isDark == wantDark -> preset.id
        wantDark -> "pine-ink"
        else -> "xuan"
    }
}

@Immutable
data class SujiColors(
    val paperThemeId: String,
    val isDark: Boolean,
    val paperTexture: String,
    val liquidGlass: Boolean,
    val paper: Color,
    val paperWarm: Color,
    val paperDeep: Color,
    val ink: Color,
    val inkSoft: Color,
    val inkFaint: Color,
    val inkGhost: Color,
    val accent: Color,
    val accentLight: Color,
    val accentMist: Color,
    val accentGlow: Color,
    val stone: Color,
    val cloud: Color,
    val prismWarm: Color,
    val prismCool: Color,
    val danger: Color,
    val paperHex: String,
    val paperWarmHex: String,
    val paperDeepHex: String,
    val inkHex: String,
    val inkSoftHex: String,
    val accentHex: String,
    val accentMistHex: String
) {
    val cardSurface: Color
        get() = if (isDark) lerp(paperWarm, Color.White, 0.08f) else cloud

    val onAccent: Color
        get() = if (isDark) cloud else Color.White
}

fun resolveSujiColors(
    paperThemeId: String,
    themeMode: String,
    systemDark: Boolean,
    monetSeedHex: String,
    paperTexture: String,
    liquidGlass: Boolean
): SujiColors {
    val wantDark = when (themeMode) {
        "dark" -> true
        "light" -> false
        else -> systemDark
    }

    if (paperThemeId == "monet") {
        val p = MonetEngine.buildPalette(monetSeedHex, wantDark)
        return SujiColors(
            paperThemeId = "monet",
            isDark = wantDark,
            paperTexture = paperTexture,
            liquidGlass = liquidGlass,
            paper = p.paper,
            paperWarm = p.paperWarm,
            paperDeep = p.paperDeep,
            ink = p.ink,
            inkSoft = p.inkSoft,
            inkFaint = p.inkFaint,
            inkGhost = p.inkGhost,
            accent = p.accent,
            accentLight = p.accentLight,
            accentMist = p.accentMist,
            accentGlow = p.accentGlow,
            stone = p.stone,
            cloud = p.cloud,
            prismWarm = p.prismWarm,
            prismCool = p.prismCool,
            danger = if (wantDark) Color(0xFFE57373) else Color(0xFFC0392B),
            paperHex = p.paperHex,
            paperWarmHex = p.paperWarmHex,
            paperDeepHex = p.paperDeepHex,
            inkHex = p.inkHex,
            inkSoftHex = p.inkSoftHex,
            accentHex = p.accentHex,
            accentMistHex = p.accentMistHex
        )
    }

    val effectiveId = resolvePaperThemeForMode(themeMode, paperThemeId, systemDark)
    val effective = PAPER_THEME_PRESETS.firstOrNull { it.id == effectiveId }
        ?: PAPER_THEME_PRESETS.first()

    val (ar, ag, ab) = MonetEngine.parseHexRgb(effective.accentHex)
    val (ah, aSat, aLight) = MonetEngine.rgbToHsl(ar, ag, ab)
    val isDark = effective.isDark
    val prismWarm = MonetEngine.hslToColor((ah + 28f) % 360f, (aSat + 8f).coerceAtMost(56f), if (isDark) 62f else 50f)
    val prismCool = MonetEngine.hslToColor((ah + 332f) % 360f, (aSat + 8f).coerceAtMost(56f), if (isDark) 60f else (aLight + 6f).coerceAtLeast(44f))

    return SujiColors(
        paperThemeId = effective.id,
        isDark = isDark,
        paperTexture = paperTexture,
        liquidGlass = liquidGlass,
        paper = MonetEngine.hexToColor(effective.paperHex),
        paperWarm = MonetEngine.hexToColor(effective.paperWarmHex),
        paperDeep = MonetEngine.hexToColor(effective.paperDeepHex),
        ink = MonetEngine.hexToColor(effective.inkHex),
        inkSoft = MonetEngine.hexToColor(effective.inkSoftHex),
        inkFaint = MonetEngine.hexToColor(effective.inkFaintHex),
        inkGhost = MonetEngine.hexToColor(effective.inkGhostHex),
        accent = MonetEngine.hexToColor(effective.accentHex),
        accentLight = MonetEngine.hexToColor(effective.accentLightHex),
        accentMist = MonetEngine.hexToColor(effective.accentMistHex),
        accentGlow = MonetEngine.hexToColor(effective.accentGlowHex),
        stone = MonetEngine.hexToColor(effective.stoneHex),
        cloud = MonetEngine.hexToColor(effective.cloudHex),
        prismWarm = prismWarm,
        prismCool = prismCool,
        danger = if (isDark) Color(0xFFE57373) else Color(0xFFC0392B),
        paperHex = effective.paperHex,
        paperWarmHex = effective.paperWarmHex,
        paperDeepHex = effective.paperDeepHex,
        inkHex = effective.inkHex,
        inkSoftHex = effective.inkSoftHex,
        accentHex = effective.accentHex,
        accentMistHex = effective.accentMistHex
    )
}

object SujiFontManager {
    private const val HARMONY_ASSET_PATH = "fonts/HarmonyOS_Sans_SC.ttf"
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val _harmonyFont = MutableStateFlow<FontFamily?>(null)
    val harmonyFont: StateFlow<FontFamily?> = _harmonyFont.asStateFlow()

    @Volatile
    private var cachedHarmonyTypeface: Typeface? = null

    /**
     * 解锁 HarmonyOS_Sans_SC.ttf 可变字体（fvar `wght` 轴）完整 4 档字重（400/500/600/700），
     * 彻底修复单 Typeface 包装导致标题 SemiBold/Bold 塌成 400 细体的问题。
     */
    @OptIn(ExperimentalTextApi::class)
    private fun buildHarmonyFontFamily(context: Context, fallbackTf: Typeface): FontFamily {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val assets = context.applicationContext.assets
            return runCatching {
                FontFamily(
                    Font(
                        path = HARMONY_ASSET_PATH,
                        assetManager = assets,
                        weight = FontWeight.Normal,
                        variationSettings = FontVariation.Settings(FontVariation.weight(400))
                    ),
                    Font(
                        path = HARMONY_ASSET_PATH,
                        assetManager = assets,
                        weight = FontWeight.Medium,
                        variationSettings = FontVariation.Settings(FontVariation.weight(500))
                    ),
                    Font(
                        path = HARMONY_ASSET_PATH,
                        assetManager = assets,
                        weight = FontWeight.SemiBold,
                        variationSettings = FontVariation.Settings(FontVariation.weight(600))
                    ),
                    Font(
                        path = HARMONY_ASSET_PATH,
                        assetManager = assets,
                        weight = FontWeight.Bold,
                        variationSettings = FontVariation.Settings(FontVariation.weight(700))
                    )
                )
            }.getOrElse { FontFamily(fallbackTf) }
        }
        return FontFamily(fallbackTf)
    }

    fun prewarmAsync(context: Context) {
        if (cachedHarmonyTypeface != null) return
        val appCtx = context.applicationContext
        scope.launch {
            runCatching {
                val tf = Typeface.createFromAsset(appCtx.assets, HARMONY_ASSET_PATH)
                cachedHarmonyTypeface = tf
                _harmonyFont.value = buildHarmonyFontFamily(appCtx, tf)
            }
        }
    }

    fun getOrLoadHarmonyTypeface(context: Context): Typeface {
        cachedHarmonyTypeface?.let { return it }
        return runCatching {
            val appCtx = context.applicationContext
            val tf = Typeface.createFromAsset(appCtx.assets, HARMONY_ASSET_PATH)
            cachedHarmonyTypeface = tf
            _harmonyFont.value = buildHarmonyFontFamily(appCtx, tf)
            tf
        }.getOrElse { Typeface.SANS_SERIF }
    }

    fun resolve(choice: FontChoice, loadedHarmony: FontFamily?): FontFamily = when (choice) {
        FontChoice.HARMONY -> loadedHarmony ?: FontFamily.SansSerif
        FontChoice.SYSTEM -> FontFamily.Default
        FontChoice.SERIF -> FontFamily.Serif
    }
}

val LocalSujiColors = staticCompositionLocalOf {
    resolveSujiColors("xuan", "light", false, MonetEngine.DEFAULT_SEED_HEX, "subtle", false)
}

val LocalSujiFontFamily = staticCompositionLocalOf<FontFamily> { FontFamily.SansSerif }

@Composable
fun SujiTheme(
    paperThemeId: String,
    themeMode: String,
    monetSeedHex: String,
    paperTexture: String,
    liquidGlass: Boolean,
    fontChoice: FontChoice,
    content: @Composable () -> Unit
) {
    val systemDark = isSystemInDarkTheme()
    val colors = remember(paperThemeId, themeMode, systemDark, monetSeedHex, paperTexture, liquidGlass) {
        resolveSujiColors(paperThemeId, themeMode, systemDark, monetSeedHex, paperTexture, liquidGlass)
    }

    val loadedHarmony by SujiFontManager.harmonyFont.collectAsState()
    val fontFamily = remember(fontChoice, loadedHarmony) {
        SujiFontManager.resolve(fontChoice, loadedHarmony)
    }

    val typography = remember(fontFamily) {
        Typography(
            headlineLarge = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.SemiBold, fontSize = 24.sp, lineHeight = 32.sp),
            headlineMedium = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, lineHeight = 28.sp),
            titleLarge = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 25.sp),
            titleMedium = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 22.sp),
            titleSmall = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
            bodyLarge = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Normal, fontSize = 16.sp, lineHeight = 26.sp),
            bodyMedium = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 22.sp),
            bodySmall = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Normal, fontSize = 12.sp, lineHeight = 18.sp),
            labelLarge = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
            labelMedium = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp),
            labelSmall = TextStyle(fontFamily = fontFamily, fontWeight = FontWeight.Normal, fontSize = 11.sp, lineHeight = 14.sp)
        )
    }

    val colorScheme = remember(colors) {
        if (colors.isDark) {
            darkColorScheme(
                primary = colors.accent,
                onPrimary = colors.onAccent,
                primaryContainer = colors.accentMist,
                onPrimaryContainer = colors.ink,
                secondary = colors.accentLight,
                background = colors.paper,
                onBackground = colors.ink,
                surface = colors.cardSurface,
                onSurface = colors.ink,
                surfaceVariant = colors.paperWarm,
                onSurfaceVariant = colors.inkSoft,
                outline = colors.paperDeep,
                error = colors.danger
            )
        } else {
            lightColorScheme(
                primary = colors.accent,
                onPrimary = colors.onAccent,
                primaryContainer = colors.accentMist,
                onPrimaryContainer = colors.ink,
                secondary = colors.accentLight,
                background = colors.paper,
                onBackground = colors.ink,
                surface = colors.cardSurface,
                onSurface = colors.ink,
                surfaceVariant = colors.paperWarm,
                onSurfaceVariant = colors.inkSoft,
                outline = colors.paperDeep,
                error = colors.danger
            )
        }
    }

    CompositionLocalProvider(
        LocalSujiColors provides colors,
        LocalSujiFontFamily provides fontFamily
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = typography,
            content = content
        )
    }
}
