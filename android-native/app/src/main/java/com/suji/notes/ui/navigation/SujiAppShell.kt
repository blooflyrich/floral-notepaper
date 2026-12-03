package com.suji.notes.ui.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.ui.design.SujiSwipeBackContainer
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTokens

/**
 * 素记根导航与动效壳：
 * - 底层常驻 Home，永不卸载，完美保留滚动位置；
 * - 顶层子页统一 230ms EaseOut 滑入/滑出 + 1:1 零抖动跟手滑返；
 * - 底层缩放与暗幕透明度全部在 `graphicsLayer` / `drawBehind` 阶段读取 `swipeProgressState`，
 *   彻底根治旧版在组合阶段读取导致 120Hz 全树重组卡顿的问题。
 */
@Composable
fun SujiAppShell(
    vm: AppSessionViewModel,
    modifier: Modifier = Modifier
) {
    val session by vm.session.collectAsState()
    val derivedHome by vm.homeFilter.derived.collectAsState()
    val syncState by vm.sync.state.collectAsState()
    val colors = LocalSujiColors.current

    val swipeProgress = remember { mutableFloatStateOf(0f) }
    val hasSubpage = session.route != SujiRoute.Home

    LaunchedEffect(hasSubpage) {
        if (!hasSubpage) swipeProgress.floatValue = 0f
    }

    val slideEnter = remember {
        slideInHorizontally(tween(SujiTokens.RouteAnimDurationMs, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeIn(tween(180, easing = SujiTokens.EaseOut))
    }
    val slideExit = remember {
        slideOutHorizontally(tween(200, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeOut(tween(160, easing = SujiTokens.EaseOut))
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(colors.paper)
    ) {
        // 1. 底层常驻主页（仅在 GPU graphicsLayer 阶段读取景深缩放，零重组）
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    if (hasSubpage) {
                        val s = 0.968f + 0.032f * swipeProgress.floatValue
                        scaleX = s
                        scaleY = s
                    }
                }
        ) {
            Stage1HomePreview(
                session = session,
                visibleNoteCount = derivedHome.visibleNotes.size,
                trustedPeersCount = syncState.trustedDevices.size,
                onSelectPaper = vm::setPaperTheme,
                onSelectThemeMode = vm::setThemeMode,
                onSelectTexture = vm::setPaperTexture,
                onToggleGlass = vm::setLiquidGlassCards,
                onSelectMonetSeed = vm::setManualMonetSeed,
                onResetMonetWallpaper = {
                    vm.resetMonetToWallpaper { hex -> vm.showToast("已提取壁纸莫奈色 $hex") }
                },
                onSelectLocale = vm::setLocale,
                onOpenEditorSandbox = { vm.navigateTo(SujiRoute.Editor("stage1-sandbox")) },
                onOpenSubpageSandbox = { vm.navigateTo(SujiRoute.Settings) },
                onToast = vm::showToast
            )
        }

        // 2. 底层暗幕（仅在 drawBehind 绘制阶段读取 swipeProgress，彻底零重组！）
        if (hasSubpage) {
            val baseDim = if (colors.isDark) 0.36f else 0.14f
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .drawBehind {
                        val a = (baseDim * (1f - swipeProgress.floatValue)).coerceIn(0f, 0.45f)
                        if (a > 0.001f) drawRect(Color.Black.copy(alpha = a))
                    }
            )
        }

        // 3. 编辑页顶栏与对齐压力测试子页（Stage 3 将无缝替换为正式 EditorScreen）
        AnimatedVisibility(
            visible = session.route is SujiRoute.Editor,
            enter = slideEnter,
            exit = slideExit
        ) {
            BackHandler { vm.navigateHome() }
            SujiSwipeBackContainer(
                enabled = true,
                onProgressChange = { swipeProgress.floatValue = it },
                onClose = vm::navigateHome
            ) {
                Stage1EditorBarSandbox(
                    onBack = vm::navigateHome,
                    onToast = vm::showToast
                )
            }
        }

        // 4. 子页手势/视觉验证页（Stage 4 将无缝替换为正式 SettingsScreen）
        AnimatedVisibility(
            visible = session.route == SujiRoute.Settings,
            enter = slideEnter,
            exit = slideExit
        ) {
            BackHandler { vm.navigateHome() }
            SujiSwipeBackContainer(
                enabled = true,
                onProgressChange = { swipeProgress.floatValue = it },
                onClose = vm::navigateHome
            ) {
                Stage1SubpageSandbox(
                    session = session,
                    onBack = vm::navigateHome,
                    onToggleGlass = vm::setLiquidGlassCards,
                    onSelectLocale = vm::setLocale,
                    onToast = vm::showToast
                )
            }
        }

        // 5. 全局轻提示 Toast
        AnimatedVisibility(
            visible = !session.toastMessage.isNullOrBlank(),
            enter = fadeIn(tween(150)),
            exit = fadeOut(tween(180)),
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 82.dp, start = 20.dp, end = 20.dp)
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(colors.ink.copy(alpha = 0.88f))
                    .padding(horizontal = 16.dp, vertical = 9.dp)
            ) {
                Text(
                    text = session.toastMessage.orEmpty(),
                    color = colors.paper,
                    fontSize = 12.5.sp,
                    maxLines = 2
                )
            }
        }
    }
}
