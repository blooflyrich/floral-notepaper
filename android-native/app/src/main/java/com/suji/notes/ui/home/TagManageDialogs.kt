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
import androidx.compose.material.icons.automirrored.rounded.DriveFileMove
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.DriveFileRenameOutline
import androidx.compose.material.icons.rounded.Merge
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarOutline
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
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
import com.suji.notes.ui.design.SujiCompactSwitch
import com.suji.notes.ui.design.SujiIconSlot
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.design.SujiSingleLineInput
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.normalizeTag

sealed interface TagManageDialogState {
    data class QuickActions(val tag: String) : TagManageDialogState
    data class Group(val tag: String) : TagManageDialogState
    data class Rename(val tag: String) : TagManageDialogState
    data class Merge(val tag: String) : TagManageDialogState
    data class Delete(val tag: String) : TagManageDialogState
}

@Composable
fun TagManageDialogsHost(
    state: TagManageDialogState?,
    allTagStats: List<Pair<String, Int>>,
    pinnedTags: List<String>,
    scopedNotes: List<NoteMetadata>,
    onStateChange: (TagManageDialogState?) -> Unit,
    onTogglePinTag: (String) -> Unit,
    onMovePinnedTag: (String, Int) -> Unit,
    onRenameTag: (oldTag: String, newTag: String, includeChildren: Boolean, isMerge: Boolean) -> Unit,
    onDeleteTag: (tag: String, includeChildren: Boolean) -> Unit
) {
    when (state) {
        null -> Unit
        is TagManageDialogState.QuickActions -> TagQuickActionDialog(
            tag = state.tag,
            pinnedTags = pinnedTags,
            onDismiss = { onStateChange(null) },
            onTogglePin = { onTogglePinTag(state.tag); onStateChange(null) },
            onMovePinned = { delta -> onMovePinnedTag(state.tag, delta); onStateChange(null) },
            onOpenGroup = { onStateChange(TagManageDialogState.Group(state.tag)) },
            onOpenRename = { onStateChange(TagManageDialogState.Rename(state.tag)) },
            onOpenMerge = { onStateChange(TagManageDialogState.Merge(state.tag)) },
            onOpenDelete = { onStateChange(TagManageDialogState.Delete(state.tag)) }
        )
        is TagManageDialogState.Group -> TagGroupDialog(
            tag = state.tag,
            allTagStats = allTagStats,
            scopedNotes = scopedNotes,
            onDismiss = { onStateChange(null) },
            onConfirm = { newTag, isMerge ->
                onStateChange(null)
                onRenameTag(state.tag, newTag, true, isMerge)
            }
        )
        is TagManageDialogState.Rename -> TagRenameDialog(
            tag = state.tag,
            allTagStats = allTagStats,
            scopedNotes = scopedNotes,
            onDismiss = { onStateChange(null) },
            onConfirm = { newTag, includeChildren, isMerge ->
                onStateChange(null)
                onRenameTag(state.tag, newTag, includeChildren, isMerge)
            }
        )
        is TagManageDialogState.Merge -> TagMergeDialog(
            tag = state.tag,
            allTagStats = allTagStats,
            scopedNotes = scopedNotes,
            onDismiss = { onStateChange(null) },
            onConfirm = { targetTag, includeChildren ->
                onStateChange(null)
                onRenameTag(state.tag, targetTag, includeChildren, true)
            }
        )
        is TagManageDialogState.Delete -> TagDeleteDialog(
            tag = state.tag,
            allTagStats = allTagStats,
            scopedNotes = scopedNotes,
            onDismiss = { onStateChange(null) },
            onConfirm = { includeChildren ->
                onStateChange(null)
                onDeleteTag(state.tag, includeChildren)
            }
        )
    }
}

