package com.suji.notes.ui.home

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.toBitmap
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.NoteSearchHit
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.OrientalTagPill
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 1:1 复刻 v3.2.2 双列图文瀑布流卡片墙（Coil3 内存缓存 + CoverMetaCache 首帧锁高 + 12×12 棱镜折射）。
 */
@Composable
fun WaterfallNoteWall(
    notes: List<NoteMetadata>,
    gridState: LazyStaggeredGridState,
    bgHaze: HazeState,
    searchQuery: String,
    searchHits: Map<String, NoteSearchHit>,
    selectedTags: Set<String>,
    inVaultView: Boolean,
    hasActiveFilter: Boolean,
    resolveCoverFile: (String) -> File,
    onSelectNote: (String) -> Unit,
    onLongPressNote: (NoteMetadata) -> Unit,
    onTogglePin: (String) -> Unit,
    onTagClick: (String) -> Unit,
    onClearFilters: () -> Unit,
    onCreateNote: () -> Unit,
    modifier: Modifier = Modifier
) {
    if (notes.isEmpty()) {
        HomeEmptyState(
            inVaultView = inVaultView,
            hasActiveFilter = hasActiveFilter,
            onClearFilters = onClearFilters,
            onCreateNote = onCreateNote,
            modifier = modifier
        )
        return
    }

    val activeTagsLower = remember(selectedTags) { selectedTags.map { it.lowercase() }.toSet() }

    LazyVerticalStaggeredGrid(
        columns = StaggeredGridCells.Fixed(2),
        state = gridState,
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 92.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalItemSpacing = 10.dp
    ) {
        items(
            items = notes,
            key = { it.id },
            contentType = { if (it.isMasked) "masked" else if (!it.coverImage.isNullOrBlank()) "cover" else "text" }
        ) { note ->
            WaterfallNoteCard(
                note = note,
                bgHaze = bgHaze,
                searchQuery = searchQuery,
                snippetOverride = searchHits[note.id]?.snippet,
                activeTagsLower = activeTagsLower,
                resolveCoverFile = resolveCoverFile,
                onClick = { onSelectNote(note.id) },
                onLongPress = { onLongPressNote(note) },
                onTogglePin = { onTogglePin(note.id) },
                onTagClick = onTagClick
            )
        }
    }
}

@Composable
private fun WaterfallNoteCard(
    note: NoteMetadata,
    bgHaze: HazeState,
    searchQuery: String,
    snippetOverride: String?,
    activeTagsLower: Set<String>,
    resolveCoverFile: (String) -> File,
    onClick: () -> Unit,
    onLongPress: () -> Unit,
    onTogglePin: () -> Unit,
    onTagClick: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    val coverRef = note.coverImage?.takeIf { !note.isMasked && it.isNotBlank() }
    var imgFailed by remember(coverRef) { mutableStateOf(false) }
    var coverAspect by remember(coverRef) {
        mutableFloatStateOf(if (coverRef != null) CoverMetaCache.getAspect(coverRef) ?: CoverMetaCache.DEFAULT_ASPECT else CoverMetaCache.DEFAULT_ASPECT)
    }
    var coverRawRgb by remember(coverRef) {
        mutableStateOf(if (coverRef != null) CoverMetaCache.getRawRgb(coverRef) else null)
    }

    val coverModel = remember(coverRef) {
        if (coverRef == null) null
        else if (coverRef.startsWith("http://", true) || coverRef.startsWith("https://", true)) coverRef
        else resolveCoverFile(coverRef)
    }
    val showCover = coverModel != null && !imgFailed

    val prismColor = remember(note.id, note.isMasked, note.tags, coverRawRgb, colors.accentHex, colors.isDark) {
        CoverMetaCache.resolveCardPrismTint(note, coverRawRgb, colors.accentHex, colors.isDark)
    }

    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.975f else 1f,
        animationSpec = tween(110),
        label = "cardPress"
    )

    val cardModifier = Modifier
        .fillMaxWidth()
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }

    val cardInner: @Composable () -> Unit = {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    interactionSource = interaction,
                    indication = null,
                    onClick = onClick,
                    onLongClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        onLongPress()
                    }
                )
        ) {
            if (showCover && coverRef != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 148.dp)
                        .aspectRatio(coverAspect.coerceIn(1.05f, 2.2f))
                        .background(colors.paperDeep.copy(alpha = 0.25f))
                ) {
                    val req = remember(coverRef, coverModel) {
                        ImageRequest.Builder(context)
                            .data(coverModel)
                            .memoryCacheKey(coverRef)
                            .build()
                    }
                    AsyncImage(
                        model = req,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                        onError = { imgFailed = true },
                        onSuccess = { result ->
                            val image = result.result.image
                            val lockedRatio = CoverMetaCache.putAspect(coverRef, image.width, image.height)
                            if (lockedRatio != coverAspect) coverAspect = lockedRatio
                            if (coverRawRgb == null) {
                                scope.launch {
                                    val sampled = withContext(Dispatchers.Default) {
                                        runCatching {
                                            CoverMetaCache.sampleBitmapDominantRgb(image.toBitmap(), coverRef)
                                        }.getOrNull()
                                    }
                                    if (sampled != null) coverRawRgb = sampled
                                }
                            }
                        }
                    )
                }
                HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.35f), thickness = 0.5.dp)
            }

            WaterfallCardBody(
                note = note,
                showCover = showCover,
                searchQuery = searchQuery,
                snippetOverride = snippetOverride,
                activeTagsLower = activeTagsLower,
                onTogglePin = onTogglePin,
                onTagClick = onTagClick
            )
        }
    }

    if (colors.liquidGlass) {
        SujiGlassSurface(
            hazeState = bgHaze,
            shape = RoundedCornerShape(SujiTokens.CardRadiusGlass),
            prismTint = prismColor,
            elevation = 5.dp,
            modifier = cardModifier
        ) {
            cardInner()
        }
    } else {
        val shape = RoundedCornerShape(SujiTokens.CardRadiusNormal)
        Box(
            modifier = cardModifier
                .shadow(
                    elevation = if (colors.isDark) 3.dp else 2.5.dp,
                    shape = shape,
                    spotColor = colors.ink.copy(alpha = if (colors.isDark) 0.34f else 0.08f)
                )
                .clip(shape)
                .background(colors.cardSurface)
                .border(0.7.dp, colors.paperDeep.copy(alpha = 0.65f), shape)
        ) {
            cardInner()
        }
    }
}

