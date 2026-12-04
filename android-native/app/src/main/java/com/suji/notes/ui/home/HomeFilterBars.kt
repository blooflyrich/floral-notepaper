package com.suji.notes.ui.home

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.FormatListBulleted
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Dashboard
import androidx.compose.material.icons.rounded.DoneAll
import androidx.compose.material.icons.rounded.UnfoldLess
import androidx.compose.material.icons.rounded.UnfoldMore
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.ListLayoutMode
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.state.HomeFilterEngine
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.SujiTokens

/**
 * 分类路径面包屑 + 笔记计数与布局工具栏 + 行内新建分类框。
 */
@Composable
fun HomeSubHeaderBar(
    inVaultView: Boolean,
    visibleCount: Int,
    selectedCategory: String,
    listLayout: ListLayoutMode,
    hasCategories: Boolean,
    allCategoriesExpanded: Boolean,
    showNewCategoryInput: Boolean,
    newCategoryDraft: String,
    onSelectCategory: (String) -> Unit,
    onToggleExpandAll: () -> Unit,
    onToggleLayout: () -> Unit,
    onToggleNewCategoryInput: () -> Unit,
    onNewCategoryDraftChange: (String) -> Unit,
    onCommitNewCategory: () -> Unit
) {
    val colors = LocalSujiColors.current

    Column(modifier = Modifier.fillMaxWidth()) {
        if (!inVaultView && selectedCategory.isNotBlank()) {
            CategoryBreadcrumbBar(
                activeCategory = selectedCategory,
                onSelectCategory = onSelectCategory
            )
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = if (inVaultView) {
                    "暗匣 · $visibleCount 篇私密笔记 · 左滑落锁"
                } else {
                    sujiString(R.string.tr_common_note_count, visibleCount)
                },
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                fontWeight = if (inVaultView) FontWeight.Medium else FontWeight.Normal,
                color = if (inVaultView) colors.accent else colors.inkGhost,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                if (!inVaultView && listLayout == ListLayoutMode.LIST && hasCategories) {
                    SujiIconSlot(
                        icon = if (allCategoriesExpanded) Icons.Rounded.UnfoldLess else Icons.Rounded.UnfoldMore,
                        contentDescription = if (allCategoriesExpanded) "全部收起" else "全部展开",
                        onClick = onToggleExpandAll,
                        slotWidth = 28.dp,
                        slotHeight = 28.dp,
                        iconSize = 15.dp,
                        tint = colors.inkFaint
                    )
                }
                SujiIconSlot(
                    icon = if (listLayout == ListLayoutMode.WATERFALL) {
                        Icons.AutoMirrored.Rounded.FormatListBulleted
                    } else {
                        Icons.Rounded.Dashboard
                    },
                    contentDescription = if (listLayout == ListLayoutMode.WATERFALL) "切换为目录树清单" else "切换为双列图文卡片墙",
                    onClick = onToggleLayout,
                    slotWidth = 28.dp,
                    slotHeight = 28.dp,
                    iconSize = 15.dp,
                    active = listLayout == ListLayoutMode.WATERFALL,
                    tint = colors.inkFaint
                )
                if (!inVaultView) {
                    SujiIconSlot(
                        icon = Icons.Rounded.Add,
                        contentDescription = sujiString(R.string.tr_main_category_new),
                        onClick = onToggleNewCategoryInput,
                        slotWidth = 28.dp,
                        slotHeight = 28.dp,
                        iconSize = 16.dp,
                        active = showNewCategoryInput,
                        tint = colors.inkFaint
                    )
                }
            }
        }

        AnimatedVisibility(visible = !inVaultView && showNewCategoryInput) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 4.dp)
                    .height(34.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.paperWarm.copy(alpha = 0.88f))
                    .border(0.75.dp, colors.accent.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                SujiSingleLineInput(
                    value = newCategoryDraft,
                    onValueChange = onNewCategoryDraftChange,
                    placeholder = "输入分类名…（A/B/C 可建多级）",
                    fontSize = 12.sp,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { onCommitNewCategory() }),
                    modifier = Modifier.weight(1f)
                )
                SujiIconSlot(
                    icon = Icons.Rounded.Check,
                    contentDescription = "确认新建分类",
                    onClick = onCommitNewCategory,
                    slotWidth = 26.dp,
                    slotHeight = 26.dp,
                    iconSize = 15.dp,
                    tint = colors.accent,
                    enabled = newCategoryDraft.isNotBlank()
                )
                SujiIconSlot(
                    icon = Icons.Rounded.Close,
                    contentDescription = sujiString(R.string.tr_common_cancel),
                    onClick = onToggleNewCategoryInput,
                    slotWidth = 26.dp,
                    slotHeight = 26.dp,
                    iconSize = 14.dp,
                    tint = colors.inkGhost
                )
            }
        }
    }
}

