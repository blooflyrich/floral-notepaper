package com.suji.notes.ui.state

/**
 * 素记顶层导航路由与弹层状态定义（严格按领域收口，避免巨石 ViewModel）。
 */
sealed interface SujiRoute {
    data object Home : SujiRoute
    data class Editor(
        val noteId: String,
        val draftKind: String = "markdown",
        val draftCategory: String = "",
        val draftInVault: Boolean = false,
        val sessionKey: Long = 0L
    ) : SujiRoute {
        val isUnsavedDraft: Boolean get() = noteId.isBlank()
    }
    data object Trash : SujiRoute
    data object Settings : SujiRoute
    data object About : SujiRoute
    data object CategoryBrowser : SujiRoute
}

enum class VaultDialogMode {
    UNLOCK,
    SET_PIN,
    CHANGE_PIN
}

sealed interface PendingVaultAction {
    data object None : PendingVaultAction
    data object EnterVault : PendingVaultAction
    data class MoveNoteToVault(val noteId: String) : PendingVaultAction
}

data class ImageAnnotateRequest(
    val noteId: String,
    val imageRef: String
)

data class MediaOverlayState(
    val lightboxNoteId: String? = null,
    val lightboxImages: List<String> = emptyList(),
    val lightboxInitialIndex: Int = 0,
    val annotateRequest: ImageAnnotateRequest? = null,
    val showQuickVoice: Boolean = false,
    val quickVoiceTargetNoteId: String? = null
)
