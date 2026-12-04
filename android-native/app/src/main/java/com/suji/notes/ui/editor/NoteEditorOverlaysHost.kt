package com.suji.notes.ui.editor

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.home.MoveCategoryDialog
import com.suji.notes.ui.home.shareExportedMarkdown
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.theme.LocalSujiColors
import dev.chrisbanes.haze.HazeState

/**
 * 编辑器滚动正文区（标题/元信息/印签 + Markdown 源码/预览 或 PlainNote 块编辑器），
 * 与外层悬浮层拆分，保证 `NoteEditorScreen` 与所有 `@Composable` 均严格 ≤ 150 行。
 */
@Composable
internal fun NoteEditorScrollBody(
    controller: EditorSessionController,
    session: AppSessionState,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    bodyScroll: ScrollState,
    mdFocusRequester: FocusRequester,
    dockHaze: HazeState,
    dismissSignal: Int,
    selectedImageKey: String?,
    onSelectImageKey: (String?) -> Unit,
    onPreviewImageFullscreen: (String) -> Unit,
    onOpenPrivacySheet: () -> Unit,
    onClickTagFilter: (String) -> Unit,
    onTagEditingChanged: (Boolean) -> Unit,
    onMdSlashTrigger: (SlashTrigger?) -> Unit,
    onPlainSlashTrigger: (String?, SlashTrigger?) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = LocalSujiColors.current
    Column(
        modifier = modifier
            .fillMaxWidth()
            .imePadding()
            .verticalScroll(bodyScroll)
    ) {
        if (controller.noteNotFound) {
            Text("该笔记不存在或已被移除", fontSize = 14.sp, color = colors.inkGhost, modifier = Modifier.padding(20.dp))
            return@Column
        }
        if (controller.isLoading) return@Column

        EditorMetaHeader(
            title = controller.title,
            updatedAt = controller.updatedAt,
            wordCount = controller.wordCount,
            category = controller.category,
            pinned = controller.pinned,
            privacy = controller.privacy,
            tags = controller.tags,
            allNotebookTags = derivedHome.allNotebookTags,
            dockHaze = dockHaze,
            dismissSignal = dismissSignal,
            onTitleChange = controller::onTitleChange,
            onTitleNext = {
                if (!controller.isPlain) {
                    controller.switchMarkdownMode(MarkdownViewMode.EDIT, focusAtEnd = true)
                } else {
                    val first = controller.plainBlocks.firstOrNull { it is PlainBlock.Text } as? PlainBlock.Text
                    if (first != null) controller.requestPlainFocus(first.id, first.text.length)
                }
            },
            onTogglePin = controller::togglePin,
            onOpenPrivacySheet = onOpenPrivacySheet,
            onChangeTags = controller::updateTags,
            onClickTag = onClickTagFilter,
            onTagEditingChanged = onTagEditingChanged
        )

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
                onAnnotateImage = { vm.showToast("图片涂鸦标注将在 Stage 4 完整上线") },
                onSlashTriggerChange = onPlainSlashTrigger
            )
        } else if (controller.markdownMode == MarkdownViewMode.EDIT) {
            MarkdownSourcePane(
                value = controller.markdownValue,
                fontSizeSp = session.fontSizeSp,
                focusRequester = mdFocusRequester,
                focusAtEndSignal = controller.focusAtEndSignal,
                scrollState = bodyScroll,
                onValueChange = { controller.onMarkdownChange(it) },
                onSlashTriggerChange = onMdSlashTrigger
            )
        } else {
            MarkdownPreviewBody(
                markdown = controller.markdownValue.text,
                renderHtml = session.config.renderHtmlMarkdown,
                fontSizeSp = session.fontSizeSp,
                selectedImageKey = selectedImageKey,
                dockHaze = dockHaze,
                resolveMediaFile = vm.repo::resolveMediaFile,
                onSelectImageKey = onSelectImageKey,
                onMutateMarkdown = controller::onPreviewContentMutated,
                onPreviewImageFullscreen = onPreviewImageFullscreen,
                onAnnotateImage = { vm.showToast("图片涂鸦标注将在 Stage 4 完整上线") }
            )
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
    tagBarEditing: Boolean,
    slashItems: List<SlashCommandItem>,
    slashUsage: Map<String, SlashUsageEntry>,
    moreMenuOpen: Boolean,
    privacySheetOpen: Boolean,
    moveCategoryOpen: Boolean,
    insertLinkOpen: Boolean,
    lightboxImageSrc: String?,
    onDismissMore: () -> Unit,
    onDismissPrivacy: () -> Unit,
    onDismissMoveCategory: () -> Unit,
    onDismissInsertLink: () -> Unit,
    onDismissLightbox: () -> Unit,
    onDismissSlash: () -> Unit,
    onSelectSlash: (SlashCommandItem) -> Unit,
    onOpenMoveCategory: () -> Unit,
    onOpenInsertLink: () -> Unit,
    onEnterEditAtEnd: () -> Unit,
    onPickImage: () -> Unit,
    onPasteImage: () -> Unit,
    onImeDone: () -> Unit,
    onOpenSettings: () -> Unit,
    onDeleteNote: () -> Unit
) {
    val context = LocalContext.current

    if (!controller.isLoading && !controller.noteNotFound && !controller.isPlain && controller.markdownMode == MarkdownViewMode.PREVIEW) {
        PreviewRightHandFloatingCapsule(
            scrollState = bodyScroll,
            pinned = controller.pinned,
            dockHaze = dockHaze,
            onMoveCategory = onOpenMoveCategory,
            onTogglePin = controller::togglePin,
            onAppendVoice = vm::requestQuickVoice,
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
            onRecordVoice = vm::requestQuickVoice,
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
        onOpenPoster = { vm.showToast("宣纸长图海报将在 Stage 4 完整上线") },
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
        onRecordVoice = vm::requestQuickVoice,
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
    NoteImageLightboxDialog(lightboxImageSrc, vm.repo::resolveMediaFile, onDismissLightbox)
}
