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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import java.io.File

/**
 * 1:1 精修 Apple iOS 原生悬浮聚焦液态玻璃长按浮卡（方案 2A）：
 * - 全屏实时高斯虚化背景，左右预留充裕 44dp+ 虚化呼吸区，随手轻点两侧空白即可关闭；
 * - 上方 252dp 精巧聚焦预览卡 + 下方 224dp 阶梯式光学玻璃菜单（零横向色带割裂）；
 * - 隐私未开启态一律中性无绿底误导，仅真正激活态亮竹青 ✓。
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
        enter = fadeIn(tween(150)) + scaleIn(tween(185, easing = SujiTokens.EaseOut), initialScale = 0.92f),
        exit = fadeOut(tween(130)) + scaleOut(tween(130), targetScale = 0.95f)
    ) {
        val current = note ?: return@AnimatedVisibility
        val scrimColor = colors.ink.copy(alpha = if (colors.isDark) 0.46f else 0.24f)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .hazeEffect(
                    state = dockHaze,
                    style = HazeStyle(
                        backgroundColor = colors.paper,
                        tint = HazeTint(scrimColor),
                        blurRadius = 22.dp,
                        noiseFactor = 0.02f
                    )
                )
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onDismiss
                )
                .padding(horizontal = 44.dp, vertical = 36.dp),
            contentAlignment = Alignment.Center
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 252.dp)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(11.dp)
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
    val fontFamily = LocalSujiFontFamily.current
    val context = LocalContext.current
    val untitled = sujiString(R.string.tr_common_untitled_note)
    val blankLabel = sujiString(R.string.tr_common_blank_note)
    val uncatLabel = sujiString(R.string.tr_main_category_uncategorized)

    val coverRef = remember(note.id, note.updatedAt, note.coverImage, note.privacy) {
        if (CoverMetaCache.isCoverAtLeadingPosition(note)) note.coverImage else null
    }
    var imgFailed by remember(coverRef) { mutableStateOf(false) }

    val titleText = remember(note.title, note.preview, note.privacy, untitled) {
        NoteDisplayUtils.getDisplayTitle(note, untitledLabel = untitled)
    }
    val previewText = remember(note.preview, note.hasAudio, blankLabel) {
        NoteDisplayUtils.displayPreview(note.preview).ifEmpty { if (note.hasAudio) "语音记录" else blankLabel }
    }
    val visibleTags = remember(note.tags) { note.tags.take(2) }

    SujiGlassSurface(
        hazeState = dockHaze,
        shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
        enablePrism = false,
        elevation = 12.dp,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = {})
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
                    modifier = Modifier.fillMaxWidth().heightIn(max = 104.dp).background(colors.paperDeep.copy(alpha = 0.25f))
                )
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.28f), thickness = 0.5.dp)
            }

            Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = titleText,
                        style = sujiTightTextStyle(fontFamily, 13.5.sp, 18.sp, colors.ink, FontWeight.Bold),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (note.isMasked || note.isVault) {
                        NoteMiniBadge(if (note.isVault) "暗匣" else "防窥", Icons.Rounded.Lock)
                    }
                }
                Spacer(Modifier.height(5.dp))
                if (note.isMasked) {
                    MaskedCardSeal(compact = true)
                } else {
                    Text(
                        text = previewText,
                        style = sujiTightTextStyle(fontFamily, 11.sp, 16.sp, colors.inkFaint),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                if (visibleTags.isNotEmpty()) {
                    Spacer(Modifier.height(7.dp))
                    Row(
                        modifier = Modifier.height(17.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        visibleTags.forEach { tag ->
                            OrientalTagPill(tag = tag, compact = true, modifier = Modifier.widthIn(max = 88.dp))
                        }
                    }
                }
                Spacer(Modifier.height(7.dp))
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.28f), thickness = 0.5.dp)
                Spacer(Modifier.height(5.dp))
                Row(
                    modifier = Modifier.fillMaxWidth().height(15.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = note.category.ifBlank { uncatLabel },
                        style = sujiTightTextStyle(fontFamily, 9.5.sp, 11.sp, colors.inkGhost),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "${NoteDisplayUtils.formatShortDate(note.updatedAt)} · ${sujiString(R.string.tr_common_word_count, note.wordCount)}",
                        style = sujiTightTextStyle(FontFamily.Monospace, 9.sp, 11.sp, colors.inkGhost),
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
    val dividerColor = colors.paperDeep.copy(alpha = 0.28f)
    val bandColor = colors.paperDeep.copy(alpha = if (colors.isDark) 0.30f else 0.22f)

    SujiGlassSurface(
        hazeState = dockHaze,
        shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
        enablePrism = false,
        elevation = 12.dp,
        modifier = Modifier
            .width(224.dp)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {}
            )
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // 第 1 组：私密防窥与暗匣（未激活态严格中性无绿底，仅激活态亮竹青 ✓）
            Column(modifier = Modifier.padding(vertical = 3.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.VisibilityOff,
                    label = if (note.isMasked) "取消防窥隐藏" else "防窥隐藏",
                    active = note.isMasked,
                    activeBadge = if (note.isMasked) "已开启" else null,
                    onClick = { onDismiss(); onSetPrivacy(note.id, if (note.isMasked) "" else "masked") }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.55.dp, modifier = Modifier.padding(horizontal = 15.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.Lock,
                    label = if (note.isVault) "移出私密暗匣" else "移入私密暗匣",
                    active = note.isVault,
                    activeBadge = if (note.isVault) "暗匣中" else null,
                    onClick = { onDismiss(); onSetPrivacy(note.id, if (note.isVault) "" else "vault") }
                )
            }

            Box(Modifier.fillMaxWidth().height(4.5.dp).background(bandColor))

            // 第 2 组：整理与分享
            Column(modifier = Modifier.padding(vertical = 3.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.PushPin,
                    label = if (note.pinned) "取消置顶" else "置顶笔记",
                    active = note.pinned,
                    iconRotation = 25f,
                    onClick = { onDismiss(); onTogglePin(note.id) }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.55.dp, modifier = Modifier.padding(horizontal = 15.dp))
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Rounded.Label,
                    label = "管理印签",
                    onClick = { onDismiss(); onOpenTags(note) }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.55.dp, modifier = Modifier.padding(horizontal = 15.dp))
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Rounded.DriveFileMove,
                    label = "移动分类",
                    onClick = { onDismiss(); onOpenMoveCategory(note) }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.55.dp, modifier = Modifier.padding(horizontal = 15.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.Image,
                    label = "生成素记长图",
                    onClick = { onDismiss(); onOpenPoster(note) }
                )
                HorizontalDivider(color = dividerColor, thickness = 0.55.dp, modifier = Modifier.padding(horizontal = 15.dp))
                ContextMenuRow(
                    icon = Icons.Rounded.FileUpload,
                    label = sujiString(R.string.tr_note_menu_export),
                    onClick = { onDismiss(); onExportMarkdown(note) }
                )
            }

            Box(Modifier.fillMaxWidth().height(4.5.dp).background(bandColor))

            // 第 3 组：危险操作
            Column(modifier = Modifier.padding(vertical = 3.dp)) {
                ContextMenuRow(
                    icon = Icons.Rounded.DeleteOutline,
                    label = "移入回收站",
                    tintOverride = colors.danger,
                    onClick = { onDismiss(); onDeleteNote(note.id) }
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
            .padding(horizontal = 15.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            modifier = Modifier.weight(1f)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconColor,
                modifier = Modifier.size(15.dp).rotate(iconRotation)
            )
            Text(
                text = label,
                fontSize = 13.sp,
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
                Text(activeBadge, fontSize = 10.5.sp, color = colors.accent, maxLines = 1, softWrap = false)
                Icon(Icons.Rounded.Check, null, tint = colors.accent, modifier = Modifier.size(12.dp))
            }
        }
    }
}
