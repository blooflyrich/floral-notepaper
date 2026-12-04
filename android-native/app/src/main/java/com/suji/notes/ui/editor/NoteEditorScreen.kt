package com.suji.notes.ui.editor

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import com.suji.notes.core.NoteMetadata
import com.suji.notes.ui.design.PaperBackgroundLayer
import com.suji.notes.ui.state.AppSessionState
import com.suji.notes.ui.state.AppSessionViewModel
import com.suji.notes.ui.state.HomeDerivedData
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.theme.SujiTokens
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.launch

private class EditorOverlayFlags {
    var moreMenu by mutableStateOf(false)
    var privacySheet by mutableStateOf(false)
    var moveCategory by mutableStateOf(false)
    var insertLink by mutableStateOf(false)
    var tagEditing by mutableStateOf(false)
    var selectedImageKey by mutableStateOf<String?>(null)
    var lightboxImageSrc by mutableStateOf<String?>(null)
    var mdSlash by mutableStateOf<SlashTrigger?>(null)
    var plainSlash by mutableStateOf<Pair<String, SlashTrigger>?>(null)

    fun closeAll() {
        moreMenu = false; privacySheet = false; moveCategory = false; insertLink = false
        selectedImageKey = null; mdSlash = null; plainSlash = null
    }

    fun consumeBackStep(): Boolean = when {
        lightboxImageSrc != null -> { lightboxImageSrc = null; true }
        insertLink -> { insertLink = false; true }
        moveCategory -> { moveCategory = false; true }
        privacySheet -> { privacySheet = false; true }
        moreMenu -> { moreMenu = false; true }
        mdSlash != null || plainSlash != null -> { mdSlash = null; plainSlash = null; true }
        selectedImageKey != null -> { selectedImageKey = null; true }
        else -> false
    }
}

/**
 * 素记 v4 正式双引擎笔记编辑页（Markdown 源码/实时预览 + 增强版 PlainNote 块编辑器）：
 * 双层兄弟 Haze、110ms 防抖与退页同步冲刷、空白草稿静默清理、左滑锁定首帧瞬收浮层。
 */
