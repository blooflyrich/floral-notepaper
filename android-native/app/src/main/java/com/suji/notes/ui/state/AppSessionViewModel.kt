package com.suji.notes.ui.state

import android.app.Application
import android.content.res.Configuration
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.suji.notes.SujiApplication
import com.suji.notes.core.AppConfig
import com.suji.notes.core.CoreEvent
import com.suji.notes.core.FontChoice
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.SujiBridge
import com.suji.notes.core.SujiLocaleManager
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.theme.MonetEngine
import com.suji.notes.ui.theme.resolvePaperThemeForMode
import com.suji.notes.ui.theme.resolveSujiColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 顶层会话状态（轻量化、零巨石计算属性）：
 * 仅承载冷启动就绪态、外观/三语配置、导航路由、暗匣锁态与轻量 Toast。
 * 列表筛选交给 `HomeFilterStateHolder`，局域网同步交给 `SyncStateHolder`。
 */
data class AppSessionState(
    val isReady: Boolean = false,
    val route: SujiRoute = SujiRoute.Home,
    val config: AppConfig = AppConfig(),
    val locale: String = SujiLocaleManager.ZH_CN,
    val paperThemeId: String = "xuan",
    val themeMode: String = "system",
    val paperTexture: String = "subtle",
    val liquidGlassCards: Boolean = false,
    val monetSeedHex: String = MonetEngine.DEFAULT_SEED_HEX,
    val isManualMonetSeed: Boolean = false,
    val fontChoice: FontChoice = FontChoice.HARMONY,
    val fontSizeSp: Int = 14,
    val floatingBubbleEnabled: Boolean = false,
    val showVaultTopbarButton: Boolean = false,
    val inVaultView: Boolean = false,
    val vaultUnlocked: Boolean = false,
    val vaultDialogMode: VaultDialogMode? = null,
    val toastMessage: String? = null,
    val categories: List<String> = emptyList(),
    val noteCountTotal: Int = 0,
    val coreBootMillis: Long = 0L
)

class AppSessionViewModel(application: Application) : AndroidViewModel(application) {

    val repo: SujiRepository = (application as SujiApplication).repository

    private val _session = MutableStateFlow(buildInitialSession())
    val session: StateFlow<AppSessionState> = _session.asStateFlow()

    private val _allNotes = MutableStateFlow<List<NoteMetadata>>(emptyList())
    val allNotes: StateFlow<List<NoteMetadata>> = _allNotes.asStateFlow()

    private val _vaultPair = MutableStateFlow(false to false)

    val homeFilter = HomeFilterStateHolder(
        scope = viewModelScope,
        allNotesFlow = _allNotes,
        vaultStateFlow = _vaultPair,
        initialLayout = repo.getListLayoutMode(),
        onPersistLayout = repo::setListLayoutMode
    )

    val sync = SyncStateHolder(
        scope = viewModelScope,
        repo = repo,
        onToast = ::showToast
    )

    private var toastJob: Job? = null
    private var reloadJob: Job? = null
    private var searchJob: Job? = null

    init {
        bootstrapCore()
        observeCoreEvents()
    }

