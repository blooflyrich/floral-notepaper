package com.suji.notes.ui.editor

import com.suji.notes.core.SaveNoteRequest
import com.suji.notes.core.SujiRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

enum class EditorSaveState { SAVED, DIRTY, SAVING, ERROR }

data class EditorDraftSnapshot(
    val noteId: String,
    val title: String,
    val content: String,
    val category: String,
    val kind: String,
    val tags: List<String>,
    val pinned: Boolean,
    val privacy: String
)

private data class SavedContentTuple(
    val title: String,
    val content: String,
    val category: String
)

/**
 * 编辑器串行持久化引擎（≤ 185 行）：
 * - 110ms 防抖合批写盘 + `Mutex` 串行队列杜绝并发覆写；
 * - 纯内存草稿延迟落盘（空白草稿零写盘）；
 * - 退页经 `NonCancellable` 同步冲刷防最后 110ms 丢字，并串行静默清除未触碰空白草稿。
 */
class EditorDraftPersistence(
    private val sessionKey: Long,
    private val freshDraftNoteId: String?,
    private val repo: SujiRepository,
    private val scope: CoroutineScope,
    private val readSnapshot: () -> EditorDraftSnapshot,
    private val onStateUpdate: (EditorSaveState) -> Unit,
    private val onMaterialized: (noteId: String, updatedAt: String, sessionKey: Long) -> Unit,
    private val onUpdatedAt: (String) -> Unit,
    private val onNotesChanged: () -> Unit,
    private val onToast: (String) -> Unit
) {
    private val mutex = Mutex()
    private var debounceJob: Job? = null
    private var lastSaved: SavedContentTuple? = null
    private var exitFlushed = false

    fun seedSavedBaseline(title: String, content: String, category: String) {
        lastSaved = SavedContentTuple(title, content, category)
    }

    fun updateSavedCategory(category: String) {
        lastSaved = lastSaved?.copy(category = category)
    }

    fun scheduleDebouncedSave() {
        onStateUpdate(EditorSaveState.DIRTY)
        debounceJob?.cancel()
        debounceJob = scope.launch {
            delay(AUTO_SAVE_DEBOUNCE_MS)
            persistLocked(manual = false)
        }
    }

    fun saveNow(manual: Boolean) {
        debounceJob?.cancel()
        scope.launch { persistLocked(manual = manual) }
    }

    suspend fun ensureMaterialized(): String? = mutex.withLock {
        val snap = readSnapshot()
        if (snap.noteId.isNotBlank()) return@withLock snap.noteId
        materializeUnlocked(snap)
    }

    suspend fun <T> withLock(block: suspend () -> T): T = mutex.withLock { block() }

    /** 删除笔记退出时取消防抖并跳过退页写回，避免已删笔记被二次回写。 */
    fun cancelPendingAndSkipFlush() {
        exitFlushed = true
        debounceJob?.cancel()
    }

    /** 退页同步捕获当前快照并经 `NonCancellable` 串行冲刷或静默清理空白草稿。 */
    fun flushBeforeExit() {
        if (exitFlushed) return
        exitFlushed = true
        debounceJob?.cancel()
        val snap = readSnapshot()
        val isEmpty = MarkdownEditHelpers.isEffectivelyEmpty(
            snap.title, snap.content, snap.tags, snap.pinned, snap.privacy
        )
        scope.launch {
            withContext(NonCancellable) {
                mutex.withLock {
                    if (snap.noteId.isBlank()) {
                        if (!isEmpty) materializeUnlocked(snap)
                        return@withLock
                    }
                    if (snap.noteId == freshDraftNoteId && isEmpty) {
                        repo.softDeleteNote(snap.noteId)
                        repo.purgeNote(snap.noteId)
                        onNotesChanged()
                        return@withLock
                    }
                    val target = SavedContentTuple(snap.title, snap.content, snap.category)
                    if (lastSaved != target) {
                        repo.updateNote(snap.noteId, SaveNoteRequest(snap.title, snap.content, snap.category, snap.kind))
                            .onSuccess {
                                lastSaved = target
                                onNotesChanged()
                            }
                    }
                }
            }
        }
    }

    private suspend fun persistLocked(manual: Boolean) = mutex.withLock {
        val snap = readSnapshot()
        val isEmpty = MarkdownEditHelpers.isEffectivelyEmpty(
            snap.title, snap.content, snap.tags, snap.pinned, snap.privacy
        )
        if (snap.noteId.isBlank()) {
            if (isEmpty) {
                onStateUpdate(EditorSaveState.SAVED)
                return@withLock
            }
            materializeUnlocked(snap)
            return@withLock
        }
        if (!manual && snap.noteId == freshDraftNoteId && isEmpty) {
            onStateUpdate(EditorSaveState.SAVED)
            return@withLock
        }
        val target = SavedContentTuple(snap.title, snap.content, snap.category)
        if (!manual && lastSaved == target) {
            onStateUpdate(EditorSaveState.SAVED)
            return@withLock
        }
        onStateUpdate(EditorSaveState.SAVING)
        repo.updateNote(snap.noteId, SaveNoteRequest(snap.title, snap.content, snap.category, snap.kind))
            .onSuccess { updated ->
                lastSaved = target
                onUpdatedAt(updated.updatedAt)
                onStateUpdate(EditorSaveState.SAVED)
                onNotesChanged()
                if (manual) onToast("已保存")
            }
            .onFailure { err ->
                onStateUpdate(EditorSaveState.ERROR)
                if (manual) onToast("保存失败：${err.message}")
            }
    }

    private suspend fun materializeUnlocked(snap: EditorDraftSnapshot): String? {
        val created = repo.createNote(SaveNoteRequest(snap.title, snap.content, snap.category, snap.kind))
            .onFailure { onToast("创建笔记失败：${it.message}") }
            .getOrNull() ?: return null
        if (snap.privacy.isNotBlank()) repo.setPrivacy(created.id, snap.privacy)
        if (snap.tags.isNotEmpty()) repo.setTags(created.id, snap.tags)
        if (snap.pinned) repo.togglePin(created.id)
        lastSaved = SavedContentTuple(snap.title, snap.content, snap.category)
        onMaterialized(created.id, created.updatedAt, sessionKey)
        onStateUpdate(EditorSaveState.SAVED)
        onNotesChanged()
        return created.id
    }

    companion object {
        const val AUTO_SAVE_DEBOUNCE_MS = 110L
    }
}