@Composable
fun NoteEditorScreen(
    route: SujiRoute.Editor,
    session: AppSessionState,
    allNotes: List<NoteMetadata>,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    dismissOverlaysSignal: Int,
    onRegisterFlush: (() -> Unit) -> Unit,
    onCloseToHome: () -> Unit,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val uiScope = rememberCoroutineScope()
    val bgHaze = remember { HazeState() }
    val dockHaze = remember { HazeState() }
    val bodyScroll = rememberScrollState()
    val mdFocusRequester = remember { FocusRequester() }
    val flags = remember(route.sessionKey) { EditorOverlayFlags() }

    val controller = remember(route.sessionKey) {
        val initialMeta = if (route.noteId.isNotBlank()) allNotes.firstOrNull { it.id == route.noteId } else null
        EditorSessionController(
            route, initialMeta, session.config.defaultViewMode, session.freshDraftNoteId, vm.repo, vm.viewModelScope,
            vm::bindMaterializedDraftId, vm::scheduleReloadNotes, vm::requestSetNotePrivacy, vm::showToast
        )
    }
    var slashUsage by remember(route.sessionKey, controller.isPlain) {
        mutableStateOf(SlashUsageStore.load(context, if (controller.isPlain) SlashCommandScope.PLAIN else SlashCommandScope.MARKDOWN))
    }

    fun clearAndDismiss(clearInput: Boolean = false) {
        flags.closeAll()
        if (clearInput) { focusManager.clearFocus(force = true); keyboardController?.hide() }
    }

    fun leaveEditor() {
        clearAndDismiss(clearInput = true)
        controller.flushBeforeExit()
        onCloseToHome()
    }

    LaunchedEffect(route.sessionKey) { controller.loadInitial() }
    LaunchedEffect(controller.noteId, allNotes) {
        if (controller.noteId.isNotBlank()) controller.syncExternalMetadata(allNotes.firstOrNull { it.id == controller.noteId })
    }
    LaunchedEffect(dismissOverlaysSignal) { if (dismissOverlaysSignal > 0) clearAndDismiss(clearInput = true) }
    DisposableEffect(controller) {
        onRegisterFlush { controller.flushBeforeExit() }
        onDispose { controller.flushBeforeExit() }
    }

    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        uiScope.launch {
            val loaded = EditorMediaIo.readImageUriBytes(context, uri)
            if (loaded != null) controller.insertImageBytes(loaded.first, loaded.second)
            else vm.showToast("无法读取所选图片或文件超过 20 MB")
        }
    }
    val pickImage = { imagePicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    val pasteImage = {
        uiScope.launch {
            val loaded = EditorMediaIo.readClipboardImageBytes(context)
            if (loaded != null) controller.insertImageBytes(loaded.first, loaded.second)
            else vm.showToast("剪贴板中未检测到图片")
        }
        Unit
    }
    val activeSlash = if (controller.isPlain) flags.plainSlash?.second else flags.mdSlash
    val slashItems = remember(activeSlash, controller.isPlain, slashUsage) {
        if (activeSlash == null) emptyList()
        else SlashCommandEngine.filterCommands(
            if (controller.isPlain) SlashCommandScope.PLAIN else SlashCommandScope.MARKDOWN,
            activeSlash.query,
            slashUsage
        )
    }

    BackHandler { if (!flags.consumeBackStep()) leaveEditor() }

    Box(modifier = modifier.fillMaxSize()) {
        NoteEditorMainCanvas(
            controller = controller,
            session = session,
            derivedHome = derivedHome,
            vm = vm,
            flags = flags,
            bodyScroll = bodyScroll,
            mdFocusRequester = mdFocusRequester,
            bgHaze = bgHaze,
            dockHaze = dockHaze,
            dismissSignal = dismissOverlaysSignal,
            onPasteClipboardImage = pasteImage,
            onClearDismiss = ::clearAndDismiss,
            onLeave = ::leaveEditor,
            onCloseToHome = onCloseToHome
        )
        NoteEditorOverlaysHost(
            controller = controller,
            session = session,
            derivedHome = derivedHome,
            vm = vm,
            bodyScroll = bodyScroll,
            dockHaze = dockHaze,
            tagBarEditing = flags.tagEditing,
            hasSelectedImage = flags.selectedImageKey != null,
            slashItems = slashItems,
            slashUsage = slashUsage,
            moreMenuOpen = flags.moreMenu,
            privacySheetOpen = flags.privacySheet,
            moveCategoryOpen = flags.moveCategory,
            insertLinkOpen = flags.insertLink,
            lightboxImageSrc = flags.lightboxImageSrc,
            onDismissMore = { flags.moreMenu = false },
            onDismissPrivacy = { flags.privacySheet = false },
            onDismissMoveCategory = { flags.moveCategory = false },
            onDismissInsertLink = { flags.insertLink = false },
            onDismissLightbox = { flags.lightboxImageSrc = null },
            onDismissSlash = { flags.mdSlash = null; flags.plainSlash = null },
            onSelectSlash = { item ->
                val sc = if (controller.isPlain) SlashCommandScope.PLAIN else SlashCommandScope.MARKDOWN
                slashUsage = SlashUsageStore.record(context, sc, item.id, slashUsage)
                executeSlashItem(item, controller, flags, pickImage, pasteImage, vm::requestQuickVoice)
            },
            onOpenMoveCategory = { clearAndDismiss(); flags.moveCategory = true },
            onOpenInsertLink = { flags.insertLink = true },
            onEnterEditAtEnd = { clearAndDismiss(); controller.switchMarkdownMode(MarkdownViewMode.EDIT, focusAtEnd = true) },
            onPickImage = pickImage,
            onPasteImage = pasteImage,
            onImeDone = {
                clearAndDismiss(clearInput = true)
                controller.saveNowAsync(manual = false)
                if (!controller.isPlain) controller.switchMarkdownMode(MarkdownViewMode.PREVIEW)
            },
            onOpenSettings = onOpenSettings,
            onDeleteNote = {
                val id = controller.noteId
                if (id.isNotBlank()) { controller.markDeletedSkipFlush(); vm.noteActions.softDeleteNote(id); onCloseToHome() }
            }
        )
    }
}

