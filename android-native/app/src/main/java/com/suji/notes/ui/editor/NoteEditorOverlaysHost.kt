package com.suji.notes.ui.editor

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.R
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.sujiString
import com.suji.notes.ui.design.SujiGlassSurface
import com.suji.notes.ui.home.MoveCategoryDialog
import com.suji.notes.ui.home.shareExportedMarkdown
import com.suji.notes.ui.home.sujiTightTextStyle
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.theme.LocalSujiColors
import com.suji.notes.ui.theme.LocalSujiFontFamily
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay

/**
 * 编辑器独立滚动正文区（标题与印签头部固定在顶栏下方不随正文顶出）：
 * - `.imePadding()` 与 IME 工具栏 44dp 避让写在 `verticalScroll` 之外，保证滚动视口下沿严格止于工具栏上沿，
 *   输入法弹出时末尾空行与光标绝不被键盘或格式栏遮挡。
 */
@Composable
internal fun NoteEditorScrollBody(
    controller: EditorSessionController,
    session: AppSessionState,
    vm: AppSessionViewModel,
    bodyScroll: ScrollState,
    mdFocusRequester: FocusRequester,
    dockHaze: HazeState,
    tagBarEditing: Boolean,
    selectedImageKey: String?,
    onSelectImageKey: (String?) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onAnnotateImage: (String) -> Unit,
    onMdSlashTrigger: (SlashTrigger?) -> Unit,
    onPlainSlashTrigger: (String?, SlashTrigger?) -> Unit,
    onBodyFocusChanged: (Boolean) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val density = LocalDensity.current
    val imeVisible = WindowInsets.ime.getBottom(density) > 0
    val imeBarClearance = if (imeVisible && !tagBarEditing && (controller.isPlain || controller.markdownMode == MarkdownViewMode.EDIT)) {
        44.dp
    } else {
        0.dp
    }
    val viewportBounds = remember { mutableStateOf<Rect?>(null) }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .imePadding()
            .padding(bottom = imeBarClearance)
            .onGloballyPositioned { coords ->
                val p = coords.positionInRoot()
                viewportBounds.value = Rect(p.x, p.y, p.x + coords.size.width, p.y + coords.size.height)
            }
            .pointerInput(selectedImageKey) {
                if (selectedImageKey != null) {
                    detectTapGestures { onSelectImageKey(null) }
                }
            }
    ) {
        CompositionLocalProvider(
            LocalEditorViewportBounds provides viewportBounds,
            LocalEditorScrollValue provides { bodyScroll.value }
        ) {
            val isFullWidth = session.readingWidth == "full"
            val hPad = if (isFullWidth) 12.dp else SujiTokens.EditorHorizontalPadding
            val paneMod = if (isFullWidth) Modifier.fillMaxWidth() else Modifier.widthIn(max = 700.dp).fillMaxWidth()
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(bodyScroll),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                if (controller.noteNotFound) {
                    Text("该笔记不存在或已被移除", fontSize = 14.sp, color = colors.inkGhost, modifier = Modifier.padding(20.dp))
                    return@Column
                }
                if (controller.isLoading) return@Column

                if (controller.isPlain) {
                    PlainNoteEditorPane(
                        blocks = controller.plainBlocks,
                        fontSizeSp = session.fontSizeSp,
                        activeBlockId = controller.activePlainBlockId,
                        focusRequest = controller.focusPlainBlockRequest,
                        selectedImageId = selectedImageKey,
                        dockHaze = dockHaze,
                        resolveMediaFile = vm.repo::resolveMediaFile,
                        onBlocksChange = controller::updatePlainBlocks,
                        onActiveBlockFocus = controller::onActivePlainBlockFocus,
                        onFocusRequestConsumed = controller::clearPlainFocusRequest,
                        onRequestFocus = controller::requestPlainFocus,
                        onSelectImageId = onSelectImageKey,
                        onPreviewImageFullscreen = onPreviewImageFullscreen,
                        onAnnotateImage = onAnnotateImage,
                        onSlashTriggerChange = onPlainSlashTrigger,
                        onBodyFocusChanged = onBodyFocusChanged,
                        horizontalPadding = hPad,
                        modifier = paneMod
                    )
                } else if (controller.markdownMode == MarkdownViewMode.EDIT) {
                    MarkdownSourcePane(
                        value = controller.markdownValue,
                        fontSizeSp = session.fontSizeSp,
                        focusRequester = mdFocusRequester,
                        focusAtEndSignal = controller.focusAtEndSignal,
                        scrollState = bodyScroll,
                        onValueChange = { controller.onMarkdownChange(it) },
                        onSlashTriggerChange = onMdSlashTrigger,
                        onFocusChanged = onBodyFocusChanged,
                        horizontalPadding = hPad,
                        modifier = paneMod
                    )
                } else {
                    MarkdownPreviewBody(
                        markdown = controller.markdownValue.text,
                        preparsedBlocks = controller.preparsedPreview,
                        renderHtml = session.config.renderHtmlMarkdown,
                        fontSizeSp = session.fontSizeSp,
                        scrollState = bodyScroll,
                        previewFocusRequest = controller.previewFocusRequest,
                        onConsumePreviewFocus = controller::consumePreviewFocusRequest,
                        selectedImageKey = selectedImageKey,
                        dockHaze = dockHaze,
                        resolveMediaFile = vm.repo::resolveMediaFile,
                        onSelectImageKey = onSelectImageKey,
                        onMutateMarkdown = controller::onPreviewContentMutated,
                        onPreviewImageFullscreen = onPreviewImageFullscreen,
                        onAnnotateImage = onAnnotateImage,
                        horizontalPadding = hPad,
                        modifier = paneMod
                    )
                }
            }
        }
    }
}

