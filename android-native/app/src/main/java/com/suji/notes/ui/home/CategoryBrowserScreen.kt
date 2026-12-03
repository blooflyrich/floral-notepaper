package com.suji.notes.ui.home

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.FolderOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.PaperBackgroundLayer
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.design.SujiTopBar
import com.suji.notes.ui.state.HomeFilterEngine
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.SujiTokens

/**
 * 1:1 复刻 v3.1.2 全屏「分类浏览」子页（与 1B 目录树共享视觉基准，外层由 SujiSwipeBackContainer 包裹支持零抖动滑返）。
 */
@Composable
fun CategoryBrowserScreen(
    scopedNotes: List<NoteMetadata>,
    categories: List<String>,
    activeCategory: String,
    onSelectCategory: (String) -> Unit,
    onCreateNoteInCategory: (String) -> Unit,
    onCreateCategory: (String) -> Unit,
    onRenameCategory: (String, String) -> Unit,
    onDeleteCategory: (String) -> Unit,
    onClose: () -> Unit
) {
    val tree = remember(scopedNotes, categories) {
        NoteDisplayUtils.buildCategoryTree(scopedNotes, categories)
    }
    val allExpandable = remember(tree) {
        NoteDisplayUtils.flattenCategoryTree(tree).filter { it.children.isNotEmpty() }.map { it.path }
    }
    var expanded by remember(allExpandable) { mutableStateOf(allExpandable.toSet()) }
    val allExpanded = allExpandable.isNotEmpty() && allExpandable.all { expanded.contains(it) }

    var showNewInput by remember { mutableStateOf(false) }
    var newCategoryDraft by remember { mutableStateOf("") }
    var subcategoryParent by remember { mutableStateOf<String?>(null) }
    var subcategoryDraft by remember { mutableStateOf("") }
    var editingCategoryPath by remember { mutableStateOf<String?>(null) }

    val uncategorizedCount = remember(scopedNotes) { scopedNotes.count { it.category.isBlank() } }
    val visibleNodes = remember(tree, expanded) {
        val out = mutableListOf<CategoryNode>()
        fun walk(list: List<CategoryNode>) {
            for (n in list) {
                out.add(n)
                if (n.children.isNotEmpty() && expanded.contains(n.path)) walk(n.children)
            }
        }
        walk(tree)
        out
    }

    Box(modifier = Modifier.fillMaxSize()) {
        PaperBackgroundLayer()

        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            CategoryBrowserTopBar(
                totalNotes = scopedNotes.size,
                hasExpandable = allExpandable.isNotEmpty(),
                allExpanded = allExpanded,
                showNewInput = showNewInput,
                onBack = onClose,
                onToggleExpandAll = { expanded = if (allExpanded) emptySet() else allExpandable.toSet() },
                onToggleNewInput = { showNewInput = !showNewInput; newCategoryDraft = "" }
            )

            AnimatedVisibility(visible = showNewInput) {
                NewRootCategoryInputBar(
                    draft = newCategoryDraft,
                    onDraftChange = { newCategoryDraft = it },
                    onCommit = {
                        if (newCategoryDraft.isNotBlank()) {
                            onCreateCategory(newCategoryDraft)
                            newCategoryDraft = ""
                            showNewInput = false
                        }
                    },
                    onCancel = { showNewInput = false; newCategoryDraft = "" }
                )
            }

            CategoryBrowserTreeList(
                totalNotes = scopedNotes.size,
                uncategorizedCount = uncategorizedCount,
                activeCategory = activeCategory,
                visibleNodes = visibleNodes,
                expanded = expanded,
                subcategoryParent = subcategoryParent,
                subcategoryDraft = subcategoryDraft,
                onSelectAndClose = { path -> onSelectCategory(path); onClose() },
                onToggleNode = { path ->
                    expanded = if (expanded.contains(path)) expanded - path else expanded + path
                },
                onLongPressNode = { editingCategoryPath = it },
                onCreateNoteHere = { path ->
                    onSelectCategory(path)
                    onClose()
                    onCreateNoteInCategory(path)
                },
                onStartSubcategory = { path ->
                    expanded = expanded + path
                    subcategoryParent = path
                    subcategoryDraft = ""
                },
                onSubcategoryDraftChange = { subcategoryDraft = it },
                onCommitSubcategory = { parent ->
                    if (subcategoryDraft.isNotBlank()) onCreateCategory("$parent/${subcategoryDraft.trim()}")
                    subcategoryParent = null
                    subcategoryDraft = ""
                },
                onCancelSubcategory = { subcategoryParent = null; subcategoryDraft = "" },
                modifier = Modifier.weight(1f)
            )
        }

        editingCategoryPath?.let { catPath ->
            CategoryManageDialog(
                categoryPath = catPath,
                onDismiss = { editingCategoryPath = null },
                onRename = { newPath -> editingCategoryPath = null; onRenameCategory(catPath, newPath) },
                onDelete = { editingCategoryPath = null; onDeleteCategory(catPath) }
            )
        }
    }
}

@Composable
private fun CategoryBrowserTopBar(
    totalNotes: Int,
    hasExpandable: Boolean,
    allExpanded: Boolean,
    showNewInput: Boolean,
    onBack: () -> Unit,
    onToggleExpandAll: () -> Unit,
    onToggleNewInput: () -> Unit
) {
    val colors = LocalSujiColors.current
    SujiTopBar(
        horizontalPadding = 8.dp,
        left = {
            SujiIconSlot(
                icon = Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                contentDescription = sujiString(R.string.tr_common_back),
                onClick = onBack,
                iconSize = 22.dp
            )
            Text(
                text = "分类",
                fontFamily = FontFamily.Serif,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.ink,
                maxLines = 1,
                softWrap = false
            )
        },
        right = {
            if (hasExpandable) {
                SujiPill(
                    text = if (allExpanded) "全部收起" else "全部展开",
                    height = 26.dp,
                    onClick = onToggleExpandAll
                )
            }
            SujiIconSlot(
                icon = Icons.Rounded.Add,
                contentDescription = sujiString(R.string.tr_main_category_new),
                onClick = onToggleNewInput,
                active = showNewInput
            )
            Text(
                text = "$totalNotes 篇",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = colors.inkGhost,
                modifier = Modifier.padding(end = 6.dp)
            )
        }
    )
}

