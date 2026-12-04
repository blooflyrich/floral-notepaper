package com.suji.notes.ui.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.core.ListLayoutMode
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.design.SujiSwipeBackContainer
import com.suji.notes.ui.editor.NoteEditorScreen
import com.suji.notes.ui.home.CategoryBrowserScreen
import com.suji.notes.ui.home.HomeActions
import com.suji.notes.ui.home.HomeScreen
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.state.HomeFilterQuery
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.state.SyncUiState
import com.suji.notes.ui.state.VaultUiState
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTokens
import com.suji.notes.ui.vault.VaultLockDialog

/**
 * 素记根导航与动效壳（Stage 2 正式接入 HomeScreen、CategoryBrowserScreen 与 VaultLockDialog）：
 * 底层常驻 Home 永不卸载，顶层子页 230ms EaseOut 滑入/滑出 + 零重组景深暗幕。
 */
@Composable
fun SujiAppShell(
    vm: AppSessionViewModel,
    modifier: Modifier = Modifier
) {
    val session by vm.session.collectAsState()
    val allNotes by vm.allNotes.collectAsState()
    val filterQuery by vm.homeFilter.query.collectAsState()
    val derivedHome by vm.homeFilter.derived.collectAsState()
    val publicDerived by vm.homeFilter.publicDerived.collectAsState()
    val syncState by vm.sync.state.collectAsState()
    val vaultState by vm.vault.state.collectAsState()
    val colors = LocalSujiColors.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current

    val swipeProgress = remember { mutableFloatStateOf(0f) }
    val vaultSwipeProgress = remember { mutableFloatStateOf(0f) }
    val hasSubpage = session.route != SujiRoute.Home
    val vaultOpen = vaultState.inVaultView && vaultState.vaultUnlocked

    LaunchedEffect(session.route) {
        focusManager.clearFocus(force = true)
        if (session.route == SujiRoute.Home) {
            swipeProgress.floatValue = 0f
            keyboardController?.hide()
        }
    }
    LaunchedEffect(vaultOpen) {
        if (!vaultOpen) vaultSwipeProgress.floatValue = 0f
    }

    Box(modifier = modifier.fillMaxSize().background(colors.paper)) {
        val homeActions = rememberHomeActions(vm, filterQuery.listLayout)

        // 1. 底层常驻普通公开首页（暗匣开启或子页打开时留在底下，左/右滑落锁时实时完整透出，零空白零重组）
        val publicVaultState = remember { VaultUiState() }
        val publicFilter = remember(vaultOpen, filterQuery) {
            if (vaultOpen) HomeFilterQuery(listLayout = filterQuery.listLayout) else filterQuery
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val activeProgress = when {
                        vaultOpen -> vaultSwipeProgress.floatValue
                        hasSubpage -> swipeProgress.floatValue
                        else -> 1f
                    }
                    if (vaultOpen || hasSubpage) {
                        val s = 0.968f + 0.032f * activeProgress
                        scaleX = s
                        scaleY = s
                    }
                }
        ) {
            HomeScreen(
                session = session,
                filterQuery = publicFilter,
                derivedHome = publicDerived,
                syncState = syncState,
                vaultState = publicVaultState,
                actions = homeActions
            )
        }

        // 2. 私密暗匣独立滑返层（叠加于普通主页之上，左/右滑落锁直接平滑露出底层普通主页与渐淡暗幕）
        VaultHomeOverlay(
            vaultOpen = vaultOpen,
            hasSubpage = hasSubpage,
            session = session,
            filterQuery = filterQuery,
            derivedHome = derivedHome,
            syncState = syncState,
            vaultState = vaultState,
            actions = homeActions,
            vaultSwipeProgress = vaultSwipeProgress,
            subpageSwipeProgress = swipeProgress,
            onLockVault = { vm.lockVaultIfNeeded(notifyToast = true) }
        )

        // 3. 子页景深暗幕（仅在 drawBehind 绘制阶段读取 swipeProgress，零重组）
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

        // 4. 顶层滑入子页
        SujiSubpageOverlays(
            session = session,
            allNotes = allNotes,
            filterQuery = filterQuery,
            derivedHome = derivedHome,
            vm = vm,
            swipeProgress = swipeProgress
        )

        // 5. 暗匣生物识别 / PIN 锁弹窗
        vaultState.dialogMode?.let { mode ->
            VaultLockDialog(
                mode = mode,
                storedPinHash = session.config.vaultPinHash,
                contextHint = vaultState.contextHint,
                onUnlockSuccess = vm::onVaultUnlocked,
                onSavePinHash = vm::onVaultPinSaved,
                onDismiss = vm.vault::dismissDialog
            )
        }

        // 6. 全局轻提示 Toast
        SujiGlobalToast(message = session.toastMessage)
    }
}