    private fun isSystemDarkNow(): Boolean {
        val uiMode = getApplication<Application>().resources.configuration.uiMode
        return (uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }

    private fun buildInitialSession(): AppSessionState {
        val manualSeed = repo.getManualMonetSeedHex()
        val cachedSeed = repo.getCachedWallpaperSeedHex()
        return AppSessionState(
            locale = repo.getLocale(),
            paperThemeId = repo.getPaperThemeId(),
            themeMode = repo.getThemeMode(),
            paperTexture = repo.getPaperTexture(),
            liquidGlassCards = repo.getLiquidGlassCards(),
            monetSeedHex = manualSeed ?: cachedSeed ?: MonetEngine.DEFAULT_SEED_HEX,
            isManualMonetSeed = !manualSeed.isNullOrBlank(),
            fontChoice = repo.getFontChoice(),
            fontSizeSp = repo.getFontSizeSp(),
            floatingBubbleEnabled = repo.getFloatingBubbleEnabled(),
            showVaultTopbarButton = repo.getShowVaultTopbarButton()
        )
    }

    private fun bootstrapCore() {
        val t0 = System.currentTimeMillis()
        viewModelScope.launch {
            repo.initAsync()
            val notes = repo.listNotes().getOrDefault(emptyList())
            val categories = repo.listCategories().getOrDefault(emptyList())
            val config = repo.loadConfig().getOrNull()

            _allNotes.value = notes
            _session.update { s ->
                val resolvedLocale = config?.locale?.let(SujiLocaleManager::normalizeTag) ?: s.locale
                val resolvedPaper = config?.paperTheme?.takeIf { it.isNotBlank() } ?: s.paperThemeId
                val resolvedTheme = config?.theme?.takeIf { it.isNotBlank() } ?: s.themeMode
                val resolvedTexture = config?.paperTexture?.takeIf { it.isNotBlank() } ?: s.paperTexture
                val resolvedGlass = config?.liquidGlassCards ?: s.liquidGlassCards
                val resolvedFontSize = config?.fontSize ?: s.fontSizeSp
                val resolvedVaultBtn = config?.showVaultTopbarButton ?: s.showVaultTopbarButton

                repo.setLocale(resolvedLocale)
                repo.setPaperThemeId(resolvedPaper)
                repo.setThemeMode(resolvedTheme)
                repo.setPaperTexture(resolvedTexture)
                repo.setLiquidGlassCards(resolvedGlass)
                repo.setFontSizeSp(resolvedFontSize)
                repo.setShowVaultTopbarButton(resolvedVaultBtn)

                s.copy(
                    isReady = true,
                    config = config ?: s.config,
                    locale = resolvedLocale,
                    paperThemeId = resolvedPaper,
                    themeMode = resolvedTheme,
                    paperTexture = resolvedTexture,
                    liquidGlassCards = resolvedGlass,
                    fontSizeSp = resolvedFontSize,
                    showVaultTopbarButton = resolvedVaultBtn,
                    categories = categories,
                    noteCountTotal = notes.size,
                    coreBootMillis = (System.currentTimeMillis() - t0).coerceAtLeast(1L)
                )
            }

            syncFloatingThemePalette()
            refreshMonetWallpaperIfAuto()

            // 后台延迟拉起局域网同步栈，首帧零阻塞
            launch(Dispatchers.IO) {
                delay(180L)
                repo.startSyncAsync()
                sync.refreshAll()
            }
        }
    }

    private fun observeCoreEvents() {
        viewModelScope.launch {
            SujiBridge.events.collect { ev ->
                when (ev) {
                    is CoreEvent.NotesChanged -> scheduleReloadNotes()
                    is CoreEvent.SyncStarted -> sync.onSyncStartedEvent()
                    is CoreEvent.SyncProgress -> sync.onSyncProgressEvent(ev.rawPayload)
                    is CoreEvent.SyncPeersChanged -> sync.onPeersChangedEvent()
                }
            }
        }
    }

    fun scheduleReloadNotes() {
        reloadJob?.cancel()
        reloadJob = viewModelScope.launch {
            delay(80L)
            val notes = repo.listNotes().getOrDefault(_allNotes.value)
            val categories = repo.listCategories().getOrDefault(_session.value.categories)
            _allNotes.value = notes
            _session.update { it.copy(categories = categories, noteCountTotal = notes.size) }
        }
    }

    fun updateSearchQuery(query: String) {
        homeFilter.updateSearchQuery(query)
        searchJob?.cancel()
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return
        searchJob = viewModelScope.launch {
            delay(140L)
            val hits = repo.searchNotes(trimmed).getOrDefault(emptyList())
            homeFilter.updateSearchHits(hits.associateBy { it.id })
        }
    }

    fun showToast(message: String) {
        toastJob?.cancel()
        _session.update { it.copy(toastMessage = message) }
        toastJob = viewModelScope.launch {
            delay(2200L)
            _session.update { it.copy(toastMessage = null) }
        }
    }

    fun navigateTo(route: SujiRoute) {
        _session.update { it.copy(route = route) }
    }

    fun navigateHome() {
        _session.update { it.copy(route = SujiRoute.Home) }
    }

    fun setPaperTheme(paperId: String) {
        repo.setPaperThemeId(paperId)
        _session.update { it.copy(paperThemeId = paperId) }
        persistConfig { it.copy(paperTheme = paperId) }
        syncFloatingThemePalette()
    }

    fun setThemeMode(mode: String) {
        val nextPaper = resolvePaperThemeForMode(mode, _session.value.paperThemeId, isSystemDarkNow())
        repo.setThemeMode(mode)
        repo.setPaperThemeId(nextPaper)
        _session.update { it.copy(themeMode = mode, paperThemeId = nextPaper) }
        persistConfig { it.copy(theme = mode, paperTheme = nextPaper) }
        syncFloatingThemePalette()
    }

    fun setPaperTexture(texture: String) {
        repo.setPaperTexture(texture)
        _session.update { it.copy(paperTexture = texture) }
        persistConfig { it.copy(paperTexture = texture) }
    }

    fun setLiquidGlassCards(enabled: Boolean) {
        repo.setLiquidGlassCards(enabled)
        _session.update { it.copy(liquidGlassCards = enabled) }
        persistConfig { it.copy(liquidGlassCards = enabled) }
    }

    fun setManualMonetSeed(hex: String) {
        repo.setManualMonetSeedHex(hex)
        _session.update { it.copy(monetSeedHex = hex, isManualMonetSeed = true) }
        syncFloatingThemePalette()
    }

    fun resetMonetToWallpaper(onDone: ((String) -> Unit)? = null) {
        repo.setManualMonetSeedHex(null)
        viewModelScope.launch {
            val extracted = withContext(Dispatchers.IO) {
                MonetEngine.extractSystemWallpaperSeedHex(getApplication())
            } ?: MonetEngine.DEFAULT_SEED_HEX
            repo.setCachedWallpaperSeedHex(extracted)
            _session.update { it.copy(monetSeedHex = extracted, isManualMonetSeed = false) }
            syncFloatingThemePalette()
            onDone?.invoke(extracted)
        }
    }

    fun refreshMonetWallpaperIfAuto() {
        if (_session.value.isManualMonetSeed) return
        viewModelScope.launch {
            val extracted = withContext(Dispatchers.IO) {
                MonetEngine.extractSystemWallpaperSeedHex(getApplication())
            } ?: return@launch
            repo.setCachedWallpaperSeedHex(extracted)
            _session.update { it.copy(monetSeedHex = extracted) }
            syncFloatingThemePalette()
        }
    }

    fun setLocale(localeTag: String) {
        val normalized = SujiLocaleManager.normalizeTag(localeTag)
        repo.setLocale(normalized)
        _session.update { it.copy(locale = normalized) }
        persistConfig { it.copy(locale = normalized) }
    }

    fun setFontChoice(choice: FontChoice) {
        repo.setFontChoice(choice)
        _session.update { it.copy(fontChoice = choice) }
    }

    fun setFloatingBubbleEnabledState(enabled: Boolean) {
        repo.setFloatingBubbleEnabled(enabled)
        _session.update { it.copy(floatingBubbleEnabled = enabled) }
    }

    fun lockVaultIfNeeded() {
        if (_session.value.inVaultView || _session.value.vaultUnlocked) {
            _vaultPair.value = false to false
            _session.update { it.copy(inVaultView = false, vaultUnlocked = false) }
            homeFilter.resetForVaultTransition()
        }
    }

    private fun persistConfig(transform: (AppConfig) -> AppConfig) {
        viewModelScope.launch {
            val next = transform(_session.value.config)
            _session.update { it.copy(config = next) }
            repo.saveConfig(next)
        }
    }

    private fun syncFloatingThemePalette() {
        val s = _session.value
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