@Composable
private fun CategoryBreadcrumbBar(
    activeCategory: String,
    onSelectCategory: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    val isUncat = activeCategory == HomeFilterEngine.UNCATEGORIZED_KEY
    val ancestors = remember(activeCategory) {
        if (isUncat) emptyList() else NoteDisplayUtils.categoryAncestors(activeCategory)
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 3.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(colors.accentMist.copy(alpha = 0.72f))
            .border(0.65.dp, colors.accent.copy(alpha = 0.20f), RoundedCornerShape(11.dp))
            .padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            Text(
                text = "全部",
                fontSize = 11.5.sp,
                color = colors.inkFaint,
                maxLines = 1,
                softWrap = false,
                modifier = Modifier
                    .clip(RoundedCornerShape(5.dp))
                    .clickable { onSelectCategory("") }
                    .padding(horizontal = 4.dp, vertical = 2.dp)
            )
            if (isUncat) {
                Text("›", fontSize = 11.sp, color = colors.accent.copy(alpha = 0.45f))
                Text(
                    text = sujiString(R.string.tr_main_category_uncategorized),
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = colors.accent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            } else {
                ancestors.forEachIndexed { idx, path ->
                    val name = path.substringAfterLast('/')
                    val isLast = idx == ancestors.lastIndex
                    Text("›", fontSize = 11.sp, color = colors.accent.copy(alpha = 0.45f))
                    Text(
                        text = name,
                        fontSize = 11.5.sp,
                        fontWeight = if (isLast) FontWeight.Medium else FontWeight.Normal,
                        color = if (isLast) colors.accent else colors.inkSoft,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .clip(RoundedCornerShape(5.dp))
                            .then(if (!isLast) Modifier.clickable { onSelectCategory(path) } else Modifier)
                            .padding(horizontal = 3.dp, vertical = 2.dp)
                    )
                }
            }
        }
        SujiIconSlot(
            icon = Icons.Rounded.Close,
            contentDescription = "取消分类筛选",
            onClick = { onSelectCategory("") },
            slotWidth = 24.dp,
            slotHeight = 24.dp,
            iconSize = 13.dp,
            tint = colors.accent.copy(alpha = 0.72f)
        )
    }
}

/**
 * 1:1 复刻 `TagFilterRibbon.tsx` 东方印签横向筛选轨。
 */
@Composable
fun TagFilterRibbon(
    stats: List<Pair<String, Int>>,
    totalNoteCount: Int,
    selectedTags: Set<String>,
    multiSelect: Boolean,
    isWaterfall: Boolean,
    onToggleTag: (String) -> Unit,
    onClearTags: () -> Unit,
    onToggleMultiSelect: () -> Unit
) {
    val colors = LocalSujiColors.current
    if (stats.isEmpty()) {
        if (!isWaterfall) return
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 3.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(colors.paperWarm.copy(alpha = 0.58f))
                .border(0.6.dp, colors.paperDeep.copy(alpha = 0.40f), RoundedCornerShape(10.dp))
                .padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Text("#", fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 11.sp, color = colors.accent)
            Text(
                text = "正文写 #标签 或长按卡片「管理印签」，即可一键筛选",
                fontSize = 10.5.sp,
                color = colors.inkGhost,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        return
    }

    val hasFilter = selectedTags.isNotEmpty()
    val selectedLower = remember(selectedTags) { selectedTags.map { it.lowercase() }.toSet() }

    LazyRow(
        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
        contentPadding = PaddingValues(horizontal = SujiTokens.PageHorizontalPadding),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        item(key = "__all__") {
            val fontFamily = LocalSujiFontFamily.current
            val pillShape = RoundedCornerShape(SujiTokens.PillRadius)
            Row(
                modifier = Modifier
                    .height(26.dp)
                    .clip(pillShape)
                    .background(if (!hasFilter) colors.accent else colors.paperWarm.copy(alpha = 0.85f))
                    .then(
                        if (hasFilter) Modifier.border(0.7.dp, colors.paperDeep.copy(alpha = 0.65f), pillShape) else Modifier
                    )
                    .clickable(onClick = onClearTags)
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(3.5.dp)) {
                    Text(
                        text = "全部",
                        style = sujiTightTextStyle(
                            fontFamily = fontFamily,
                            fontSize = 11.sp,
                            lineHeight = 13.sp,
                            color = if (!hasFilter) colors.onAccent else colors.inkFaint,
                            fontWeight = if (!hasFilter) FontWeight.Medium else FontWeight.Normal
                        ),
                        maxLines = 1,
                        softWrap = false,
                        modifier = Modifier.alignByBaseline()
                    )
                    Text(
                        text = "$totalNoteCount",
                        style = sujiTightTextStyle(
                            fontFamily = fontFamily,
                            fontSize = 9.5.sp,
                            lineHeight = 11.sp,
                            color = if (!hasFilter) colors.onAccent.copy(alpha = 0.80f) else colors.inkGhost
                        ).copy(fontFeatureSettings = "tnum"),
                        maxLines = 1,
                        softWrap = false,
                        modifier = Modifier.alignByBaseline()
                    )
                }
            }
        }

        items(stats, key = { it.first }) { (tag, count) ->
            OrientalTagPill(
                tag = tag,
                count = count,
                active = selectedLower.contains(tag.lowercase()),
                onClick = { onToggleTag(tag) }
            )
        }

        if (stats.size >= 2) {
            item(key = "__multi__") {
                SujiPill(
                    text = "多选",
                    icon = Icons.Rounded.DoneAll,
                    height = 26.dp,
                    tinted = multiSelect,
                    onClick = onToggleMultiSelect
                )
            }
        }
    }
}
