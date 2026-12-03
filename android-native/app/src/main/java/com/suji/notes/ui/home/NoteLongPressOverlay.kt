package com.suji.notes.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.DriveFileMove
import androidx.compose.material.icons.automirrored.rounded.Label
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.FileUpload
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.VisibilityOff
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import java.io.File

/**
 * 1:1 复刻 v3.1.2 方案 2A — Apple iOS 原生悬浮聚焦液态玻璃长按浮卡：
 * - 背景柔和暗幕，点击空白或物理返回即退（无冗余顶部横条与右上角 ×）；
 * - 上方聚焦浮起当前笔记的迷你液态玻璃预览卡；
 * - 下方紧贴 262dp 宽 4 层光学液态玻璃悬浮菜单；隐私未开启态一律中性无绿底误导，仅激活态亮竹青 ✓。
 */
@Composable
fun NoteLongPressOverlay(
    note: NoteMetadata?,
    dockHaze: HazeState,
    resolveCoverFile: (String) -> File,
    onDismiss: () -> Unit,
    onSetPrivacy: (String, String) -> Unit,
    onTogglePin: (String) -> Unit,
    onOpenTags: (NoteMetadata) -> Unit,
    onOpenMoveCategory: (NoteMetadata) -> Unit,
    onOpenPoster: (NoteMetadata) -> Unit,
    onExportMarkdown: (NoteMetadata) -> Unit,
    onDeleteNote: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    if (note != null) {
        BackHandler(onBack = onDismiss)
    }

    AnimatedVisibility(
        visible = note != null,
        enter = fadeIn(tween(150)) + scaleIn(tween(180, easing = SujiTokens.EaseOut), initialScale = 0.94f),
        exit = fadeOut(tween(130)) + scaleOut(tween(130), targetScale = 0.96f)
    ) {
        val current = note ?: return@AnimatedVisibility
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.ink.copy(alpha = if (colors.isDark) 0.50f else 0.28f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss
                )
                .padding(horizontal = 20.dp, vertical = 28.dp),
            contentAlignment = Alignment.Center
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 300.dp)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {}
                    ),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FocusedMiniNotePreviewCard(
                    note = current,
                    dockHaze = dockHaze,
                    resolveCoverFile = resolveCoverFile
                )

                FocusedGlassActionMenu(
                    note = current,
                    dockHaze = dockHaze,
                    onDismiss = onDismiss,
                    onSetPrivacy = onSetPrivacy,
                    onTogglePin = onTogglePin,
                    onOpenTags = onOpenTags,
                    onOpenMoveCategory = onOpenMoveCategory,
                    onOpenPoster = onOpenPoster,
                    onExportMarkdown = onExportMarkdown,
                    onDeleteNote = onDeleteNote
                )
            }
        }
    }
}

@Composable
private fun FocusedMiniNotePreviewCard(
    note: NoteMetadata,
    dockHaze: HazeState,
    resolveCoverFile: (String) -> File
) {
    val colors = LocalSujiColors.current
    val context = LocalContext.current
    val untitled = sujiString(R.string.tr_common_untitled_note)
    val blankLabel = sujiString(R.string.tr_common_blank_note)
    val uncatLabel = sujiString(R.string.tr_main_category_uncategorized)

    val coverRef = note.coverImage?.takeIf { !note.isMasked && it.isNotBlank() }
    var imgFailed by remember(coverRef) { mutableStateOf(false) }

    val titleText = remember(note.title, note.preview, note.privacy, untitled) {
        NoteDisplayUtils.getDisplayTitle(note, untitledLabel = untitled)
    }
    val previewText = remember(note.preview, note.hasAudio, blankLabel) {
        NoteDisplayUtils.displayPreview(note.preview).ifEmpty { if (note.hasAudio) "语音记录" else blankLabel }
    }
    val visibleTags = remember(note.tags) { note.tags.take(3) }

    SujiGlassSurface(
        hazeState = dockHaze,
        shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
        elevation = 14.dp,
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (coverRef != null && !imgFailed) {
                val model = remember(coverRef) {
                    if (coverRef.startsWith("http", true)) coverRef else resolveCoverFile(coverRef)
                }
                AsyncImage(
                    model = ImageRequest.Builder(context).data(model).memoryCacheKey(coverRef).build(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    onError = { imgFailed = true },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 118.dp)
                        .background(colors.paperDeep.copy(alpha = 0.25f))
                )
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.30f), thickness = 0.6.dp)
            }

            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = titleText,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.ink,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (note.isMasked || note.isVault) {
                        NoteMiniBadge(if (note.isVault) "暗匣" else "防窥", Icons.Rounded.Lock)
                    }
                }

                if (note.isMasked) {
                    MaskedCardSeal(compact = true)
                } else {
                    Text(
                        text = previewText,
                        fontSize = 11.5.sp,
                        lineHeight = 17.sp,
                        color = colors.inkFaint,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                if (visibleTags.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        visibleTags.forEach { tag ->
                            OrientalTagPill(tag = tag, compact = true, modifier = Modifier.widthIn(max = 96.dp))
                        }
                    }
                }

                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.30f), thickness = 0.5.dp)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = note.category.ifBlank { uncatLabel },
                        fontSize = 10.5.sp,
                        color = colors.inkGhost,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "${NoteDisplayUtils.formatShortDate(note.updatedAt)} · ${sujiString(R.string.tr_common_word_count, note.wordCount)}",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.sp,
                        color = colors.inkGhost,
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}

