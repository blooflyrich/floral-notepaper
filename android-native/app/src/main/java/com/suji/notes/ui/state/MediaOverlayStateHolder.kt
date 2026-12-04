package com.suji.notes.ui.state

import androidx.compose.runtime.Immutable
import com.suji.notes.core.SaveNoteRequest
import com.suji.notes.core.SujiRepository
import com.suji.notes.ui.voice.VoiceNoteFormatter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

enum class VoiceRecordMode {
    STANDALONE_PUBLIC,
    STANDALONE_VAULT,
    APPEND_TO_EDITOR
}

@Immutable
data class LightboxSession(
    val noteId: String,
    val images: List<String>,
    val initialIndex: Int,
    val canAnnotate: Boolean
)

@Immutable
data class PosterNoteData(
    val title: String,
    val content: String,
    val isPlain: Boolean,
    val category: String = "",
    val tags: List<String> = emptyList(),
    val updatedAt: String = "",
    val wordCount: Int = 0
)

@Immutable
data class MediaOverlayUiState(
    val voiceRecordingOpen: Boolean = false,
    val voiceMode: VoiceRecordMode = VoiceRecordMode.STANDALONE_PUBLIC,
    val lightbox: LightboxSession? = null,
    val annotator: ImageAnnotateRequest? = null,
    val posterNote: PosterNoteData? = null
) {
    /** 任一媒体/录音浮层激活时关闭底层 `SujiSwipeBackContainer`，防止涂鸦/缩放/录音被误滑退出。 */
    val hasBlockingOverlay: Boolean
        get() = voiceRecordingOpen || lightbox != null || annotator != null || posterNote != null
}

/**
 * 全局媒体与录音浮层状态托管器（独立于 `AppSessionViewModel`，严格维持单文件 ≤450 行）：
 * - 全局语音速记 4 入口（桌面快捷方式 / 底栏麦克风 / 编辑器 3 触发点；悬浮球由 `FloatingBubbleService` 独立录制入库）；
 * - 多图高清灯箱（`HorizontalPager` + telephoto 缩放）与 3 文件涂鸦标注；
 * - 通栏宣纸素记长图海报预览与导出。
 */