/**
 * 编辑器外层浮窗宿主（全部处于 `hazeSource(dockHaze)` 之外，安全采样雾面玻璃）。
 */
@Composable
internal fun BoxScope.NoteEditorOverlaysHost(
    controller: EditorSessionController,
    session: AppSessionState,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    bodyScroll: ScrollState,
    dockHaze: HazeState,
    tagBarEditing: Boolean, hasSelectedImage: Boolean, isExiting: Boolean = false,
    slashItems: List<SlashCommandItem>, slashUsage: Map<String, SlashUsageEntry>,
    moreMenuOpen: Boolean, privacySheetOpen: Boolean, moveCategoryOpen: Boolean, insertLinkOpen: Boolean,
    onDismissMore: () -> Unit, onDismissPrivacy: () -> Unit, onDismissMoveCategory: () -> Unit,
    onDismissInsertLink: () -> Unit, onDismissSlash: () -> Unit, onSelectSlash: (SlashCommandItem) -> Unit,
    onOpenMoveCategory: () -> Unit, onOpenInsertLink: () -> Unit, onOpenPoster: () -> Unit,
    onRecordVoice: () -> Unit, onEnterEditAtEnd: () -> Unit, onPickImage: () -> Unit,
    onPasteImage: () -> Unit, onImeDone: () -> Unit, onOpenSettings: () -> Unit, onDeleteNote: () -> Unit
) {
    val context = LocalContext.current

    if (!controller.isLoading && !controller.noteNotFound && !controller.isPlain &&
        controller.markdownMode == MarkdownViewMode.PREVIEW
    ) {
        PreviewRightHandFloatingCapsule(
            scrollState = bodyScroll,
            forceHidden = hasSelectedImage || isExiting,
            pinned = controller.pinned,
            dockHaze = dockHaze,
            onMoveCategory = onOpenMoveCategory,
            onTogglePin = controller::togglePin,
            onAppendVoice = onRecordVoice,
            onEnterEditAtEnd = onEnterEditAtEnd,
            modifier = Modifier.align(Alignment.BottomCenter)
        )
    }

    if (slashItems.isNotEmpty() && !tagBarEditing) {
        SlashCommandPopup(
            items = slashItems,
            usage = slashUsage,
            dockHaze = dockHaze,
            onSelect = onSelectSlash,
            onDismiss = onDismissSlash,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime))
                .padding(start = 20.dp, bottom = 52.dp)
        )
    }

    if (!tagBarEditing && (controller.isPlain || controller.markdownMode == MarkdownViewMode.EDIT)) {
        EditorImeFormatToolbar(
            isPlain = controller.isPlain,
            dockHaze = dockHaze,
            onRecordVoice = onRecordVoice,
            onPickImage = onPickImage,
            onPasteImage = onPasteImage,
            onMarkdownFormat = controller::applyMarkdownFormat,
            onPlainInline = controller::togglePlainInlineFormat,
            onPlainBlockKind = controller::applyPlainBlockKind,
            onPlainInsertLink = onOpenInsertLink,
            onPlainInsertDivider = controller::insertPlainDivider,
            onDone = onImeDone,
            modifier = Modifier.align(Alignment.BottomCenter)
        )
    }

    EditorMoreMenuOverlay(
        visible = moreMenuOpen,
        dockHaze = dockHaze,
        hasSavedNoteId = controller.noteId.isNotBlank(),
        isPlain = controller.isPlain,
        pinned = controller.pinned,
        privacy = controller.privacy,
        saveState = controller.saveState,
        onDismiss = onDismissMore,
        onSaveNow = { controller.saveNowAsync(manual = true) },
        onOpenPoster = onOpenPoster,
        onExportMarkdown = {
            if (controller.noteId.isNotBlank()) {
                controller.saveNowAsync(manual = false)
                val meta = NoteMetadata(id = controller.noteId, title = controller.title, category = controller.category)
                shareExportedMarkdown(context, meta, vm.noteActions::exportMarkdown, vm::showToast)
            }
        },
        onTogglePin = controller::togglePin,
        onMoveCategory = onOpenMoveCategory,
        onToggleMasked = { controller.requestPrivacyChange(if (controller.privacy == "masked") "" else "masked") },
        onToggleVault = { controller.requestPrivacyChange(if (controller.privacy == "vault") "" else "vault") },
        onPickImage = onPickImage,
        onPasteImage = onPasteImage,
        onRecordVoice = onRecordVoice,
        onCleanUnusedImages = controller::cleanUnusedImages,
        onOpenSettings = { controller.saveNowAsync(manual = false); onOpenSettings() },
        onDeleteNote = onDeleteNote
    )

    EditorPrivacyBottomSheet(
        visible = privacySheetOpen,
        currentPrivacy = controller.privacy,
        dockHaze = dockHaze,
        onSelectPrivacy = controller::requestPrivacyChange,
        onDismiss = onDismissPrivacy
    )

    if (moveCategoryOpen) {
        MoveCategoryDialog(
            note = NoteMetadata(id = controller.noteId, title = controller.title, category = controller.category),
            categories = session.categories,
            scopedNotes = derivedHome.scopedNotes,
            onDismiss = onDismissMoveCategory,
            onSelectCategory = { _, nextCat -> controller.moveCategory(nextCat) }
        )
    }

    val selectedLabel = remember(insertLinkOpen, controller.activePlainBlockId, controller.activePlainSelection) {
        val blk = controller.plainBlocks.firstOrNull { it.id == controller.activePlainBlockId } as? PlainBlock.Text
        if (blk != null && !controller.activePlainSelection.collapsed) {
            blk.text.substring(
                controller.activePlainSelection.min.coerceIn(0, blk.text.length),
                controller.activePlainSelection.max.coerceIn(0, blk.text.length)
            )
        } else ""
    }
    InsertLinkDialog(insertLinkOpen, selectedLabel, onDismissInsertLink, controller::applyPlainLink)
}

