package com.suji.notes.ui.home

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import com.suji.notes.core.ListLayoutMode
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.design.PaperBackgroundLayer
import com.suji.notes.ui.design.SujiSwipeBackContainer
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.state.HomeFilterQuery
import com.suji.notes.ui.state.SyncUiState
import com.suji.notes.ui.state.VaultUiState
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.launch

/**
 * 素记 v4 正式首页（双层 Haze + Coil3 瀑布流/1B 目录树 + 320dp 深拉/左滑落锁暗匣 + 2A 浮卡 + 底栏三件套）。
 */
@Composable
fun HomeScreen(
    session: AppSessionState,
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    syncState: SyncUiState,
    vaultState: VaultUiState,
    actions: HomeActions
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()
    val bgHaze = remember { HazeState() }
    val dockHaze = remember { HazeState() }
    val gridState = rememberLazyStaggeredGridState()
    val listState = rememberLazyListState()

    var syncPopoverOpen by remember { mutableStateOf(false) }
    var createMenuOpen by remember { mutableStateOf(false) }
    var searchFocused by remember { mutableStateOf(false) }
    var longPressNote by remember { mutableStateOf<NoteMetadata?>(null) }
    var tagDialogNote by remember { mutableStateOf<NoteMetadata?>(null) }
    var moveDialogNote by remember { mutableStateOf<NoteMetadata?>(null) }
    var manageCategoryPath by remember { mutableStateOf<String?>(null) }
    var expandedTreePaths by remember { mutableStateOf<Set<String>>(emptySet()) }

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val path = copyUriToImportCache(context, uri)
            if (path != null) actions.onImportMarkdownFile(path, filterQuery.selectedCategory)
            else actions.onToast("无法读取所选 Markdown 文件")
        }
    }

    fun clearInputFocus() {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
    }

    fun dismissPopups() {
        clearInputFocus()
        syncPopoverOpen = false; createMenuOpen = false; longPressNote = null
    }

    LaunchedEffect(session.route, vaultState.inVaultView) { dismissPopups() }
    LaunchedEffect(gridState.isScrollInProgress, listState.isScrollInProgress) {
        if (gridState.isScrollInProgress || listState.isScrollInProgress) clearInputFocus()
    }
    if (vaultState.inVaultView && vaultState.vaultUnlocked) {
        BackHandler { actions.onLockVault() }
    } else if (syncPopoverOpen || createMenuOpen) {
        BackHandler { dismissPopups() }
    }

    val homeContent: @Composable () -> Unit = {
        Box(modifier = Modifier.fillMaxSize()) {
            HomeMainCanvas(
                session = session,
                filterQuery = filterQuery,
                derivedHome = derivedHome,
                syncState = syncState,
                vaultState = vaultState,
                bgHaze = bgHaze,
                dockHaze = dockHaze,
                gridState = gridState,
                listState = listState,
                searchFocused = searchFocused,
                expandedTreePaths = expandedTreePaths,
                onExpandedTreePathsChange = { expandedTreePaths = it },
                onClearSearchFocus = ::clearInputFocus,
                onToggleSyncPopover = { createMenuOpen = false; syncPopoverOpen = !syncPopoverOpen },
                onLongPressNote = { dismissPopups(); longPressNote = it },
                onLongPressCategory = { manageCategoryPath = it },
                onDismissPopups = ::dismissPopups,
                actions = actions
            )
            HomeOverlayLayer(
                session = session,
                filterQuery = filterQuery,
                syncState = syncState,
                vaultState = vaultState,
                dockHaze = dockHaze,
                syncPopoverOpen = syncPopoverOpen,
                createMenuOpen = createMenuOpen,
                longPressNote = longPressNote,
                onSearchFocusChange = { focused ->
                    searchFocused = focused
                    if (focused) {
                        createMenuOpen = false
                        syncPopoverOpen = false
                    }
                },
                onDismissSync = { syncPopoverOpen = false },
                onToggleCreateMenu = { open -> if (open) { clearInputFocus(); syncPopoverOpen = false }; createMenuOpen = open },
                onDismissLongPress = { longPressNote = null },
                onDismissAll = ::dismissPopups,
                onImportClick = { importLauncher.launch(arrayOf("text/markdown", "text/plain", "*/*")) },
                onOpenTags = { tagDialogNote = it },
                onOpenMove = { moveDialogNote = it },
                actions = actions
            )
        }
    }

    if (vaultState.inVaultView && vaultState.vaultUnlocked) {
        SujiSwipeBackContainer(
            enabled = true,
            onProgressChange = {},
            onSwipeLock = ::dismissPopups,
            onClose = actions.onLockVault
        ) { homeContent() }
    } else {
        homeContent()
    }

    HomeDialogsHost(
        tagDialogNote = tagDialogNote,
        moveDialogNote = moveDialogNote,
        manageCategoryPath = manageCategoryPath,
        derivedHome = derivedHome,
        categories = session.categories,
        onDismissTag = { tagDialogNote = null },
        onDismissMove = { moveDialogNote = null },
        onDismissManageCategory = { manageCategoryPath = null },
        actions = actions
    )
}