@Composable
private fun TagQuickActionDialog(
    tag: String,
    pinnedTags: List<String>,
    onDismiss: () -> Unit,
    onTogglePin: () -> Unit,
    onMovePinned: (Int) -> Unit,
    onOpenGroup: () -> Unit,
    onOpenRename: () -> Unit,
    onOpenMerge: () -> Unit,
    onOpenDelete: () -> Unit
) {
    val colors = LocalSujiColors.current
    val pinIdx = remember(pinnedTags, tag) { pinnedTags.indexOfFirst { it.equals(tag, ignoreCase = true) } }
    val isPinned = pinIdx >= 0

    Dialog(onDismissRequest = onDismiss) {
        TagDialogCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                OrientalTagPill(tag = tag, pinned = isPinned)
                SujiIconSlot(Icons.Rounded.Close, "关闭", onDismiss, slotWidth = 28.dp, slotHeight = 28.dp, iconSize = 16.dp)
            }
            TagActionRow(
                icon = if (isPinned) Icons.Rounded.StarOutline else Icons.Rounded.Star,
                label = sujiString(if (isPinned) R.string.tr_tags_unpin else R.string.tr_tags_pin),
                tint = colors.accent,
                onClick = onTogglePin
            )
            if (isPinned && pinnedTags.size > 1) {
                if (pinIdx > 0) {
                    TagActionRow(Icons.Rounded.ArrowUpward, sujiString(R.string.tr_tags_move_earlier), colors.inkSoft) { onMovePinned(-1) }
                }
                if (pinIdx < pinnedTags.lastIndex) {
                    TagActionRow(Icons.Rounded.ArrowDownward, sujiString(R.string.tr_tags_move_later), colors.inkSoft) { onMovePinned(1) }
                }
            }
            TagActionRow(Icons.AutoMirrored.Rounded.DriveFileMove, sujiString(R.string.tr_tags_group_into), colors.ink, onOpenGroup)
            TagActionRow(Icons.Rounded.DriveFileRenameOutline, sujiString(R.string.tr_tags_rename), colors.ink, onOpenRename)
            TagActionRow(Icons.Rounded.Merge, sujiString(R.string.tr_tags_merge_into), colors.ink, onOpenMerge)
            HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.45f), thickness = 0.6.dp)
            TagActionRow(Icons.Rounded.DeleteOutline, sujiString(R.string.tr_tags_delete), colors.danger, onOpenDelete)
        }
    }
}

@Composable
private fun TagRenameDialog(
    tag: String,
    allTagStats: List<Pair<String, Int>>,
    scopedNotes: List<NoteMetadata>,
    onDismiss: () -> Unit,
    onConfirm: (newTag: String, includeChildren: Boolean, isMerge: Boolean) -> Unit
) {
    val colors = LocalSujiColors.current
    var draft by remember(tag) { mutableStateOf(tag) }
    val childCount = remember(allTagStats, tag) { TagOrganizerEngine.countChildTags(allTagStats, tag) }
    var includeChildren by remember(tag) { mutableStateOf(true) }

    val cleanDraft = remember(draft) { normalizeTag(draft) }
    val willMerge = remember(cleanDraft, tag, allTagStats) {
        cleanDraft.isNotEmpty() &&
            !cleanDraft.equals(tag, ignoreCase = true) &&
            allTagStats.any { it.first.equals(cleanDraft, ignoreCase = true) }
    }
    val cascade = childCount > 0 && includeChildren
    val affected = remember(scopedNotes, tag, cascade) {
        TagOrganizerEngine.countAffectedNotesForTag(scopedNotes, tag, cascade)
    }
    val canCommit = cleanDraft.isNotEmpty() && cleanDraft != tag

    Dialog(onDismissRequest = onDismiss) {
        TagDialogCard {
            DialogTitleRow(sujiString(R.string.tr_tags_rename_title), onDismiss)
            OrientalTagPill(tag = tag)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(36.dp)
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
                    placeholder = sujiString(R.string.tr_tags_rename_placeholder),
                    fontSize = 12.5.sp,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (canCommit) onConfirm(cleanDraft, cascade, willMerge) }),
                    modifier = Modifier.weight(1f)
                )
            }
            if (willMerge) {
                Text(
                    text = sujiString(R.string.tr_tags_rename_will_merge, cleanDraft),
                    fontSize = 11.sp,
                    color = colors.accent,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.accentMist.copy(alpha = 0.72f))
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }
            if (childCount > 0) {
                IncludeChildrenSwitchRow(
                    label = sujiString(R.string.tr_tags_rename_include_children, childCount),
                    checked = includeChildren,
                    onCheckedChange = { includeChildren = it }
                )
            }
            Text(sujiString(R.string.tr_tags_rename_affected_hint, affected), fontSize = 11.sp, color = colors.inkGhost)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                SujiPill(
                    text = sujiString(R.string.tr_tags_rename_confirm),
                    filled = canCommit,
                    onClick = { if (canCommit) onConfirm(cleanDraft, cascade, willMerge) }
                )
            }
        }
    }
}

