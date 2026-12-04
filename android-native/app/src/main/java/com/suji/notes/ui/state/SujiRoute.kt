package com.suji.notes.ui.state

/**
 * 素记顶层导航路由与弹层状态定义（严格按领域收口，避免巨石 ViewModel）。
 */
sealed interface SujiRoute {
    /**
     * 导航级身份键：草稿首次落盘原地回填 `noteId` 时保持同一 `sessionKey`，
     * 防止根导航壳误判为“切页”而强制清焦并收起正在输入标题/正文的软键盘。
     */
    val navigationKey: Any
        get() = when (this) {
            is Editor -> "editor:$sessionKey"
            else -> this
        }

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