@Composable
private fun HomeMainCanvas(
    session: AppSessionState,
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    syncState: SyncUiState,
    vaultState: VaultUiState,
    bgHaze: HazeState,
    dockHaze: HazeState,
    gridState: LazyStaggeredGridState,
    listState: LazyListState,
    searchFocused: Boolean,
    expandedTreePaths: Set<String>,
    onExpandedTreePathsChange: (Set<String>) -> Unit,
    onClearSearchFocus: () -> Unit,
    onToggleSyncPopover: () -> Unit,
    onLongPressNote: (NoteMetadata) -> Unit,
    onLongPressCategory: (String) -> Unit,
    onDismissPopups: () -> Unit,
    actions: HomeActions
) {
    var showNewCatInput by remember { mutableStateOf(false) }
    var newCatDraft by remember { mutableStateOf("") }

    val categoryTree = remember(derivedHome.scopedNotes, session.categories) {
        NoteDisplayUtils.buildCategoryTree(derivedHome.scopedNotes, session.categories)
    }
    val allTreePaths = remember(categoryTree) {
        NoteDisplayUtils.flattenCategoryTree(categoryTree).map { it.path }
    }
    val allExpanded = allTreePaths.isNotEmpty() && allTreePaths.all { expandedTreePaths.contains(it) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .hazeSource(dockHaze)
            .pointerInput(searchFocused) {
                if (!searchFocused) return@pointerInput
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    onClearSearchFocus()
                }
            }
    ) {
        PaperBackgroundLayer(bgHazeState = bgHaze)

        Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
            HomeTopBar(
                inVaultView = vaultState.inVaultView,
                showVaultButton = session.showVaultTopbarButton,
                syncState = syncState,
                onLogoLongPress = actions.onRequestOpenVault,
                onLockVault = actions.onLockVault,
                onToggleSyncPopover = onToggleSyncPopover,
                onOpenTrash = { onDismissPopups(); actions.onOpenTrash() },
                onOpenSettings = { onDismissPopups(); actions.onOpenSettings() },
                onOpenAbout = { onDismissPopups(); actions.onOpenAbout() }
            )

            HomeSubHeaderBar(
                inVaultView = vaultState.inVaultView,
                visibleCount = derivedHome.visibleNotes.size,
                selectedCategory = filterQuery.selectedCategory,
                listLayout = filterQuery.listLayout,
                hasCategories = allTreePaths.isNotEmpty(),
                allCategoriesExpanded = allExpanded,
                showNewCategoryInput = showNewCatInput,
                newCategoryDraft = newCatDraft,
                onSelectCategory = actions.onSelectCategory,
                onToggleExpandAll = { onExpandedTreePathsChange(if (allExpanded) emptySet() else allTreePaths.toSet()) },
                onToggleLayout = actions.onToggleLayout,
                onToggleNewCategoryInput = { showNewCatInput = !showNewCatInput; newCatDraft = "" },
                onNewCategoryDraftChange = { newCatDraft = it },
                onCommitNewCategory = {
                    if (newCatDraft.isNotBlank()) {
                        actions.onCreateCategory(newCatDraft)
                        newCatDraft = ""; showNewCatInput = false
                    }
                }
            )

            TagFilterRibbon(
                stats = derivedHome.scopedTags,
                totalNoteCount = derivedHome.notesBeforeTagFilter.size,
                selectedTags = filterQuery.selectedTags,
                multiSelect = filterQuery.tagMultiSelect,
                isWaterfall = filterQuery.listLayout == ListLayoutMode.WATERFALL,
                onToggleTag = actions.onToggleTag,
                onClearTags = actions.onClearTags,
                onToggleMultiSelect = actions.onToggleTagMultiSelect
            )

            VaultDeepPullContainer(
                deepPullEnabled = !vaultState.inVaultView,
                onDeepPullTrigger = actions.onRequestOpenVault,
                modifier = Modifier.weight(1f).imePadding()
            ) {
                HomeNotesViewport(
                    filterQuery = filterQuery,
                    derivedHome = derivedHome,
                    categoryTree = categoryTree,
                    expandedTreePaths = expandedTreePaths,
                    gridState = gridState,
                    listState = listState,
                    bgHaze = bgHaze,
                    inVaultView = vaultState.inVaultView,
                    onExpandedTreePathsChange = onExpandedTreePathsChange,
                    onLongPressNote = onLongPressNote,
                    onLongPressCategory = onLongPressCategory,
                    onDismissPopups = onDismissPopups,
                    actions = actions
                )
            }
        }
    }
}

