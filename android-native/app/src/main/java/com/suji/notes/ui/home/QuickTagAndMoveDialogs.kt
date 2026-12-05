package com.suji.notes.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.FolderOff
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.TagPigments
import com.suji.notes.ui.theme.normalizeTag

/**
 * 1:1 复刻 `QuickTagModal.tsx`：长按浮卡直达「管理印签」，点选/回车即刻写盘并实时刷新瀑布流。
 */
@Composable
fun QuickTagDialog(
    note: NoteMetadata,
    allTagStats: List<Pair<String, Int>>,
    onDismiss: () -> Unit,
    onSaveTags: (String, List<String>) -> Unit
) {
    val colors = LocalSujiColors.current
    var draft by remember(note.id) { mutableStateOf("") }
    var currentTags by remember(note.id, note.tags) { mutableStateOf(note.tags.map(::normalizeTag).filter { it.isNotEmpty() }) }
    val currentLower = remember(currentTags) { currentTags.map { it.lowercase() }.toSet() }

    val candidates = remember(allTagStats, currentTags) {
        val map = LinkedHashMap<String, Pair<String, Int?>>()
        allTagStats.forEach { (tag, cnt) -> map[tag.lowercase()] = tag to cnt }
        currentTags.forEach { t -> map.putIfAbsent(t.lowercase(), t to null) }
        if (map.size < 6) {
            TagPigments.STARTER_SUGGESTIONS.forEach { s -> map.putIfAbsent(s.lowercase(), s to null) }
        }
        map.values.toList()
    }

    fun toggle(tag: String) {
        val next = if (currentLower.contains(tag.lowercase())) {
            currentTags.filterNot { it.equals(tag, ignoreCase = true) }
        } else {
            currentTags + tag
        }
        currentTags = next
        onSaveTags(note.id, next)
    }

    fun commitDraft() {
        val clean = normalizeTag(draft)
        if (clean.isEmpty()) return
        if (!currentLower.contains(clean.lowercase())) {
            val next = currentTags + clean
            currentTags = next
            onSaveTags(note.id, next)
        }
        draft = ""
    }

    Dialog(onDismissRequest = onDismiss) {
        DialogSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("管理印签", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                    Text(
                        text = note.title.ifBlank { sujiString(R.string.tr_common_untitled_note) },
                        fontSize = 11.sp,
                        color = colors.inkGhost,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                SujiIconSlot(Icons.Rounded.Close, "关闭", onDismiss, slotWidth = 28.dp, slotHeight = 28.dp, iconSize = 16.dp)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .height(34.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.paperWarm)
                        .border(0.7.dp, colors.paperDeep, RoundedCornerShape(10.dp))
                        .padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Text("#", fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = colors.accent)
                    SujiSingleLineInput(
                        value = draft,
                        onValueChange = { draft = it },
                        placeholder = "输入新印签（如 交易/早盘）…",
                        fontSize = 12.sp,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { commitDraft() }),
                        modifier = Modifier.weight(1f)
                    )
                }
                SujiPill(
                    text = "添加",
                    height = 34.dp,
                    filled = normalizeTag(draft).isNotEmpty(),
                    onClick = ::commitDraft
                )
            }

            Text(
                text = "点选切换印签（已选 ${currentTags.size} 个）",
                fontFamily = FontFamily.Monospace,
                fontSize = 10.5.sp,
                color = colors.inkGhost
            )

            FlowRow(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 180.dp)
                    .verticalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                candidates.forEach { (tag, count) ->
                    OrientalTagPill(
                        tag = tag,
                        count = count,
                        active = currentLower.contains(tag.lowercase()),
                        onClick = { toggle(tag) }
                    )
                }
            }
        }
    }
}

/**
 * 移动笔记到目标分类弹窗（支持移回未分类、选择多级分类或直接输入新建分类路径）。
 */