class MediaOverlayStateHolder(
    private val scope: CoroutineScope,
    private val repo: SujiRepository,
    private val isVaultOpen: () -> Boolean,
    private val activeCategory: () -> String,
    private val defaultNoteKind: () -> String,
    private val onReloadNotes: () -> Unit,
    private val onToast: (String) -> Unit
) {
    private val _state = MutableStateFlow(MediaOverlayUiState())
    val state: StateFlow<MediaOverlayUiState> = _state.asStateFlow()

    @Volatile
    private var editorVoiceCommit: (suspend (File) -> Unit)? = null

    @Volatile
    private var imageReplaceHandler: ((oldRef: String, newRef: String) -> Unit)? = null

    fun startStandaloneVoice() {
        if (_state.value.voiceRecordingOpen) return
        editorVoiceCommit = null
        val mode = if (isVaultOpen()) VoiceRecordMode.STANDALONE_VAULT else VoiceRecordMode.STANDALONE_PUBLIC
        _state.update { it.copy(voiceRecordingOpen = true, voiceMode = mode) }
    }

    fun startEditorVoice(onCommitTempFile: suspend (File) -> Unit) {
        if (_state.value.voiceRecordingOpen) return
        editorVoiceCommit = onCommitTempFile
        _state.update { it.copy(voiceRecordingOpen = true, voiceMode = VoiceRecordMode.APPEND_TO_EDITOR) }
    }

    fun dismissVoice() {
        editorVoiceCommit = null
        _state.update { it.copy(voiceRecordingOpen = false) }
    }

    suspend fun commitVoiceRecording(
        tempFile: File,
        titlePrefix: String,
        savedPublicToast: String,
        savedVaultToast: String,
        saveFailedToast: String
    ) {
        val currentMode = _state.value.voiceMode
        val appendCb = editorVoiceCommit
        if (currentMode == VoiceRecordMode.APPEND_TO_EDITOR && appendCb != null) {
            appendCb.invoke(tempFile)
            return
        }
        val saveToVault = currentMode == VoiceRecordMode.STANDALONE_VAULT
        val kind = if (defaultNoteKind() == "plain") "plain" else "markdown"
        val title = VoiceNoteFormatter.buildVoiceNoteTitleNow(titlePrefix)
        val category = if (saveToVault) "" else activeCategory()

        val created = repo.createNote(
            SaveNoteRequest(title = title, content = "", category = category, kind = kind)
        ).getOrElse { err ->
            onToast("$saveFailedToast：${err.message.orEmpty()}")
            return
        }

        // 若处于暗匣态，第一时间写入 vault 隐私属性，防止任何异步刷新短暂泄露至公开列表
        if (saveToVault) {
            repo.setPrivacy(created.id, "vault").onFailure { err ->
                repo.purgeNote(created.id)
                onToast("$saveFailedToast：${err.message.orEmpty()}")
                return
            }
        }

        val audioRel = repo.saveAudioFromPath(created.id, tempFile.absolutePath).getOrElse { err ->
            repo.purgeNote(created.id)
            onToast("$saveFailedToast：${err.message.orEmpty()}")
            return
        }

        val body = VoiceNoteFormatter.buildAudioHtmlTag(audioRel, isPlain = created.isPlain)
        repo.updateNote(
            created.id,
            SaveNoteRequest(title = created.title, content = body, category = created.category, kind = created.kind)
        ).onSuccess {
            onReloadNotes()
            onToast(if (saveToVault) savedVaultToast else savedPublicToast)
        }.onFailure { err ->
            onToast("$saveFailedToast：${err.message.orEmpty()}")
        }
    }

    fun openLightbox(
        noteId: String,
        allImages: List<String>,
        clickedSrc: String,
        canAnnotate: Boolean,
        onReplaceImage: ((oldRef: String, newRef: String) -> Unit)? = null
    ) {
        val list = if (allImages.isNotEmpty()) allImages else listOf(clickedSrc)
        val idx = resolveInitialImageIndex(list, clickedSrc)
        imageReplaceHandler = onReplaceImage
        _state.update {
            it.copy(
                lightbox = LightboxSession(
                    noteId = noteId,
                    images = list,
                    initialIndex = idx,
                    canAnnotate = canAnnotate
                )
            )
        }
    }

    fun dismissLightbox() {
        _state.update { it.copy(lightbox = null) }
        if (_state.value.annotator == null) imageReplaceHandler = null
    }

    fun openAnnotator(
        noteId: String,
        imageRef: String,
        onReplaceImage: ((oldRef: String, newRef: String) -> Unit)? = imageReplaceHandler
    ) {
        imageReplaceHandler = onReplaceImage
        _state.update {
            it.copy(
                lightbox = null,
                annotator = ImageAnnotateRequest(noteId = noteId, imageRef = imageRef)
            )
        }
    }

    fun notifyImageReplaced(oldRef: String, newRef: String) {
        imageReplaceHandler?.invoke(oldRef, newRef)
        onReloadNotes()
    }

    fun dismissAnnotator() {
        _state.update { it.copy(annotator = null) }
        imageReplaceHandler = null
    }

    fun openPosterFromNoteId(noteId: String, loadFailedMsg: String) {
        scope.launch {
            val note = repo.getNote(noteId).getOrNull()
            if (note == null || (note.privacy == "vault" && !isVaultOpen())) {
                onToast(loadFailedMsg)
                return@launch
            }
            _state.update {
                it.copy(
                    posterNote = PosterNoteData(
                        title = note.title,
                        content = note.content,
                        isPlain = note.isPlain,
                        category = note.category,
                        tags = note.tags,
                        updatedAt = note.updatedAt,
                        wordCount = note.wordCount
                    )
                )
            }
        }
    }

    fun openPosterDirect(data: PosterNoteData) {
        _state.update { it.copy(posterNote = data) }
    }

    fun dismissPoster() {
        _state.update { it.copy(posterNote = null) }
    }

    companion object {
        fun resolveInitialImageIndex(images: List<String>, targetSrc: String): Int {
            if (images.isEmpty()) return 0
            val exact = images.indexOf(targetSrc)
            if (exact >= 0) return exact
            val trimmed = targetSrc.trim()
            return images.indexOfFirst { it.trim() == trimmed }.coerceAtLeast(0)
        }
    }
}
