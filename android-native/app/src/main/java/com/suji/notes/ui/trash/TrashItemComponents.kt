package com.suji.notes.ui.trash

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiPill
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.SujiTokens

internal enum class TrashConfirmMode { NONE, EMPTY_ALL, BATCH_PURGE }

/**
 * 回收站顶部确认条与批量管理操作栏。
 */
@Composable
internal fun TrashActionBanners(
    itemCount: Int,
    selectMode: Boolean,
    selectedCount: Int,
    allSelected: Boolean,
    confirmMode: TrashConfirmMode,
    batchBusy: Boolean,
    onToggleSelectAll: () -> Unit,
    onDismissConfirm: () -> Unit,
    onConfirmEmptyAll: () -> Unit,
    onBatchRestore: () -> Unit,
    onRequestBatchPurge: () -> Unit,
    onConfirmBatchPurge: () -> Unit
) {
    val colors = LocalSujiColors.current
    if (confirmMode == TrashConfirmMode.EMPTY_ALL && itemCount > 0) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 8.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(colors.danger.copy(alpha = if (colors.isDark) 0.16f else 0.08f))
                .border(0.8.dp, colors.danger.copy(alpha = 0.38f), RoundedCornerShape(12.dp))
                .padding(11.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = sujiString(R.string.tr_main_trash_empty_all_confirm, itemCount),
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = colors.danger
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                SujiPill(text = sujiString(R.string.tr_common_cancel), height = 28.dp, onClick = if (!batchBusy) onDismissConfirm else null)
                Box(Modifier.size(8.dp))
                TrashDangerButton(
                    text = if (batchBusy) sujiString(R.string.tr_common_processing) else sujiString(R.string.tr_main_trash_confirm_empty_all),
                    enabled = !batchBusy,
                    onClick = onConfirmEmptyAll
                )
            }
        }
    }

    if (selectMode && itemCount > 0) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.paperWarm.copy(alpha = 0.65f))
                .padding(horizontal = SujiTokens.PageHorizontalPadding, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                SujiPill(
                    text = if (allSelected) sujiString(R.string.tr_main_trash_unselect_all) else sujiString(R.string.tr_main_trash_select_all),
                    height = 28.dp,
                    onClick = if (!batchBusy) onToggleSelectAll else null
                )
                Text(
                    text = sujiString(R.string.tr_main_trash_selected_count, selectedCount),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = colors.inkFaint,
                    modifier = Modifier.weight(1f)
                )
                SujiPill(
                    text = sujiString(R.string.tr_main_trash_batch_restore),
                    height = 28.dp,
                    tinted = selectedCount > 0,
                    onClick = if (!batchBusy && selectedCount > 0) onBatchRestore else null
                )
                TrashDangerButton(
                    text = sujiString(R.string.tr_main_trash_batch_purge),
                    enabled = !batchBusy && selectedCount > 0,
                    onClick = onRequestBatchPurge
                )
            }
            if (confirmMode == TrashConfirmMode.BATCH_PURGE && selectedCount > 0) {
                HorizontalDivider(color = colors.danger.copy(alpha = 0.25f), thickness = 0.6.dp)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = sujiString(R.string.tr_main_trash_batch_purge_confirm, selectedCount),
                        fontSize = 11.5.sp,
                        color = colors.danger,
                        modifier = Modifier.weight(1f)
                    )
                    SujiPill(text = sujiString(R.string.tr_common_cancel), height = 26.dp, onClick = if (!batchBusy) onDismissConfirm else null)
                    TrashDangerButton(text = sujiString(R.string.tr_main_trash_confirm_purge), enabled = !batchBusy, onClick = onConfirmBatchPurge)
                }
            }
        }
        HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.40f), thickness = 0.6.dp)
    }
}

/**
 * 回收站单条笔记卡片（自动遮蔽防窥摘要、多选勾选与二次确认彻底删除）。
 */