@Composable
private fun rememberHomeActions(
    vm: AppSessionViewModel,
    listLayout: ListLayoutMode
): HomeActions = remember(vm, listLayout) {
    HomeActions(
        resolveCoverFile = vm.repo::resolveMediaFile,
        onSelectNote = { vm.openNote(it) },
        onCreateNote = { kind, cat -> vm.createNewNote(kind, cat) },
        onTogglePin = vm.noteActions::togglePin,
        onSaveTags = vm.noteActions::setTags,
        onMoveCategory = vm.noteActions::moveNoteCategory,
        onSetPrivacy = vm::requestSetNotePrivacy,
        onDeleteNote = vm.noteActions::softDeleteNote,
        onCreateCategory = { vm.noteActions.createCategory(it) },
        onRenameCategory = vm::renameCategory,
        onDeleteCategory = vm::deleteCategory,
        onImportMarkdownFile = { path, cat ->
            vm.noteActions.importMarkdown(path, cat) { note -> vm.openNote(note.id) }
        },
        onExportMarkdownFile = vm.noteActions::exportMarkdown,
        onSearchQueryChange = vm::updateSearchQuery,
        onSelectCategory = vm.homeFilter::selectCategory,
        onToggleTag = { vm.homeFilter.toggleTag(it) },
        onClearTags = vm.homeFilter::clearTags,
        onToggleTagMultiSelect = vm.homeFilter::toggleTagMultiSelect,
        onToggleLayout = {
            val next = if (listLayout == ListLayoutMode.WATERFALL) ListLayoutMode.LIST else ListLayoutMode.WATERFALL
            vm.homeFilter.setListLayout(next)
        },
        onTriggerSync = vm.sync::triggerSyncNow,
        onRequestOpenVault = vm::requestOpenVault,
        onLockVault = { vm.lockVaultIfNeeded(notifyToast = true) },
        onQuickVoice = vm::requestQuickVoice,
        onOpenCategories = { vm.navigateTo(SujiRoute.CategoryBrowser) },
        onOpenTrash = { vm.navigateTo(SujiRoute.Trash) },
        onOpenSettings = { vm.navigateTo(SujiRoute.Settings) },
        onOpenAbout = { vm.navigateTo(SujiRoute.About) },
        onToast = vm::showToast
    )
}

@Composable
private fun VaultHomeOverlay(
    vaultOpen: Boolean,
    hasSubpage: Boolean,
    session: AppSessionState,
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    syncState: SyncUiState,
    vaultState: VaultUiState,
    actions: HomeActions,
    vaultSwipeProgress: MutableFloatState,
    subpageSwipeProgress: MutableFloatState,
    onLockVault: () -> Unit
) {
    val colors = LocalSujiColors.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    var vaultDismissSignal by remember { mutableIntStateOf(0) }
    val enterAnim = remember {
        slideInHorizontally(tween(SujiTokens.RouteAnimDurationMs, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeIn(tween(180, easing = SujiTokens.EaseOut))
    }

    if (vaultOpen) {
        val baseDim = if (colors.isDark) 0.36f else 0.14f
        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawBehind {
                    val a = (baseDim * (1f - vaultSwipeProgress.floatValue)).coerceIn(0f, 0.45f)
                    if (a > 0.001f) drawRect(Color.Black.copy(alpha = a))
                }
        )
    }

    AnimatedVisibility(visible = vaultOpen, enter = enterAnim, exit = ExitTransition.None) {
        SujiSwipeBackContainer(
            enabled = !hasSubpage,
            onProgressChange = { vaultSwipeProgress.floatValue = it },
            onSwipeLock = {
                vaultDismissSignal++
                focusManager.clearFocus(force = true)
                keyboardController?.hide()
            },
            onClose = onLockVault
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        if (hasSubpage) {
                            val s = 0.968f + 0.032f * subpageSwipeProgress.floatValue
                            scaleX = s
                            scaleY = s
                        }
                    }
            ) {
                HomeScreen(
                    session = session,
                    filterQuery = filterQuery,
                    derivedHome = derivedHome,
                    syncState = syncState,
                    vaultState = vaultState,
                    actions = actions,
                    dismissSignal = vaultDismissSignal
                )
            }
        }
    }
}

@Composable
private fun SujiSubpageOverlays(
    session: AppSessionState,
    allNotes: List<NoteMetadata>,
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    swipeProgress: MutableFloatState
) {
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    var editorDismissSignal by remember { mutableIntStateOf(0) }
    var cachedEditorRoute by remember { mutableStateOf<SujiRoute.Editor?>(null) }
    val pendingEditorFlush = remember { arrayOfNulls<() -> Unit>(1) }
    val currentEditor = session.route as? SujiRoute.Editor
    if (currentEditor != null) {
        cachedEditorRoute = currentEditor
    }

    val slideEnter = remember {
        slideInHorizontally(tween(SujiTokens.RouteAnimDurationMs, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeIn(tween(180, easing = SujiTokens.EaseOut))
    }
    val slideExit = remember {
        slideOutHorizontally(tween(200, easing = SujiTokens.EaseOut)) { it / 3 } +
            fadeOut(tween(160, easing = SujiTokens.EaseOut))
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

    AnimatedVisibility(visible = session.route is SujiRoute.Editor, enter = slideEnter, exit = slideExit) {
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
                onOpenSettings = { vm.navigateTo(SujiRoute.Settings) }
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
private fun BoxScope.SujiGlobalToast(message: String?) {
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