@Composable
private fun NewRootCategoryInputBar(
    draft: String,
    onDraftChange: (String) -> Unit,
    onCommit: () -> Unit,
    onCancel: () -> Unit
) {
    val colors = LocalSujiColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 6.dp)
            .height(36.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(colors.paperWarm)
            .border(0.75.dp, colors.accent.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        SujiSingleLineInput(
            value = draft,
            onValueChange = onDraftChange,
            placeholder = "输入分类名…（A/B/C 可建多级）",
            fontSize = 12.5.sp,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onCommit() }),
            modifier = Modifier.weight(1f)
        )
        SujiIconSlot(Icons.Rounded.Check, "确认", onCommit, slotWidth = 26.dp, slotHeight = 26.dp, iconSize = 15.dp, tint = colors.accent, enabled = draft.isNotBlank())
        SujiIconSlot(Icons.Rounded.Close, sujiString(R.string.tr_common_cancel), onCancel, slotWidth = 26.dp, slotHeight = 26.dp, iconSize = 14.dp, tint = colors.inkGhost)
    }
}

@Composable
private fun CategoryBrowserTreeList(
    totalNotes: Int,
    uncategorizedCount: Int,
    activeCategory: String,
    visibleNodes: List<CategoryNode>,
    expanded: Set<String>,
    subcategoryParent: String?,
    subcategoryDraft: String,
    onSelectAndClose: (String) -> Unit,
    onToggleNode: (String) -> Unit,
    onLongPressNode: (String) -> Unit,
    onCreateNoteHere: (String) -> Unit,
    onStartSubcategory: (String) -> Unit,
    onSubcategoryDraftChange: (String) -> Unit,
    onCommitSubcategory: (String) -> Unit,
    onCancelSubcategory: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        item(key = "__all_notes__") {
            BrowserSummaryRow(
                label = "全部笔记",
                count = totalNotes,
                active = activeCategory.isBlank(),
                icon = Icons.Rounded.Description,
                onClick = { onSelectAndClose("") }
            )
        }
        if (uncategorizedCount > 0) {
            item(key = "__uncat_notes__") {
                BrowserSummaryRow(
                    label = sujiString(R.string.tr_main_category_uncategorized),
                    count = uncategorizedCount,
                    active = activeCategory == HomeFilterEngine.UNCATEGORIZED_KEY,
                    icon = Icons.Rounded.FolderOff,
                    onClick = { onSelectAndClose(HomeFilterEngine.UNCATEGORIZED_KEY) }
                )
            }
        }
        item(key = "__spacer__") { Spacer(Modifier.height(4.dp)) }

        if (visibleNodes.isEmpty()) {
            item(key = "__empty_cats__") {
                Text(
                    text = "还没有分类，点击右上角 + 输入 A/B/C 即可建立多级目录",
                    fontSize = 12.sp,
                    color = colors.inkGhost,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp, horizontal = 20.dp)
                )
            }
        } else {
            items(visibleNodes, key = { it.path }) { node ->
                Column {
                    CategoryFolderRow1B(
                        node = node,
                        expanded = expanded.contains(node.path),
                        activeFilter = activeCategory == node.path,
                        showChevronDotIfLeaf = true,
                        onClickRow = {
                            if (node.children.isNotEmpty()) onToggleNode(node.path)
                            else onSelectAndClose(node.path)
                        },
                        onLongPress = { onLongPressNode(node.path) },
                        onCreateNoteHere = { onCreateNoteHere(node.path) },
                        onCreateSubcategory = { onStartSubcategory(node.path) },
                        onToggleFilter = {
                            onSelectAndClose(if (activeCategory == node.path) "" else node.path)
                        }
                    )
                    if (subcategoryParent == node.path) {
                        InlineSubcategoryInputRow(
                            parentName = node.name,
                            depth = node.depth + 1,
                            value = subcategoryDraft,
                            onValueChange = onSubcategoryDraftChange,
                            onCommit = { onCommitSubcategory(node.path) },
                            onCancel = onCancelSubcategory
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun BrowserSummaryRow(
    label: String,
    count: Int,
    active: Boolean,
    icon: ImageVector,
    onClick: () -> Unit
) {
    val colors = LocalSujiColors.current
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(42.dp)
            .clip(shape)
            .background(if (active) colors.accentMist.copy(alpha = 0.85f) else colors.paperWarm.copy(alpha = 0.45f))
            .then(if (active) Modifier.border(0.75.dp, colors.accent.copy(alpha = 0.25f), shape) else Modifier)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(icon, null, tint = if (active) colors.accent else colors.inkFaint, modifier = Modifier.size(16.dp))
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = if (active) colors.accent else colors.ink, modifier = Modifier.weight(1f))
        Text(
            text = "$count",
            fontFamily = FontFamily.Monospace,
            fontSize = 10.5.sp,
            color = if (active) colors.accent else colors.inkFaint,
            modifier = Modifier
                .clip(CircleShape)
                .background(if (active) colors.accent.copy(alpha = 0.14f) else colors.paperDeep.copy(alpha = 0.45f))
                .padding(horizontal = 7.dp, vertical = 1.dp)
        )
    }
}