@Composable
fun MoveCategoryDialog(
    note: NoteMetadata,
    categories: List<String>,
    scopedNotes: List<NoteMetadata>,
    onDismiss: () -> Unit,
    onSelectCategory: (String, String) -> Unit
) {
    val colors = LocalSujiColors.current
    val flatNodes = remember(scopedNotes, categories) {
        NoteDisplayUtils.flattenCategoryTree(NoteDisplayUtils.buildCategoryTree(scopedNotes, categories))
    }
    var customPath by remember { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss) {
        DialogSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("移动分类", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                SujiIconSlot(Icons.Rounded.Close, "关闭", onDismiss, slotWidth = 28.dp, slotHeight = 28.dp, iconSize = 16.dp)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(34.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.paperWarm)
                        .border(0.7.dp, colors.paperDeep, RoundedCornerShape(10.dp))
                        .padding(horizontal = 10.dp),
                    contentAlignment = Alignment.CenterStart
                ) {
                    SujiSingleLineInput(
                        value = customPath,
                        onValueChange = { customPath = it },
                        placeholder = "输入新分类路径（A/B）…",
                        fontSize = 12.sp,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = {
                            if (customPath.isNotBlank()) {
                                onSelectCategory(note.id, customPath)
                                onDismiss()
                            }
                        })
                    )
                }
                SujiPill(
                    text = "移入",
                    height = 34.dp,
                    filled = customPath.isNotBlank(),
                    onClick = {
                        if (customPath.isNotBlank()) {
                            onSelectCategory(note.id, customPath)
                            onDismiss()
                        }
                    }
                )
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 260.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                MoveCategoryItemRow(
                    label = sujiString(R.string.tr_main_category_uncategorized),
                    selected = note.category.isBlank(),
                    depth = 0,
                    isUncat = true,
                    onClick = {
                        onSelectCategory(note.id, "")
                        onDismiss()
                    }
                )
                flatNodes.forEach { node ->
                    MoveCategoryItemRow(
                        label = node.name,
                        selected = note.category == node.path,
                        depth = node.depth,
                        isUncat = false,
                        onClick = {
                            onSelectCategory(note.id, node.path)
                            onDismiss()
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun MoveCategoryItemRow(
    label: String,
    selected: Boolean,
    depth: Int,
    isUncat: Boolean,
    onClick: () -> Unit
) {
    val colors = LocalSujiColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = (depth * 14).dp)
            .height(36.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) colors.accentMist else colors.paper.copy(alpha = 0f))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(
            imageVector = if (isUncat) Icons.Rounded.FolderOff else Icons.Rounded.Folder,
            contentDescription = null,
            tint = if (selected) colors.accent else colors.inkFaint,
            modifier = Modifier.size(15.dp)
        )
        Text(
            text = label,
            fontSize = 12.5.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) colors.accent else colors.ink,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        if (selected) {
            Icon(Icons.Rounded.Check, null, tint = colors.accent, modifier = Modifier.size(14.dp))
        }
    }
}

/**
 * 长按目录行弹出的分类重命名 / 删除管理弹窗。
 */
@Composable
fun CategoryManageDialog(
    categoryPath: String,
    onDismiss: () -> Unit,
    onRename: (String) -> Unit,
    onDelete: () -> Unit
) {
    val colors = LocalSujiColors.current
    var draft by remember(categoryPath) { mutableStateOf(categoryPath) }
    var confirmDelete by remember(categoryPath) { mutableStateOf(false) }

    Dialog(onDismissRequest = onDismiss) {
        DialogSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("管理分类", fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                SujiIconSlot(Icons.Rounded.Close, "关闭", onDismiss, slotWidth = 28.dp, slotHeight = 28.dp, iconSize = 16.dp)
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(36.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.paperWarm)
                    .border(0.7.dp, colors.paperDeep, RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                SujiSingleLineInput(
                    value = draft,
                    onValueChange = { draft = it },
                    placeholder = "输入分类路径…",
                    fontSize = 12.5.sp,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = {
                        if (draft.isNotBlank()) onRename(draft)
                    })
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                SujiPill(
                    text = sujiString(R.string.tr_main_category_rename),
                    filled = draft.trim().isNotEmpty() && draft.trim() != categoryPath,
                    onClick = { if (draft.trim().isNotEmpty()) onRename(draft) }
                )
            }
            HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.45f), thickness = 0.6.dp)
            if (confirmDelete) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "删除后分类内笔记保留在未分类",
                        fontSize = 11.sp,
                        color = colors.danger,
                        modifier = Modifier.weight(1f)
                    )
                    SujiPill(
                        text = sujiString(R.string.tr_main_category_confirm_delete_action),
                        borderColor = colors.danger.copy(alpha = 0.55f),
                        onClick = onDelete
                    )
                }
            } else {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { confirmDelete = true }
                        .padding(vertical = 7.dp, horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(7.dp)
                ) {
                    Icon(Icons.Rounded.DeleteOutline, null, tint = colors.danger, modifier = Modifier.size(16.dp))
                    Text(sujiString(R.string.tr_main_category_delete), fontSize = 13.sp, color = colors.danger)
                }
            }
        }
    }
}

@Composable
private fun DialogSurfaceCard(content: @Composable () -> Unit) {
    val colors = LocalSujiColors.current
    val shape = RoundedCornerShape(20.dp)
    Column(
        modifier = Modifier
            .widthIn(max = 340.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(colors.paper)
            .border(0.8.dp, colors.paperDeep.copy(alpha = 0.75f), shape)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(11.dp)
    ) {
        content()
    }
}