@Composable
private fun HomeNotesViewport(
    filterQuery: HomeFilterQuery,
    derivedHome: HomeDerivedData,
    categoryTree: List<CategoryNode>,
    expandedTreePaths: Set<String>,
    gridState: LazyStaggeredGridState,
    listState: LazyListState,
    bgHaze: HazeState,
    inVaultView: Boolean,
    onExpandedTreePathsChange: (Set<String>) -> Unit,
    onLongPressNote: (NoteMetadata) -> Unit,
    onLongPressCategory: (String) -> Unit,
    onDismissPopups: () -> Unit,
    actions: HomeActions
) {
    var creatingSubParent by remember { mutableStateOf<String?>(null) }
    var subCatDraft by remember { mutableStateOf("") }
    val hasActiveFilter = filterQuery.searchQuery.isNotBlank() ||
        filterQuery.selectedCategory.isNotBlank() ||
        filterQuery.selectedTags.isNotEmpty()

    if (filterQuery.listLayout == ListLayoutMode.WATERFALL) {
        WaterfallNoteWall(
            notes = derivedHome.visibleNotes,
            gridState = gridState,
            bgHaze = bgHaze,
            searchQuery = filterQuery.searchQuery,
            searchHits = filterQuery.searchHits,
            selectedTags = filterQuery.selectedTags,
            inVaultView = inVaultView,
            hasActiveFilter = hasActiveFilter,
            resolveCoverFile = actions.resolveCoverFile,
            onSelectNote = { onDismissPopups(); actions.onSelectNote(it) },
            onLongPressNote = onLongPressNote,
            onTogglePin = actions.onTogglePin,
            onTagClick = actions.onToggleTag,
            onClearFilters = { actions.onSearchQueryChange(""); actions.onSelectCategory(""); actions.onClearTags() },
            onCreateNote = { actions.onCreateNote(null, null) }
        )
    } else {
        CategoryTreeListView(
            notes = derivedHome.visibleNotes,
            tree = categoryTree,
            expandedPaths = expandedTreePaths,
            listState = listState,
            bgHaze = bgHaze,
            selectedCategory = filterQuery.selectedCategory,
            searchQuery = filterQuery.searchQuery,
            searchHits = filterQuery.searchHits,
            selectedTags = filterQuery.selectedTags,
            inVaultView = inVaultView,
            hasActiveFilter = hasActiveFilter,
            creatingSubcategoryParent = creatingSubParent,
            subcategoryDraft = subCatDraft,
            resolveCoverFile = actions.resolveCoverFile,
            onToggleFolder = { p ->
                onExpandedTreePathsChange(if (expandedTreePaths.contains(p)) expandedTreePaths - p else expandedTreePaths + p)
            },
            onFilterCategory = actions.onSelectCategory,
            onCreateNoteInCategory = { cat -> actions.onCreateNote(null, cat) },
            onStartCreateSubcategory = { parent ->
                onExpandedTreePathsChange(expandedTreePaths + parent)
                creatingSubParent = parent; subCatDraft = ""
            },
            onSubcategoryDraftChange = { subCatDraft = it },
            onCommitSubcategory = { parent ->
                if (subCatDraft.isNotBlank()) actions.onCreateCategory("$parent/${subCatDraft.trim()}")
                creatingSubParent = null; subCatDraft = ""
            },
            onCancelSubcategory = { creatingSubParent = null; subCatDraft = "" },
            onLongPressCategory = onLongPressCategory,
            onSelectNote = { onDismissPopups(); actions.onSelectNote(it) },
            onLongPressNote = onLongPressNote,
            onClearFilters = { actions.onSearchQueryChange(""); actions.onSelectCategory(""); actions.onClearTags() },
            onCreateNote = { actions.onCreateNote(null, null) }
        )
    }
}