@Composable
private fun TagMergeDialog(
    tag: String,
    allTagStats: List<Pair<String, Int>>,
    scopedNotes: List<NoteMetadata>,
    onDismiss: () -> Unit,
    onConfirm: (targetTag: String, includeChildren: Boolean) -> Unit
) {
    val colors = LocalSujiColors.current
    var query by remember(tag) { mutableStateOf("") }
    var selectedTarget by remember(tag) { mutableStateOf("") }
    val childCount = remember(allTagStats, tag) { TagOrganizerEngine.countChildTags(allTagStats, tag) }
    var includeChildren by remember(tag) { mutableStateOf(true) }
    val cascade = childCount > 0 && includeChildren

    val candidates = remember(allTagStats, tag, query, cascade) {
        val oldLower = tag.lowercase()
        val prefix = "$oldLower/"
        val q = query.trim().trimStart('#').lowercase()
        allTagStats.filter { (candidate, _) ->
            val lower = candidate.lowercase()
            lower != oldLower && (!cascade || !lower.startsWith(prefix)) && (q.isEmpty() || lower.contains(q))
        }
    }
    val affected = remember(scopedNotes, tag, cascade) {
        TagOrganizerEngine.countAffectedNotesForTag(scopedNotes, tag, cascade)
    }

    Dialog(onDismissRequest = onDismiss) {
        TagDialogCard {
            DialogTitleRow(sujiString(R.string.tr_tags_merge_title), onDismiss)
            Text(sujiString(R.string.tr_tags_merge_desc, tag), fontSize = 11.5.sp, color = colors.inkSoft)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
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
                    value = query,
                    onValueChange = { query = it },
                    placeholder = sujiString(R.string.tr_tags_search_placeholder),
                    fontSize = 12.sp,
                    modifier = Modifier.weight(1f)
                )
            }
            if (candidates.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 18.dp), contentAlignment = Alignment.Center) {
                    Text(sujiString(R.string.tr_tags_merge_no_target), fontSize = 11.5.sp, color = colors.inkGhost)
                }
            } else {
                FlowRow(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 170.dp).verticalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    candidates.forEach { (candidate, count) ->
                        OrientalTagPill(
                            tag = candidate,
                            count = count,
                            active = selectedTarget.equals(candidate, ignoreCase = true),
                            onClick = { selectedTarget = candidate }
                        )
                    }
                }
            }
            if (childCount > 0) {
                IncludeChildrenSwitchRow(
                    label = sujiString(R.string.tr_tags_rename_include_children, childCount),
                    checked = includeChildren,
                    onCheckedChange = { includeChildren = it }
                )
            }
            Text(sujiString(R.string.tr_tags_rename_affected_hint, affected), fontSize = 11.sp, color = colors.inkGhost)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                SujiPill(
                    text = sujiString(R.string.tr_tags_merge_confirm),
                    filled = selectedTarget.isNotEmpty(),
                    onClick = { if (selectedTarget.isNotEmpty()) onConfirm(selectedTarget, cascade) }
                )
            }
        }
    }
}

@Composable
private fun TagDeleteDialog(
    tag: String,
    allTagStats: List<Pair<String, Int>>,
    scopedNotes: List<NoteMetadata>,
    onDismiss: () -> Unit,
    onConfirm: (includeChildren: Boolean) -> Unit
) {
    val colors = LocalSujiColors.current
    val childCount = remember(allTagStats, tag) { TagOrganizerEngine.countChildTags(allTagStats, tag) }
    var includeChildren by remember(tag) { mutableStateOf(true) }
    val cascade = childCount > 0 && includeChildren
    val affected = remember(scopedNotes, tag, cascade) {
        TagOrganizerEngine.countAffectedNotesForTag(scopedNotes, tag, cascade)
    }

    Dialog(onDismissRequest = onDismiss) {
        TagDialogCard {
            DialogTitleRow(sujiString(R.string.tr_tags_delete_title), onDismiss)
            OrientalTagPill(tag = tag)
            Text(sujiString(R.string.tr_tags_delete_desc, affected, tag), fontSize = 12.sp, color = colors.inkSoft)
            if (childCount > 0) {
                IncludeChildrenSwitchRow(
                    label = sujiString(R.string.tr_tags_delete_include_children, childCount),
                    checked = includeChildren,
                    onCheckedChange = { includeChildren = it }
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically
            ) {
                SujiPill(text = sujiString(R.string.tr_common_cancel), onClick = onDismiss)
                SujiPill(
                    text = sujiString(R.string.tr_tags_delete_confirm),
                    borderColor = colors.danger.copy(alpha = 0.58f),
                    onClick = { onConfirm(cascade) }
                )
            }
        }
    }
}

@Composable
internal fun DialogTitleRow(title: String, onDismiss: () -> Unit) {
    val colors = LocalSujiColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        Text(title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        SujiIconSlot(Icons.Rounded.Close, "关闭", onDismiss, slotWidth = 28.dp, slotHeight = 28.dp, iconSize = 16.dp)
    }
}

@Composable
private fun IncludeChildrenSwitchRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val colors = LocalSujiColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, fontSize = 11.5.sp, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        SujiCompactSwitch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
private fun TagActionRow(icon: ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(16.dp))
        Text(label, fontSize = 13.sp, color = tint, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun TagDialogCard(content: @Composable () -> Unit) {
    val colors = LocalSujiColors.current
    val shape = RoundedCornerShape(20.dp)
    Column(modifier = Modifier.widthIn(max = 340.dp).fillMaxWidth().clip(shape).background(colors.paper).border(0.8.dp, colors.paperDeep.copy(alpha = 0.75f), shape).padding(16.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) { content() }
}
