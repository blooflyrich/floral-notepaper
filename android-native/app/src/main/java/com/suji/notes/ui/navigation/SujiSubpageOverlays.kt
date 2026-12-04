package com.suji.notes.ui.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOut
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.design.SujiSwipeBackContainer
import com.suji.notes.ui.editor.NoteEditorScreen
import com.suji.notes.ui.home.CategoryBrowserScreen
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.state.HomeFilterQuery
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTokens
import kotlin.math.roundToInt

/**
 * 顶层全屏子页路由叠层（分类浏览 / 双引擎编辑器 / 设置与回收站沙盒）：
 * - 笔记打开采用专属柔润共享展开曲线（微幅弹性放大 + 宣纸轻盈浮升 + 卡片 22dp 圆角向全屏舒展）；
 * - 侧滑关闭时切 `ExitTransition.None`，避免离屏页缩放回拉边缘残影。
 */
@Composable
internal fun SujiSubpageOverlays(
    session: AppSessionState,
    allNotes: List<NoteMetadata>,
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    swipeProgress: MutableFloatState,
    subpageDepth: () -> Float
) {
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    var editorDismissSignal by remember { mutableIntStateOf(0) }
    var cachedEditorRoute by remember { mutableStateOf<SujiRoute.Editor?>(null) }
    var editorClosedBySwipe by remember { mutableStateOf(false) }
    val pendingEditorFlush = remember { arrayOfNulls<() -> Unit>(1) }
    val currentEditor = session.route as? SujiRoute.Editor
    if (currentEditor != null) {
        cachedEditorRoute = currentEditor
        editorClosedBySwipe = false
    }

    val slideEnter = remember {
        slideInHorizontally(tween(SujiTokens.RouteAnimDurationMs, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeIn(tween(180, easing = SujiTokens.EaseOut))
    }
    val slideExit = remember {
        slideOutHorizontally(tween(200, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeOut(tween(160, easing = SujiTokens.EaseOut))
    }
    val editorEnter = remember {
        scaleIn(initialScale = 0.935f, animationSpec = spring(dampingRatio = 0.86f, stiffness = 320f)) +
            slideIn(
                initialOffset = { IntOffset((it.width * 0.04f).roundToInt(), (it.height * 0.03f).roundToInt()) },
                animationSpec = spring(dampingRatio = 0.92f, stiffness = 340f)
            ) +
            fadeIn(tween(210, easing = SujiTokens.EaseSilky))
    }
    val editorExit = remember {
        scaleOut(targetScale = 0.95f, animationSpec = tween(SujiTokens.EditorCloseDurationMs, easing = SujiTokens.EaseSilky)) +
            slideOut(
                targetOffset = { IntOffset((it.width * 0.04f).roundToInt(), (it.height * 0.022f).roundToInt()) },
                animationSpec = tween(SujiTokens.EditorCloseDurationMs, easing = SujiTokens.EaseSilky)
            ) +
            fadeOut(tween(185, easing = SujiTokens.EaseOut))
    }

    AnimatedVisibility(visible = session.route == SujiRoute.CategoryBrowser, enter = slideEnter, exit = slideExit) {
        BackHandler { vm.navigateHome() }
        SujiSwipeBackContainer(enabled = true, onProgressChange = { swipeProgress.floatValue = it }, onClose = vm::navigateHome) {
            CategoryBrowserScreen(
                scopedNotes = derivedHome.scopedNotes,
                categories = session.categories,
                activeCategory = filterQuery.selectedCategory,
                onSelectCategory = vm.homeFilter::selectCategory,
                onCreateNoteInCategory = { cat -> vm.createNewNote(categoryOverride = cat) },
                onCreateCategory = { vm.noteActions.createCategory(it) },
                onRenameCategory = vm::renameCategory,
                onDeleteCategory = vm::deleteCategory,
                onClose = vm::navigateHome
            )
        }
    }

    AnimatedVisibility(
        visible = session.route is SujiRoute.Editor,
        enter = editorEnter,
        exit = if (editorClosedBySwipe) ExitTransition.None else editorExit
    ) {
        val editorRoute = cachedEditorRoute ?: return@AnimatedVisibility
        SujiSwipeBackContainer(
            enabled = true,
            onProgressChange = { swipeProgress.floatValue = it },
            onSwipeLock = {
                // 1:1 v3.1.2：锁定横滑第 1 帧立刻失焦收键盘并收起印签/隐私/斜杠/菜单全部浮层
                editorDismissSignal++
                focusManager.clearFocus(force = true)
                keyboardController?.hide()
            },
            onClose = {
                editorClosedBySwipe = true
                pendingEditorFlush[0]?.invoke()
                vm.navigateHome(skipEmptyDraftDiscard = true)
            }
        ) {
            NoteEditorScreen(
                route = editorRoute,
                session = session,
                allNotes = allNotes,
                derivedHome = derivedHome,
                vm = vm,
                dismissOverlaysSignal = editorDismissSignal,
                onRegisterFlush = { pendingEditorFlush[0] = it },
                onCloseToHome = { vm.navigateHome(skipEmptyDraftDiscard = true) },
                onOpenSettings = { vm.navigateTo(SujiRoute.Settings) },
                modifier = Modifier.graphicsLayer {
                    val cornerDp = (22f * (1f - subpageDepth())).coerceAtLeast(0f)
                    if (cornerDp > 0.5f) {
                        shape = RoundedCornerShape(cornerDp * density)
                        clip = true
                    } else {
                        clip = false
                    }
                }
            )
        }
    }

    val isSandboxRoute = session.route == SujiRoute.Settings || session.route == SujiRoute.Trash || session.route == SujiRoute.About
    AnimatedVisibility(visible = isSandboxRoute, enter = slideEnter, exit = slideExit) {
        BackHandler { vm.navigateHome() }
        SujiSwipeBackContainer(enabled = true, onProgressChange = { swipeProgress.floatValue = it }, onClose = vm::navigateHome) {
            Stage2SubpageSandbox(route = session.route, session = session, vm = vm, onBack = vm::navigateHome)
        }
    }
}

@Composable
internal fun BoxScope.SujiGlobalToast(message: String?) {
    val colors = LocalSujiColors.current
    AnimatedVisibility(
        visible = !message.isNullOrBlank(),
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
            Text(text = message.orEmpty(), color = colors.paper, fontSize = 12.5.sp, maxLines = 2)
        }
    }
}
