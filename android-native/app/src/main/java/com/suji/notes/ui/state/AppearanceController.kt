package com.suji.notes.ui.state

import android.app.Application
import android.content.res.Configuration
import com.suji.notes.core.AppConfig
import com.suji.notes.core.FontChoice
import com.suji.notes.core.SujiLocaleManager
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.resolvePaperThemeForMode
import com.suji.notes.ui.theme.resolveSujiColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 外观、莫奈壁纸取色、三语及悬浮球调色同步控制器（从 AppSessionViewModel 抽离以守住单文件 ≤ 450 行红线）。
 */
class AppearanceController(
    private val app: Application,
    private val scope: CoroutineScope,
    private val repo: SujiRepository,
    private val sessionFlow: MutableStateFlow<AppSessionState>,
    private val persistConfig: ((AppConfig) -> AppConfig) -> Unit
) {

    fun isSystemDarkNow(): Boolean {
        val uiMode = app.resources.configuration.uiMode
        return (uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }

    fun setPaperTheme(paperId: String) {
        repo.setPaperThemeId(paperId)
        sessionFlow.update { it.copy(paperThemeId = paperId) }
        persistConfig { it.copy(paperTheme = paperId) }
        syncFloatingThemePalette()
    }

    fun setThemeMode(mode: String) {
        val nextPaper = resolvePaperThemeForMode(mode, sessionFlow.value.paperThemeId, isSystemDarkNow())
        repo.setThemeMode(mode)
        repo.setPaperThemeId(nextPaper)
        sessionFlow.update { it.copy(themeMode = mode, paperThemeId = nextPaper) }
        persistConfig { it.copy(theme = mode, paperTheme = nextPaper) }
        syncFloatingThemePalette()
    }

    fun setPaperTexture(texture: String) {
        repo.setPaperTexture(texture)
        sessionFlow.update { it.copy(paperTexture = texture) }
        persistConfig { it.copy(paperTexture = texture) }
    }

    fun setLiquidGlassCards(enabled: Boolean) {
        repo.setLiquidGlassCards(enabled)
        sessionFlow.update { it.copy(liquidGlassCards = enabled) }
        persistConfig { it.copy(liquidGlassCards = enabled) }
    }

    fun setShowVaultTopbarButton(show: Boolean) {
        repo.setShowVaultTopbarButton(show)
        sessionFlow.update { it.copy(showVaultTopbarButton = show) }
        persistConfig { it.copy(showVaultTopbarButton = show) }
    }

    fun setDefaultNoteKind(kind: String) {
        val clean = if (kind == "plain") "plain" else "markdown"
        repo.setDefaultNoteKind(clean)
        sessionFlow.update { it.copy(defaultNoteKind = clean) }
        persistConfig { it.copy(defaultNoteKind = clean) }
    }

    fun setManualMonetSeed(hex: String) {
        repo.setManualMonetSeedHex(hex)
        sessionFlow.update { it.copy(monetSeedHex = hex, isManualMonetSeed = true) }
        syncFloatingThemePalette()
    }

    fun resetMonetToWallpaper(onDone: ((String) -> Unit)? = null) {
        repo.setManualMonetSeedHex(null)
        scope.launch {
            val extracted = withContext(Dispatchers.IO) {
                MonetEngine.extractSystemWallpaperSeedHex(app)
            } ?: MonetEngine.DEFAULT_SEED_HEX
            repo.setCachedWallpaperSeedHex(extracted)
            sessionFlow.update { it.copy(monetSeedHex = extracted, isManualMonetSeed = false) }
            syncFloatingThemePalette()
            onDone?.invoke(extracted)
        }
    }

    fun refreshMonetWallpaperIfAuto() {
        if (sessionFlow.value.isManualMonetSeed) return
        scope.launch {
            val extracted = withContext(Dispatchers.IO) {
                MonetEngine.extractSystemWallpaperSeedHex(app)
            } ?: return@launch
            repo.setCachedWallpaperSeedHex(extracted)
            sessionFlow.update { it.copy(monetSeedHex = extracted) }
            syncFloatingThemePalette()
        }
    }

    fun setLocale(localeTag: String) {
        val normalized = SujiLocaleManager.normalizeTag(localeTag)
        repo.setLocale(normalized)
        sessionFlow.update { it.copy(locale = normalized) }
        persistConfig { it.copy(locale = normalized) }
    }

    fun setFontChoice(choice: FontChoice) {
        repo.setFontChoice(choice)
        sessionFlow.update { it.copy(fontChoice = choice) }
    }

    fun syncFloatingThemePalette() {
        val s = sessionFlow.value
        val colors = resolveSujiColors(
            paperThemeId = s.paperThemeId,
            themeMode = s.themeMode,
            systemDark = isSystemDarkNow(),
            monetSeedHex = s.monetSeedHex,
            paperTexture = s.paperTexture,
            liquidGlass = s.liquidGlassCards
        )
        repo.syncFloatingTheme(
            paper = colors.paperHex,
            paperWarm = colors.paperWarmHex,
            paperDeep = colors.paperDeepHex,
            ink = colors.inkHex,
            inkSoft = colors.inkSoftHex,
            accent = colors.accentHex,
            accentMist = colors.accentMistHex,
            isDark = colors.isDark
        )
    }
}