/**
 * 1:1 复刻 v3.2.0 预览右手悬浮胶囊：`[📁 | 📌 置顶 | 🎤 | ✏️ 编辑]`，下滚平滑隐退、上滚或滑至底部立即浮现。
 */
@Composable
fun PreviewRightHandFloatingCapsule(
    scrollState: ScrollState,
    forceHidden: Boolean,
    pinned: Boolean,
    dockHaze: HazeState,
    onMoveCategory: () -> Unit,
    onTogglePin: () -> Unit,
    onAppendVoice: () -> Unit,
    onEnterEditAtEnd: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    val fontFamily = LocalSujiFontFamily.current
    var mountSettled by remember { mutableStateOf(false) }
    var scrollHidden by remember(scrollState) { mutableStateOf(false) }
    var lastScroll by remember(scrollState) { mutableIntStateOf(scrollState.value) }
    val latestForceHidden by rememberUpdatedState(forceHidden)

    // 错峰 150ms 浮现：避开开页进场首段 GPU 高斯模糊争抢，同时跳过编辑切预览的瞬时滚动跳变
    LaunchedEffect(Unit) {
        delay(150L)
        lastScroll = scrollState.value
        mountSettled = true
    }

    LaunchedEffect(scrollState) {
        snapshotFlow { scrollState.value to scrollState.maxValue }.collect { (cur, maxVal) ->
            if (!mountSettled) {
                lastScroll = cur
                return@collect
            }
            val delta = cur - lastScroll
            val nearBottom = maxVal > 0 && cur >= (maxVal - 24).coerceAtLeast(0)
            if (!latestForceHidden) {
                if (cur <= 12 || nearBottom) scrollHidden = false
                else if (delta > 18) scrollHidden = true
                else if (delta < -4) scrollHidden = false
            } else if (delta > 18) {
                scrollHidden = true
            }
            lastScroll = cur
        }
    }

    val hidden = !mountSettled || forceHidden || scrollHidden
    val translateY by animateDpAsState(if (hidden) 84.dp else 0.dp, tween(220, easing = SujiTokens.EaseOut), label = "previewCapsuleY")
    val alpha by animateFloatAsState(if (hidden) 0f else 1f, tween(200), label = "previewCapsuleAlpha")

    if (alpha <= 0.005f) return

    Box(modifier = modifier.navigationBarsPadding().padding(bottom = 16.dp).offset(y = translateY).alpha(alpha)) {
        SujiGlassSurface(hazeState = dockHaze, shape = RoundedCornerShape(50), enablePrism = false, elevation = 9.dp) {
            Row(
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).clickable(enabled = !hidden, onClick = onMoveCategory),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.FolderOpen, "移动到分类", tint = colors.inkSoft, modifier = Modifier.size(16.dp))
                }
                Row(
                    modifier = Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(50))
                        .background(if (pinned) colors.accentMist else colors.paper.copy(alpha = 0f))
                        .clickable(enabled = !hidden, onClick = onTogglePin)
                        .padding(horizontal = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Rounded.PushPin, null, tint = if (pinned) colors.accent else colors.inkSoft, modifier = Modifier.size(13.dp))
                    Text(
                        text = if (pinned) "已置顶" else "置顶",
                        style = sujiTightTextStyle(fontFamily, 12.sp, 15.sp, if (pinned) colors.accent else colors.inkSoft, FontWeight.Medium),
                        maxLines = 1,
                        softWrap = false
                    )
                }
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).clickable(enabled = !hidden, onClick = onAppendVoice),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Mic, "追加语音录音", tint = colors.accent, modifier = Modifier.size(17.dp))
                }
                Row(
                    modifier = Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(50))
                        .background(colors.accent)
                        .clickable(enabled = !hidden, onClick = onEnterEditAtEnd)
                        .padding(horizontal = 15.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(Icons.Rounded.Edit, null, tint = colors.onAccent, modifier = Modifier.size(14.dp))
                    Text(
                        text = sujiString(R.string.tr_settings_default_view_edit),
                        style = sujiTightTextStyle(fontFamily, 12.5.sp, 16.sp, colors.onAccent, FontWeight.Medium),
                        maxLines = 1,
                        softWrap = false
                    )
                }
            }
        }
    }
}
