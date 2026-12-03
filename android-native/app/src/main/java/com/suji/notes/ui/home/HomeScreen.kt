package com.suji.notes.ui.home

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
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
import java.io.File

@Immutable
data class HomeActions(
    val resolveCoverFile: (String) -> File,
    val onSelectNote: (String) -> Unit,
    val onCreateNote: (kindOverride: String?, categoryOverride: String?) -> Unit,
    val onTogglePin: (String) -> Unit,
    val onSaveTags: (String, List<String>) -> Unit,
    val onMoveCategory: (String, String) -> Unit,
    val onSetPrivacy: (String, String) -> Unit,
    val onDeleteNote: (String) -> Unit,
    val onCreateCategory: (String) -> Unit,
    val onRenameCategory: (String, String) -> Unit,
    val onDeleteCategory: (String) -> Unit,
    val onImportMarkdownFile: (String, String) -> Unit,
    val onExportMarkdownFile: (NoteMetadata, String, (String) -> Unit) -> Unit,
    val onSearchQueryChange: (String) -> Unit,
    val onSelectCategory: (String) -> Unit,
    val onToggleTag: (String) -> Unit,
    val onClearTags: () -> Unit,
    val onToggleTagMultiSelect: () -> Unit,
    val onToggleLayout: () -> Unit,
    val onTriggerSync: () -> Unit,
    val onRequestOpenVault: () -> Unit,
    val onLockVault: () -> Unit,
    val onQuickVoice: () -> Unit,
    val onOpenCategories: () -> Unit,
    val onOpenTrash: () -> Unit,
    val onOpenSettings: () -> Unit,
    val onOpenAbout: () -> Unit,
    val onToast: (String) -> Unit
)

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
    val scope = rememberCoroutineScope()
    val bgHaze = remember { HazeState() }
    val dockHaze = remember { HazeState() }
    val gridState = rememberLazyStaggeredGridState()
    val listState = rememberLazyListState()

    var syncPopoverOpen by remember { mutableStateOf(false) }
    var createMenuOpen by remember { mutableStateOf(false) }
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

    fun dismissPopups() {
        syncPopoverOpen = false; createMenuOpen = false; longPressNote = null
    }

    LaunchedEffect(vaultState.inVaultView) { dismissPopups() }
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
                expandedTreePaths = expandedTreePaths,
                onExpandedTreePathsChange = { expandedTreePaths = it },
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
                onDismissSync = { syncPopoverOpen = false },
                onToggleCreateMenu = { open -> if (open) syncPopoverOpen = false; createMenuOpen = open },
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
    expandedTreePaths: Set<String>,
    onExpandedTreePathsChange: (Set<String>) -> Unit,
    onToggleSyncPopover: () -> Unit,
    onLongPressNote: (NoteMetadata) -> Unit,
    onLongPressCategory: (String) -> Unit,
    onDismissPopups: () -> Unit,
    actions: HomeActions
) {
    var showNewCatInput by remember { mutableStateOf(false) }
    var newCatDraft by remember { mutableStateOf("") }
    var creatingSubParent by remember { mutableStateOf<String?>(null) }
    var subCatDraft by remember { mutableStateOf("") }

    val categoryTree = remember(derivedHome.scopedNotes, session.categories) {
        NoteDisplayUtils.buildCategoryTree(derivedHome.scopedNotes, session.categories)
    }
    val allTreePaths = remember(categoryTree) {
        NoteDisplayUtils.flattenCategoryTree(categoryTree).map { it.path }
    }
    val allExpanded = allTreePaths.isNotEmpty() && allTreePaths.all { expandedTreePaths.contains(it) }
    val hasActiveFilter = filterQuery.searchQuery.isNotBlank() ||
        filterQuery.selectedCategory.isNotBlank() ||
        filterQuery.selectedTags.isNotEmpty()

    Box(modifier = Modifier.fillMaxSize().hazeSource(dockHaze)) {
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
                modifier = Modifier.weight(1f)
            ) {
                if (filterQuery.listLayout == ListLayoutMode.WATERFALL) {
                    WaterfallNoteWall(
                        notes = derivedHome.visibleNotes,
                        gridState = gridState,
                        bgHaze = bgHaze,
                        searchQuery = filterQuery.searchQuery,
                        searchHits = filterQuery.searchHits,
                        selectedTags = filterQuery.selectedTags,
                        inVaultView = vaultState.inVaultView,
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
                        inVaultView = vaultState.inVaultView,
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
        }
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
        onOpenCategories = { onDismissAll(); actions.onOpenCategories() },
        onQuickVoice = { onDismissAll(); actions.onQuickVoice() },
        onCreateDefault = { onDismissAll(); actions.onCreateNote(null, null) },
        onToggleCreateMenu = onToggleCreateMenu,
        onCreateMarkdown = { actions.onCreateNote("markdown", null) },
        onCreatePlain = { actions.onCreateNote("plain", null) },
        onImportMarkdown = onImportClick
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

@Composable
private fun HomeDialogsHost(
    tagDialogNote: NoteMetadata?,
    moveDialogNote: NoteMetadata?,
    manageCategoryPath: String?,
    derivedHome: HomeDerivedData,
    categories: List<String>,
    onDismissTag: () -> Unit,
    onDismissMove: () -> Unit,
    onDismissManageCategory: () -> Unit,
    actions: HomeActions
) {
    tagDialogNote?.let { QuickTagDialog(it, derivedHome.allNotebookTags, onDismissTag, actions.onSaveTags) }
    moveDialogNote?.let { MoveCategoryDialog(it, categories, derivedHome.scopedNotes, onDismissMove, actions.onMoveCategory) }
    manageCategoryPath?.let { path ->
        CategoryManageDialog(
            categoryPath = path,
            onDismiss = onDismissManageCategory,
            onRename = { next -> onDismissManageCategory(); actions.onRenameCategory(path, next) },
            onDelete = { onDismissManageCategory(); actions.onDeleteCategory(path) }
        )
    }
}
