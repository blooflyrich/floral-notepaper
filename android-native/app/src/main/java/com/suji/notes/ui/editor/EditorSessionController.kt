package com.suji.notes.ui.editor

import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.suji.notes.core.NoteMetadata
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.state.SujiRoute
import com.suji.notes.ui.theme.normalizeTag
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import java.io.File

enum class MarkdownViewMode { EDIT, PREVIEW }

/**
 * 双引擎编辑器会话控制器（≤ 330 行）：
 * - 以 Compose Snapshot 同步态托管 `title` / `markdownValue` / `plainBlocks`，保障 0 帧输入法延迟与完整 IME `composition`；
 * - 持久化、防抖与退页冲刷委托 `EditorDraftPersistence`，撤销重做委托 `MarkdownTextHistory` / `PlainBlockHistory`。
 */
@Stable
class EditorSessionController(
    private val route: SujiRoute.Editor,
    initialMeta: NoteMetadata?,
    private val defaultViewMode: String,
    private val freshDraftNoteId: String?,
    private val repo: SujiRepository,
    private val persistScope: CoroutineScope,
    private val onBindMaterializedId: (String, Long) -> Unit,
    private val onNotesChanged: () -> Unit,
    private val onRequestSetPrivacy: (noteId: String, nextPrivacy: String) -> Unit,
    private val onToast: (String) -> Unit
) {
    var isLoading by mutableStateOf(!route.isUnsavedDraft)
        private set
    var noteId by mutableStateOf(route.noteId)
        private set
    var isPlain by mutableStateOf(initialMeta?.isPlain ?: (route.draftKind == "plain"))
        private set
    var title by mutableStateOf(initialMeta?.title.orEmpty())
        private set
    var category by mutableStateOf(initialMeta?.category ?: route.draftCategory)
        private set
    var updatedAt by mutableStateOf(initialMeta?.updatedAt.orEmpty())
        private set
    var pinned by mutableStateOf(initialMeta?.pinned ?: false)
        private set
    var tags by mutableStateOf<List<String>>(initialMeta?.tags ?: emptyList())
        private set
    var privacy by mutableStateOf(initialMeta?.privacy ?: if (route.draftInVault) "vault" else "")
        private set
    var markdownMode by mutableStateOf(
        when {
            route.isUnsavedDraft || defaultViewMode == "edit" || route.noteId == freshDraftNoteId -> MarkdownViewMode.EDIT
            else -> MarkdownViewMode.PREVIEW
        }
    )
        private set
    var markdownValue by mutableStateOf(TextFieldValue(""))
        private set
    var plainBlocks by mutableStateOf<List<PlainBlock>>(listOf(PlainBlock.Text()))
        private set
    var saveState by mutableStateOf(EditorSaveState.SAVED)
        private set
    var focusAtEndSignal by mutableIntStateOf(0)
        private set
    var previewFocusRequest by mutableStateOf<PreviewFocusRequest?>(null)
        private set
    internal var preparsedPreview by mutableStateOf<PreparsedMarkdownBlocks?>(null)
        private set
    var focusPlainBlockRequest by mutableStateOf<Pair<String, Int>?>(null)
        private set
    var activePlainBlockId by mutableStateOf<String?>(plainBlocks.firstOrNull()?.id)
        private set
    var activePlainSelection by mutableStateOf(TextRange.Zero)
        private set
    var noteNotFound by mutableStateOf(false)
        private set

    private val mdHistory = MarkdownTextHistory()
    private val plainHistory = PlainBlockHistory()
    private var historyTick by mutableIntStateOf(0)
    private var previewFocusSeq = 0
    private var lastSyncedMeta: NoteMetadata? = initialMeta

    private val persistence = EditorDraftPersistence(
        sessionKey = route.sessionKey, freshDraftNoteId = freshDraftNoteId, repo = repo, scope = persistScope,
        readSnapshot = {
            EditorDraftSnapshot(noteId, title, currentContent, category, if (isPlain) "plain" else "markdown", tags, pinned, privacy)
        },
        onStateUpdate = { saveState = it },
        onMaterialized = { id, at, key -> noteId = id; updatedAt = at; onBindMaterializedId(id, key) },
        onUpdatedAt = { updatedAt = it },
        onTagsSynced = { nextTags -> if (tags != nextTags) tags = nextTags },
        onNotesChanged = onNotesChanged, onToast = onToast
    )

    val canUndo: Boolean get() { historyTick; return if (isPlain) plainHistory.canUndo else mdHistory.canUndo }
    val canRedo: Boolean get() { historyTick; return if (isPlain) plainHistory.canRedo else mdHistory.canRedo }
    val currentContent: String get() = if (isPlain) PlainHtmlCodec.blocksToStoredHtml(plainBlocks) else markdownValue.text
    val wordCount: Int by derivedStateOf { MarkdownEditHelpers.countWords(title, currentContent, isPlain) }

    fun loadInitial(renderHtmlMarkdown: Boolean = false) {
        if (route.isUnsavedDraft) {
            isLoading = false; markdownMode = MarkdownViewMode.EDIT; focusAtEndSignal++
            return
        }
        persistScope.launch {
            val loaded = repo.getNote(route.noteId).getOrNull()
            if (loaded == null) { isLoading = false; noteNotFound = true; return@launch }
            val prepared = persistence.prepareLoadedNote(loaded, renderHtmlMarkdown)
            noteId = loaded.id; isPlain = loaded.isPlain; title = loaded.title; category = loaded.category
            updatedAt = loaded.updatedAt; pinned = loaded.pinned; tags = loaded.tags; privacy = loaded.privacy
            if (prepared.plainBlocks != null) {
                plainBlocks = prepared.plainBlocks
                activePlainBlockId = prepared.plainBlocks.firstOrNull { it is PlainBlock.Text }?.id
                plainHistory.clear()
            } else {
                preparsedPreview = prepared.preparsedMarkdown
                markdownValue = TextFieldValue(loaded.content, TextRange(loaded.content.length))
                mdHistory.reset()
                val blankNote = loaded.title.isBlank() && loaded.content.isBlank()
                markdownMode = if (blankNote || defaultViewMode == "edit" || loaded.id == freshDraftNoteId) {
                    MarkdownViewMode.EDIT
                } else {
                    MarkdownViewMode.PREVIEW
                }
            }
            persistence.seedSavedBaseline(loaded.title, loaded.content, loaded.category)
            saveState = EditorSaveState.SAVED
            historyTick++
            isLoading = false
        }
    }

    fun syncExternalMetadata(meta: NoteMetadata?, renderHtmlMarkdown: Boolean = false) {
        if (meta == null || meta.id != noteId) return
        val prevMeta = lastSyncedMeta
        lastSyncedMeta = meta
        if (privacy != meta.privacy) privacy = meta.privacy
        if (pinned != meta.pinned) pinned = meta.pinned
        if (saveState == EditorSaveState.SAVED) {
            if (category != meta.category) category = meta.category
            if (tags != meta.tags) tags = meta.tags
        }
        if (isLoading || saveState != EditorSaveState.SAVED) return
        val maybeBodyChanged = meta.updatedAt != updatedAt || meta.title != title ||
            (prevMeta != null && (meta.preview != prevMeta.preview || meta.wordCount != prevMeta.wordCount))
        if (!maybeBodyChanged) return
        persistence.scheduleExternalReload(
            targetNoteId = meta.id,
            renderHtmlMarkdown = renderHtmlMarkdown,
            shouldSkip = { loaded ->
                if (loaded.id != noteId || saveState != EditorSaveState.SAVED) true
                else if (loaded.title == title && loaded.content == currentContent && loaded.isPlain == isPlain) {
                    updatedAt = loaded.updatedAt; tags = loaded.tags; category = loaded.category; true
                } else !loaded.isPlain && markdownMode == MarkdownViewMode.EDIT && markdownValue.composition != null
            },
            onPrepared = { prepared ->
                val loaded = prepared.note
                if (loaded.id != noteId || saveState != EditorSaveState.SAVED) return@scheduleExternalReload
                if (!loaded.isPlain && markdownMode == MarkdownViewMode.EDIT && markdownValue.composition != null) return@scheduleExternalReload
                isPlain = loaded.isPlain; title = loaded.title; category = loaded.category
                updatedAt = loaded.updatedAt; pinned = loaded.pinned; tags = loaded.tags; privacy = loaded.privacy
                if (prepared.plainBlocks != null) {
                    plainBlocks = prepared.plainBlocks
                    if (prepared.plainBlocks.none { it.id == activePlainBlockId }) {
                        activePlainBlockId = prepared.plainBlocks.firstOrNull { it is PlainBlock.Text }?.id
                    }
                } else {
                    preparsedPreview = prepared.preparsedMarkdown
                    val s = markdownValue.selection.start.coerceIn(0, loaded.content.length)
                    val e = markdownValue.selection.end.coerceIn(0, loaded.content.length)
                    markdownValue = TextFieldValue(loaded.content, TextRange(s, e))
                }
                persistence.seedSavedBaseline(loaded.title, loaded.content, loaded.category)
            }
        )
    }

    fun onTitleChange(next: String) {
        val cleaned = next.replace("\n", " ")
        if (cleaned == title) return
        title = cleaned
        persistence.scheduleDebouncedSave()
    }

    fun onMarkdownChange(next: TextFieldValue, forceSnapshot: Boolean = false) {
        val prev = markdownValue
        if (prev.text != next.text) {
            mdHistory.recordBeforeChange(prev, next, forceSnapshot = forceSnapshot)
            historyTick++
            markdownValue = next
            persistence.scheduleDebouncedSave()
        } else {
            markdownValue = next
        }
    }

    fun applyMarkdownFormat(action: MarkdownFormatAction) {
        onMarkdownChange(MarkdownEditHelpers.applyFormat(markdownValue, action), forceSnapshot = true)
    }

    fun replaceMarkdownSlash(trigger: SlashTrigger, commandId: String) {
        onMarkdownChange(MarkdownEditHelpers.applyMarkdownSlashSnippet(markdownValue, trigger, commandId), forceSnapshot = true)
    }

    fun stripMarkdownSlash(trigger: SlashTrigger) {
        onMarkdownChange(MarkdownEditHelpers.replaceSlashRange(markdownValue, trigger, ""), forceSnapshot = true)
    }

    fun onPreviewContentMutated(nextMarkdown: String) {
        if (nextMarkdown == markdownValue.text) return
        val next = TextFieldValue(nextMarkdown, TextRange(nextMarkdown.length))
        mdHistory.recordBeforeChange(markdownValue, next, forceSnapshot = true)
        historyTick++
        markdownValue = next
        persistence.scheduleDebouncedSave()
    }

    fun switchMarkdownMode(mode: MarkdownViewMode, focusAtEnd: Boolean = false) {
        if (isPlain) return
        if (mode == MarkdownViewMode.PREVIEW && markdownMode == MarkdownViewMode.EDIT) {
            val cursor = markdownValue.selection.end.coerceIn(0, markdownValue.text.length)
            previewFocusRequest = PreviewFocusRequest(signal = ++previewFocusSeq, cursorOffset = cursor)
            persistence.saveNow(manual = false)
        } else if (mode == MarkdownViewMode.EDIT) {
            previewFocusRequest = null
        }
        markdownMode = mode
        if (mode == MarkdownViewMode.EDIT && focusAtEnd) {
            markdownValue = markdownValue.copy(selection = TextRange(markdownValue.text.length), composition = null)
            focusAtEndSignal++
        }
    }

    fun consumePreviewFocusRequest(signal: Int) {
        if (previewFocusRequest?.signal == signal) previewFocusRequest = null
    }

    fun updatePlainBlocks(next: List<PlainBlock>, recordUndo: Boolean = true) {
        val safe = next.ifEmpty { listOf(PlainBlock.Text()) }
        if (safe == plainBlocks) return
        if (recordUndo) {
            plainHistory.pushSnapshot(plainBlocks)
            historyTick++
        }
        plainBlocks = safe
        persistence.scheduleDebouncedSave()
    }

    fun onActivePlainBlockFocus(blockId: String, selection: TextRange) {
        activePlainBlockId = blockId
        activePlainSelection = selection
    }

    fun clearPlainFocusRequest() {
        focusPlainBlockRequest = null
    }

    fun requestPlainFocus(blockId: String, cursor: Int) {
        activePlainBlockId = blockId
        activePlainSelection = TextRange(cursor.coerceAtLeast(0))
        focusPlainBlockRequest = blockId to cursor.coerceAtLeast(0)
    }

    fun applyPlainBlockKind(kind: TextBlockKind) {
        val targetId = activePlainBlockId ?: plainBlocks.firstOrNull { it is PlainBlock.Text }?.id ?: return
        val idx = plainBlocks.indexOfFirst { it.id == targetId }
        val cur = plainBlocks.getOrNull(idx) as? PlainBlock.Text ?: return
        val nextKind = if (cur.kind == kind && kind != TextBlockKind.PARAGRAPH) TextBlockKind.PARAGRAPH else kind
        val updated = plainBlocks.toMutableList()
        updated[idx] = cur.copy(kind = nextKind)
        updatePlainBlocks(updated)
    }

    fun togglePlainInlineFormat(format: InlineFormat) {
        val targetId = activePlainBlockId ?: return
        val idx = plainBlocks.indexOfFirst { it.id == targetId }
        val cur = plainBlocks.getOrNull(idx) as? PlainBlock.Text ?: return
        val start = activePlainSelection.min.coerceIn(0, cur.text.length)
        val end = activePlainSelection.max.coerceIn(0, cur.text.length)
        if (end <= start) {
            onToast("请先选中文字再应用样式")
            return
        }
        val updated = plainBlocks.toMutableList()
        updated[idx] = cur.copy(spans = PlainHtmlCodec.toggleSpanFormat(cur.spans, start, end, format))
        updatePlainBlocks(updated)
    }

    fun applyPlainLink(rawUrl: String, label: String) {
        val targetId = activePlainBlockId ?: plainBlocks.firstOrNull { it is PlainBlock.Text }?.id ?: return
        val idx = plainBlocks.indexOfFirst { it.id == targetId }
        val cur = plainBlocks.getOrNull(idx) as? PlainBlock.Text ?: return
        val (nextBlock, nextCursor) = PlainBlockOps.applyLinkSpan(cur, activePlainSelection.min, activePlainSelection.max, rawUrl, label)
        if (nextBlock == cur) {
            onToast("请输入有效的 http(s):// 链接")
            return
        }
        val updated = plainBlocks.toMutableList()
        updated[idx] = nextBlock
        updatePlainBlocks(updated)
        requestPlainFocus(nextBlock.id, nextCursor)
    }

    fun insertPlainDivider() {
        val (updated, focusId) = PlainBlockOps.insertBlockAfter(plainBlocks, activePlainBlockId, PlainBlock.Divider())
        updatePlainBlocks(updated)
        requestPlainFocus(focusId, 0)
    }

    fun undo() {
        if (isPlain) {
            plainHistory.undo(plainBlocks)?.let { plainBlocks = it; historyTick++; persistence.scheduleDebouncedSave() }
        } else {
            mdHistory.undo(markdownValue)?.let { markdownValue = it; historyTick++; persistence.scheduleDebouncedSave() }
        }
    }

    fun redo() {
        if (isPlain) {
            plainHistory.redo(plainBlocks)?.let { plainBlocks = it; historyTick++; persistence.scheduleDebouncedSave() }
        } else {
            mdHistory.redo(markdownValue)?.let { markdownValue = it; historyTick++; persistence.scheduleDebouncedSave() }
        }
    }

    fun updateTags(rawTags: List<String>) {
        val dedup = LinkedHashMap<String, String>()
        rawTags.forEach { raw -> normalizeTag(raw).takeIf { it.isNotEmpty() }?.let { dedup.putIfAbsent(it.lowercase(), it) } }
        val next = dedup.values.toList()
        tags = next
        persistScope.launch {
            val id = persistence.ensureMaterialized() ?: return@launch
            repo.setTags(id, next).onSuccess { onNotesChanged() }.onFailure { onToast("更新印签失败：${it.message}") }
        }
    }

    fun togglePin() {
        val optimistic = !pinned
        pinned = optimistic
        persistScope.launch {
            val id = persistence.ensureMaterialized() ?: return@launch
            repo.togglePin(id)
                .onSuccess { pinned = it.pinned; onNotesChanged(); onToast(if (it.pinned) "已置顶" else "已取消置顶") }
                .onFailure { pinned = !optimistic; onToast("置顶失败：${it.message}") }
        }
    }

    fun moveCategory(nextCategory: String) {
        val clean = nextCategory.trim().trim('/').replace(Regex("/+"), "/")
        category = clean
        if (noteId.isBlank()) return
        persistScope.launch {
            persistence.withLock {
                repo.moveNoteCategory(noteId, clean)
                    .onSuccess {
                        persistence.updateSavedCategory(clean)
                        onNotesChanged()
                        onToast(if (clean.isEmpty()) "已移至未分类" else "已移至「$clean」")
                    }
                    .onFailure { onToast("移动分类失败：${it.message}") }
            }
        }
    }

    fun requestPrivacyChange(nextPrivacy: String) {
        persistScope.launch {
            val id = persistence.ensureMaterialized() ?: return@launch
            if (nextPrivacy != "vault") privacy = nextPrivacy
            onRequestSetPrivacy(id, nextPrivacy)
        }
    }

    fun insertImageBytes(extension: String, bytes: ByteArray) {
        persistScope.launch {
            val id = persistence.ensureMaterialized() ?: return@launch
            repo.saveImageBytes(id, extension, bytes)
                .onSuccess { relPath ->
                    EditorImageAspectCache.warmFile(repo.resolveMediaFile(relPath))
                    if (isPlain) {
                        val (updated, focusId) = PlainBlockOps.insertBlockAfter(plainBlocks, activePlainBlockId, PlainBlock.Image(src = relPath))
                        updatePlainBlocks(updated)
                        requestPlainFocus(focusId, 0)
                    } else {
                        onMarkdownChange(MarkdownEditHelpers.insertImageMarkdown(markdownValue, relPath), forceSnapshot = true)
                    }
                    persistence.saveNow(manual = false)
                }
                .onFailure { onToast("插入图片失败：${it.message}") }
        }
    }

    suspend fun insertAudioFromTempFile(tempFile: File, appendedToast: String, failedToast: String, appendAtEnd: Boolean = false) {
        val id = persistence.ensureMaterialized() ?: return
        repo.saveAudioFromPath(id, tempFile.absolutePath)
            .onSuccess { relPath ->
                if (isPlain) {
                    val (updated, focusId) = PlainBlockOps.insertBlockAfter(plainBlocks, activePlainBlockId, PlainBlock.Audio(src = relPath))
                    updatePlainBlocks(updated)
                    requestPlainFocus(focusId, 0)
                } else {
                    val next = MarkdownEditHelpers.insertAudioMarkdown(markdownValue, relPath, appendAtEnd = appendAtEnd)
                    onMarkdownChange(next, forceSnapshot = true)
                }
                persistence.saveNow(manual = false)
                onToast(appendedToast)
            }
            .onFailure { onToast("$failedToast：${it.message.orEmpty()}") }
    }

    fun replaceImageReference(oldRef: String, newRef: String) {
        if (oldRef.isBlank() || newRef.isBlank() || oldRef == newRef) return
        if (isPlain) {
            var changed = false
            val updated = plainBlocks.map { blk ->
                if (blk is PlainBlock.Image && blk.src == oldRef) { changed = true; blk.copy(src = newRef) } else blk
            }
            if (changed) { updatePlainBlocks(updated); persistence.saveNow(manual = false) }
        } else if (markdownValue.text.contains(oldRef)) {
            val nextText = markdownValue.text.replace(oldRef, newRef)
            val caret = markdownValue.selection.max.coerceIn(0, nextText.length)
            onMarkdownChange(TextFieldValue(nextText, TextRange(caret)), forceSnapshot = true)
            persistence.saveNow(manual = false)
        }
    }

    fun cleanUnusedImages() {
        val id = noteId
        if (id.isBlank()) {
            onToast("没有需要清理的图片")
            return
        }
        val contentSnapshot = currentContent
        persistScope.launch {
            repo.cleanUnusedImages(id, contentSnapshot)
                .onSuccess { removed -> onToast(if (removed > 0) "已清理 $removed 张未使用图片" else "没有需要清理的图片") }
                .onFailure { onToast("清理图片失败：${it.message}") }
        }
    }

    fun saveNowAsync(manual: Boolean = true) = persistence.saveNow(manual)

    fun flushBeforeExit() = persistence.flushBeforeExit()

    fun markDeletedSkipFlush() = persistence.cancelPendingAndSkipFlush()
}
