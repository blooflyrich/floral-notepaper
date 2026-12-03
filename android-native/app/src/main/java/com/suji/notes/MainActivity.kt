package com.suji.notes

import android.animation.ObjectAnimator
import android.app.UiModeManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.toArgb
import androidx.core.animation.doOnEnd
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.WindowCompat
import com.suji.notes.core.ProvideSujiLocale
import com.suji.notes.core.QuickNoteIngestor
import com.suji.notes.ui.navigation.SujiAppShell
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTheme
import java.lang.ref.WeakReference

/**
 * 精简版纯原生入口 Activity（≤ 200 行，彻底告别旧版 1,110 行巨石透传）：
 * - 首行同步标记前台并隐藏悬浮球（1:1 v3.2.2 根治冷启动悬浮球闪现）；
 * - Android 12+ 系统开屏等待 Rust 首帧就绪后 130ms 柔和淡出；
 * - 延迟至 `onStop()` 才同步系统级应用夜色模式（1:1 v3.2.1 根治三星 One UI 前台切色卡顿撕裂）；
 * - 完整承接 `FloatingBubbleService` 静态回调契约。
 */
class MainActivity : AppCompatActivity() {

    private val vm: AppSessionViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        FloatingBubbleService.setAppInForeground(true)
        FloatingBubbleService.setBubbleVisible(false)

        val splashScreen = installSplashScreen()
        splashScreen.setKeepOnScreenCondition { !vm.session.value.isReady }
        splashScreen.setOnExitAnimationListener { provider ->
            val splashView = provider.view
            ObjectAnimator.ofFloat(splashView, View.ALPHA, 1f, 0f).apply {
                duration = 130L
                interpolator = DecelerateInterpolator(1.6f)
                doOnEnd { runCatching { provider.remove() } }
                start()
            }
        }

        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        activeInstance = WeakReference(this)

        setContent {
            val session by vm.session.collectAsState()

            ProvideSujiLocale(localeTag = session.locale) {
                SujiTheme(
                    paperThemeId = session.paperThemeId,
                    themeMode = session.themeMode,
                    monetSeedHex = session.monetSeedHex,
                    paperTexture = session.paperTexture,
                    liquidGlass = session.liquidGlassCards,
                    fontChoice = session.fontChoice
                ) {
                    val colors = LocalSujiColors.current

                    LaunchedEffect(colors.isDark, colors.paper) {
                        window.decorView.setBackgroundColor(colors.paper.toArgb())
                        val controller = WindowCompat.getInsetsController(window, window.decorView)
                        controller.isAppearanceLightStatusBars = !colors.isDark
                        controller.isAppearanceLightNavigationBars = !colors.isDark
                    }

                    LaunchedEffect(session.inVaultView) {
                        if (session.inVaultView) {
                            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        } else {
                            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        }
                    }

                    SujiAppShell(vm = vm)
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        FloatingBubbleService.setAppInForeground(true)
        FloatingBubbleService.setBubbleVisible(false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        FloatingBubbleService.setAppInForeground(true)
        FloatingBubbleService.setBubbleVisible(false)
        vm.refreshMonetWallpaperIfAuto()
        QuickNoteIngestor.drainAsync(applicationContext) {
            vm.scheduleReloadNotes()
        }
    }

    override fun onPause() {
        super.onPause()
        FloatingBubbleService.setAppInForeground(false)
        if (FloatingBubbleStore.isEnabled(this)) {
            FloatingBubbleService.setBubbleVisible(true)
        }
    }

    override fun onStop() {
        super.onStop()
        vm.lockVaultIfNeeded()
        syncSystemApplicationNightMode()
    }

    override fun onDestroy() {
        if (activeInstance?.get() === this) {
            activeInstance = null
        }
        super.onDestroy()
    }

    private fun syncSystemApplicationNightMode() {
        val mode = vm.session.value.themeMode
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val uiModeMgr = getSystemService(UI_MODE_SERVICE) as? UiModeManager ?: return
            val target = when (mode) {
                "dark" -> UiModeManager.MODE_NIGHT_YES
                "light" -> UiModeManager.MODE_NIGHT_NO
                else -> UiModeManager.MODE_NIGHT_AUTO
            }
            runCatching { uiModeMgr.setApplicationNightMode(target) }
        } else {
            val target = when (mode) {
                "dark" -> AppCompatDelegate.MODE_NIGHT_YES
                "light" -> AppCompatDelegate.MODE_NIGHT_NO
                else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            }
            AppCompatDelegate.setDefaultNightMode(target)
        }
    }

    companion object {
        @Volatile
        private var activeInstance: WeakReference<MainActivity>? = null

        @JvmStatic
        fun notifyFloatingStateIfAlive() {
            val act = activeInstance?.get() ?: return
            act.runOnUiThread {
                act.vm.setFloatingBubbleEnabledState(FloatingBubbleStore.isEnabled(act))
            }
        }

        @JvmStatic
        fun tryDispatchPendingQuickNotes(): Boolean {
            val act = activeInstance?.get() ?: return false
            QuickNoteIngestor.drainAsync(act.applicationContext) {
                act.vm.scheduleReloadNotes()
            }
            return true
        }
    }
}