@Composable
private fun WaterfallCardBody(
    note: NoteMetadata,
    showCover: Boolean,
    searchQuery: String,
    snippetOverride: String?,
    activeTagsLower: Set<String>,
    onTogglePin: () -> Unit,
    onTagClick: (String) -> Unit
) {
    val colors = LocalSujiColors.current
    val untitled = sujiString(R.string.tr_common_untitled_note)
    val blankLabel = sujiString(R.string.tr_common_blank_note)
    val titleText = remember(note.title, note.preview, note.privacy, untitled) {
        NoteDisplayUtils.getDisplayTitle(note, untitledLabel = untitled)
    }
    val rawCleanPreview = remember(note.preview, snippetOverride) {
        NoteDisplayUtils.displayPreview(snippetOverride ?: note.preview)
    }
    val isVoiceOnly = !note.isMasked && note.hasAudio && !showCover && rawCleanPreview.isEmpty()
    val previewText = rawCleanPreview.ifEmpty { if (note.hasAudio) "语音记录" else blankLabel }
    val visibleTags = remember(note.tags) { note.tags.take(3) }
    val extraTagCount = (note.tags.size - visibleTags.size).coerceAtLeast(0)
    val highlightBg = colors.accent.copy(alpha = 0.18f)

    Column(
        modifier = Modifier.fillMaxWidth().padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                text = NoteDisplayUtils.buildHighlightedText(titleText, searchQuery, highlightBg, colors.accent),
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 18.sp,
                color = colors.ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (note.pinned) {
                Box(
                    modifier = Modifier
                        .size(20.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onTogglePin),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PushPin,
                        contentDescription = "取消置顶",
                        tint = colors.accent,
                        modifier = Modifier.size(12.dp).rotate(25f)
                    )
                }
            }
        }

        when {
            note.isMasked -> MaskedCardSeal()
            isVoiceOnly -> VoiceOnlyWavePreview()
            else -> Text(
                text = NoteDisplayUtils.buildHighlightedText(previewText, searchQuery, highlightBg, colors.accent),
                fontSize = 11.5.sp,
                lineHeight = 17.sp,
                color = colors.inkFaint,
                maxLines = if (showCover) 2 else 4,
                overflow = TextOverflow.Ellipsis
            )
        }

        if (visibleTags.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                visibleTags.forEach { tag ->
                    val lower = tag.lowercase()
                    val matched = activeTagsLower.contains(lower) || activeTagsLower.any { lower.startsWith("$it/") }
                    OrientalTagPill(
                        tag = tag,
                        active = matched,
                        compact = true,
                        onClick = { onTagClick(tag) },
                        modifier = Modifier.widthIn(max = 104.dp)
                    )
                }
                if (extraTagCount > 0) {
                    Text(
                        text = "+$extraTagCount",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 9.5.sp,
                        color = colors.inkGhost,
                        modifier = Modifier.align(Alignment.CenterVertically)
                    )
                }
            }
        }

        WaterfallCardFooter(note = note)
    }
}

@Composable
private fun WaterfallCardFooter(note: NoteMetadata) {
    val colors = LocalSujiColors.current
    HorizontalDivider(color = colors.paperDeep.copy(alpha = 0.35f), thickness = 0.5.dp)
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.weight(1f)
        ) {
            Text(
                text = NoteDisplayUtils.formatShortDate(note.updatedAt),
                fontFamily = FontFamily.Monospace,
                fontSize = 9.5.sp,
                color = colors.inkGhost,
                maxLines = 1,
                softWrap = false
            )
            if (note.isMasked || note.isVault) {
                NoteMiniBadge(text = if (note.isVault) "暗匣" else "防窥", icon = Icons.Rounded.Lock)
            }
            if (note.hasAudio && !note.isMasked) {
                NoteMiniBadge(text = "语音", icon = Icons.Rounded.Mic)
            }
        }
        if (note.category.isNotBlank()) {
            Text(
                text = note.category.substringAfterLast('/'),
                fontSize = 9.5.sp,
                color = colors.accent.copy(alpha = 0.85f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .widthIn(max = 78.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(colors.paperDeep.copy(alpha = 0.45f))
                    .padding(horizontal = 5.dp, vertical = 1.dp)
            )
        } else {
            Text(
                text = sujiString(R.string.tr_common_word_count, note.wordCount),
                fontFamily = FontFamily.Monospace,
                fontSize = 9.5.sp,
                color = colors.inkGhost,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}