@Composable
internal fun TrashNoteCard(
    note: NoteMetadata,
    selectMode: Boolean,
    checked: Boolean,
    confirmPurge: Boolean,
    busy: Boolean,
    onToggleSelect: () -> Unit,
    onRestore: () -> Unit,
    onRequestPurge: () -> Unit,
    onCancelPurge: () -> Unit,
    onConfirmPurge: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val shape = RoundedCornerShape(13.dp)
    val bg = if (selectMode && checked) colors.accentMist.copy(alpha = 0.78f) else colors.cardSurface
    val stroke = if (selectMode && checked) colors.accent.copy(alpha = 0.55f) else colors.paperDeep.copy(alpha = 0.55f)
    val title = TrashPrivacyFilter.safeDisplayTitle(note)
    val preview = TrashPrivacyFilter.safeDisplayPreview(
        note = note,
        maskedLabel = sujiString(R.string.tr_main_trash_masked_preview),
        blankLabel = sujiString(R.string.tr_common_blank_note)
    )

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(bg)
            .border(if (selectMode && checked) 1.dp else 0.65.dp, stroke, shape)
            .then(if (selectMode) Modifier.clickable(onClick = onToggleSelect) else Modifier)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (selectMode) {
                Box(
                    modifier = Modifier
                        .padding(top = 2.dp)
                        .size(19.dp)
                        .clip(CircleShape)
                        .background(if (checked) colors.accent else colors.paperWarm)
                        .border(1.dp, if (checked) colors.accent else colors.paperDeep, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    if (checked) Icon(Icons.Rounded.Check, null, tint = colors.onAccent, modifier = Modifier.size(12.dp))
                }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(
                        text = title,
                        style = sujiTightTextStyle(fontFamily, 13.5.sp, 18.sp, colors.ink, FontWeight.SemiBold),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    if (note.isVault) {
                        Icon(Icons.Rounded.Lock, null, tint = colors.accent, modifier = Modifier.size(12.dp))
                    } else if (note.isMasked) {
                        Icon(Icons.Rounded.VisibilityOff, null, tint = colors.inkFaint, modifier = Modifier.size(12.dp))
                    }
                }
                Text(
                    text = preview,
                    fontSize = 11.5.sp,
                    color = colors.inkFaint,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = TrashPrivacyFilter.formatDeletedAt(note.deletedAt),
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.sp,
                        color = colors.inkGhost
                    )
                    if (note.category.isNotBlank()) {
                        Text("· ${note.category}", fontSize = 10.sp, color = colors.inkGhost, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }

        if (!selectMode) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)
            ) {
                if (confirmPurge) {
                    Text(
                        text = sujiString(R.string.tr_main_trash_purge_confirm),
                        fontSize = 11.sp,
                        color = colors.danger,
                        modifier = Modifier.weight(1f)
                    )
                    SujiPill(text = sujiString(R.string.tr_common_cancel), height = 27.dp, onClick = onCancelPurge)
                    TrashDangerButton(text = sujiString(R.string.tr_main_trash_confirm_purge), enabled = !busy, onClick = onConfirmPurge)
                } else {
                    SujiPill(
                        text = sujiString(R.string.tr_main_trash_restore),
                        height = 27.dp,
                        tinted = true,
                        onClick = if (!busy) onRestore else null
                    )
                    SujiPill(
                        text = sujiString(R.string.tr_main_trash_purge),
                        height = 27.dp,
                        borderColor = colors.danger.copy(alpha = 0.42f),
                        onClick = if (!busy) onRequestPurge else null
                    )
                }
            }
        }
    }
}

@Composable
internal fun TrashDangerButton(
    text: String,
    enabled: Boolean,
    onClick: () -> Unit
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    val bg = if (enabled) colors.danger else colors.danger.copy(alpha = 0.35f)
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(SujiTokens.PillRadius))
            .background(bg)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = text,
            style = sujiTightTextStyle(fontFamily, 11.sp, 14.sp, Color.White, FontWeight.Medium),
            maxLines = 1,
            softWrap = false
        )
    }
}