@Composable
private fun NoteEditorMainCanvas(
    controller: EditorSessionController,
    session: AppSessionState,
    derivedHome: HomeDerivedData,
    vm: AppSessionViewModel,
    flags: EditorOverlayFlags,
    bodyScroll: ScrollState,
    mdFocusRequester: FocusRequester,
    bgHaze: HazeState,
    dockHaze: HazeState,
    dismissSignal: Int,
    onPasteClipboardImage: () -> Unit,
    onClearDismiss: (Boolean) -> Unit,
    onLeave: () -> Unit,
    onCloseToHome: () -> Unit
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val bodyLiftPx = with(density) { 8.dp.toPx() }
    val bodyReveal by animateFloatAsState(
        targetValue = if (controller.isLoading) 0f else 1f,
        animationSpec = tween(220, easing = SujiTokens.EaseSilky),
        label = "editorBodyReveal"
    )

    Box(modifier = Modifier.fillMaxSize().hazeSource(dockHaze)) {
        PaperBackgroundLayer(bgHazeState = bgHaze)
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding()) {
            EditorTopBar(
                isPlain = controller.isPlain,
                markdownMode = controller.markdownMode,
                saveState = controller.saveState,
                canUndo = controller.canUndo,
                canRedo = controller.canRedo,
                floatingBubbleEnabled = session.floatingBubbleEnabled,
                moreMenuOpen = flags.moreMenu,
                onBack = onLeave,
                onUndo = { onClearDismiss(false); controller.undo() },
                onRedo = { onClearDismiss(false); controller.redo() },
                onCollapseToBubble = {
                    onClearDismiss(true)
                    controller.saveNowAsync(manual = false)
                    EditorMediaIo.collapseToFloatingBubble(context, vm::showToast)
                },
                onToggleMarkdownMode = {
                    onClearDismiss(false)
                    if (controller.markdownMode == MarkdownViewMode.EDIT) {
                        focusManager.clearFocus(force = true); keyboardController?.hide()
                        controller.switchMarkdownMode(MarkdownViewMode.PREVIEW)
                    } else {
                        controller.switchMarkdownMode(MarkdownViewMode.EDIT, focusAtEnd = true)
                    }
                },
                onToggleMoreMenu = {
                    val next = !flags.moreMenu
                    onClearDismiss(next)
                    flags.moreMenu = next
                }
            )
            // 1:1 v3.2.2：标题、元信息、隐私胶囊与印签条首帧即随页展开且固定在顶栏下方，输入法弹出或长文滚动不顶出屏幕
            if (!controller.noteNotFound) {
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
                    onOpenPrivacySheet = { onClearDismiss(true); flags.privacySheet = true },
                    onChangeTags = controller::updateTags,
                    onClickTag = { tag ->
                        controller.flushBeforeExit(); vm.homeFilter.clearTags(); vm.homeFilter.toggleTag(tag); onCloseToHome()
                    },
                    onTagEditingChanged = { editing ->
                        flags.tagEditing = editing
                        if (editing) { flags.moreMenu = false; flags.privacySheet = false }
                    },
                    readingWidth = session.readingWidth,
                    modifier = Modifier.pointerInput(flags.selectedImageKey) {
                        if (flags.selectedImageKey != null) {
                            detectTapGestures { flags.selectedImageKey = null }
                        }
                    }
                )
            }
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .graphicsLayer {
                        alpha = bodyReveal
                        translationY = (1f - bodyReveal) * bodyLiftPx
                    }
            ) {
                EditorImagePasteScope(
                    enabled = !flags.tagEditing && (controller.isPlain || controller.markdownMode == MarkdownViewMode.EDIT),
                    onImageBytesPasted = controller::insertImageBytes,
                    onPasteFromSystemClipboard = onPasteClipboardImage
                ) {
                    NoteEditorScrollBody(
                        controller = controller,
                        session = session,
                        vm = vm,
                        bodyScroll = bodyScroll,
                        mdFocusRequester = mdFocusRequester,
                        dockHaze = dockHaze,
                        tagBarEditing = flags.tagEditing,
                        selectedImageKey = flags.selectedImageKey,
                        onSelectImageKey = { flags.selectedImageKey = it },
                        onPreviewImageFullscreen = { flags.lightboxImageSrc = it },
                        onMdSlashTrigger = { flags.mdSlash = it },
                        onPlainSlashTrigger = { bId, t -> flags.plainSlash = if (bId != null && t != null) bId to t else null },
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
        }
    }
}

private fun executeSlashItem(
    item: SlashCommandItem,
    controller: EditorSessionController,
    flags: EditorOverlayFlags,
    pickImage: () -> Unit,
    pasteImage: () -> Unit,
    recordVoice: () -> Unit
) {
    if (!controller.isPlain) {
        val trigger = flags.mdSlash ?: return
        flags.mdSlash = null
        when (item.id) {
            "image" -> { controller.stripMarkdownSlash(trigger); pickImage() }
            "pasteImage" -> { controller.stripMarkdownSlash(trigger); pasteImage() }
            "audio" -> { controller.stripMarkdownSlash(trigger); recordVoice() }
            else -> controller.replaceMarkdownSlash(trigger, item.id)
        }
    } else {
        val (blockId, trigger) = flags.plainSlash ?: return
        flags.plainSlash = null
        stripPlainSlashToken(controller, blockId, trigger)
        when (item.id) {
            "image" -> pickImage()
            "pasteImage" -> pasteImage()
            "audio" -> recordVoice()
            "h2" -> controller.applyPlainBlockKind(TextBlockKind.H2)
            "quote" -> controller.applyPlainBlockKind(TextBlockKind.QUOTE)
            "ul" -> controller.applyPlainBlockKind(TextBlockKind.BULLET)
            "ol" -> controller.applyPlainBlockKind(TextBlockKind.ORDERED)
            "link" -> flags.insertLink = true
            "hr" -> controller.insertPlainDivider()
        }
    }
}

private fun stripPlainSlashToken(controller: EditorSessionController, blockId: String, trigger: SlashTrigger) {
    val idx = controller.plainBlocks.indexOfFirst { it.id == blockId }
    val block = controller.plainBlocks.getOrNull(idx) as? PlainBlock.Text ?: return
    val st = trigger.start.coerceIn(0, block.text.length)
    val en = trigger.end.coerceIn(st, block.text.length)
    val nextText = block.text.removeRange(st, en)
    val nextSpans = PlainHtmlCodec.adjustSpansForTextChange(block.text, nextText, block.spans)
    val updated = controller.plainBlocks.toMutableList()
    updated[idx] = block.copy(text = nextText, spans = nextSpans)
    controller.updatePlainBlocks(updated, recordUndo = false)
    controller.requestPlainFocus(blockId, st)
}