@Composable
private fun HomeOverlayLayer(
    session: AppSessionState,
    filterQuery: HomeFilterQuery,
    syncState: SyncUiState,
    vaultState: VaultUiState,
    dockHaze: HazeState,
    syncPopoverOpen: Boolean,
    createMenuOpen: Boolean,
    longPressNote: NoteMetadata?,
    onSearchFocusChange: (Boolean) -> Unit,
    onDismissSync: () -> Unit,
    onToggleCreateMenu: (Boolean) -> Unit,
    onDismissLongPress: () -> Unit,
    onDismissAll: () -> Unit,
    onImportClick: () -> Unit,
    onOpenTags: (NoteMetadata) -> Unit,
    onOpenMove: (NoteMetadata) -> Unit,
    actions: HomeActions
) {
    val context = LocalContext.current
    HomeBottomDock(
        searchQuery = filterQuery.searchQuery,
        activeCategory = filterQuery.selectedCategory,
        inVaultView = vaultState.inVaultView,
        defaultNoteKind = session.defaultNoteKind,
        createMenuOpen = createMenuOpen,
        dockHaze = dockHaze,
        onSearchQueryChange = actions.onSearchQueryChange,
        onSearchFocusChange = onSearchFocusChange,
        onOpenCategories = { onDismissAll(); actions.onOpenCategories() },
        onQuickVoice = { onDismissAll(); actions.onQuickVoice() },
        onCreateDefault = { onDismissAll(); actions.onCreateNote(null, null) },
        onToggleCreateMenu = onToggleCreateMenu,
        onCreateMarkdown = { onDismissAll(); actions.onCreateNote("markdown", null) },
        onCreatePlain = { onDismissAll(); actions.onCreateNote("plain", null) },
        onImportMarkdown = { onDismissAll(); onImportClick() }
    )

    SyncStatusPopover(
        visible = syncPopoverOpen,
        syncState = syncState,
        dockHaze = dockHaze,
        onDismiss = onDismissSync,
        onTriggerSync = actions.onTriggerSync,
        onOpenSettings = actions.onOpenSettings
    )

    NoteLongPressOverlay(
        note = longPressNote,
        dockHaze = dockHaze,
        resolveCoverFile = actions.resolveCoverFile,
        onDismiss = onDismissLongPress,
        onSetPrivacy = actions.onSetPrivacy,
        onTogglePin = actions.onTogglePin,
        onOpenTags = onOpenTags,
        onOpenMoveCategory = onOpenMove,
        onOpenPoster = { actions.onToast("通栏宣纸长图将在 Stage 4 完整上线") },
        onExportMarkdown = { target -> shareExportedMarkdown(context, target, actions.onExportMarkdownFile, actions.onToast) },
        onDeleteNote = actions.onDeleteNote
    )
}