@Composable
private fun FocusedGlassActionMenu(
    note: NoteMetadata,
    dockHaze: HazeState,
    onDismiss: () -> Unit,
    onSetPrivacy: (String, String) -> Unit,
    onTogglePin: (String) -> Unit,
    onOpenTags: (NoteMetadata) -> Unit,
    onOpenMoveCategory: (NoteMetadata) -> Unit,
    onOpenPoster: (NoteMetadata) -> Unit,
    onExportMarkdown: (NoteMetadata) -> Unit,
    onDeleteNote: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    val dividerColor = colors.paperDeep.copy(alpha = 0.30f)
    val bandColor = colors.paperDeep.copy(alpha = if (colors.isDark) 0.32f else 0.24f)

    SujiGlassSurface(
        hazeState = dockHaze,
        shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
        elevation = 14.dp,
        modifier = Modifier.width(SujiTokens.ContextMenuWidth)
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // 第 1 组：私密防窥与暗匣（未激活态严格中性无绿底，仅激活态亮竹青 ✓）
            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.VisibilityOff,
                    label = if (note.isMasked) "取消防窥隐藏" else "防窥隐藏",
                    active = note.isMasked,
                    activeBadge = if (note.isMasked) "已开启" else null,
                    onClick = {
                        onDismiss()
                        onSetPrivacy(note.id, if (note.isMasked) "" else "masked")
                    }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.6.dp, modifier = Modifier.padding(horizontal = 16.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.Lock,
                    label = if (note.isVault) "移出私密暗匣" else "移入私密暗匣",
                    active = note.isVault,
                    activeBadge = if (note.isVault) "暗匣中" else null,
                    onClick = {
                        onDismiss()
                        onSetPrivacy(note.id, if (note.isVault) "" else "vault")
                    }
                )
            }

            Box(Modifier.fillMaxWidth().height(5.dp).background(bandColor))

            // 第 2 组：整理与分享
            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.PushPin,
                    label = if (note.pinned) "取消置顶" else "置顶笔记",
                    active = note.pinned,
                    iconRotation = 25f,
                    onClick = {
                        onDismiss()
                        onTogglePin(note.id)
                    }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.6.dp, modifier = Modifier.padding(horizontal = 16.dp))
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Rounded.Label,
                    label = "管理印签",
                    onClick = {
                        onDismiss()
                        onOpenTags(note)
                    }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.6.dp, modifier = Modifier.padding(horizontal = 16.dp))
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Rounded.DriveFileMove,
                    label = "移动分类",
                    onClick = {
                        onDismiss()
                        onOpenMoveCategory(note)
                    }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.6.dp, modifier = Modifier.padding(horizontal = 16.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.Image,
                    label = "生成素记长图",
                    onClick = {
                        onDismiss()
                        onOpenPoster(note)
                    }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.6.dp, modifier = Modifier.padding(horizontal = 16.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.FileUpload,
                    label = sujiString(R.string.tr_note_menu_export),
                    onClick = {
                        onDismiss()
                        onExportMarkdown(note)
                    }
                )
            }

            Box(Modifier.fillMaxWidth().height(5.dp).background(bandColor))

            // 第 3 组：危险操作
            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.DeleteOutline,
                    label = "移入回收站",
                    tintOverride = colors.danger,
                    onClick = {
                        onDismiss()
                        onDeleteNote(note.id)
                    }
                )
            }
        }
    }
}

@Composable
private fun ContextMenuRow(
    icon: ImageVector,
    label: String,
    active: Boolean = false,
    activeBadge: String? = null,
    tintOverride: Color? = null,
    iconRotation: Float = 0f,
    onClick: () -> Unit
) {
    val colors = LocalSujiColors.current
    val textColor = tintOverride ?: if (active) colors.accent else colors.ink
    val iconColor = tintOverride ?: if (active) colors.accent else colors.inkFaint

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.weight(1f)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconColor,
                modifier = Modifier.size(16.dp).rotate(iconRotation)
            )
            Text(
                text = label,
                fontSize = 13.5.sp,
                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                color = textColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (activeBadge != null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Text(activeBadge, fontSize = 11.sp, color = colors.accent, maxLines = 1, softWrap = false)
                Icon(Icons.Rounded.Check, null, tint = colors.accent, modifier = Modifier.size(13.dp))
            }
        }
    }
}
