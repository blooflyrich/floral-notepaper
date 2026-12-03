package com.suji.notes.ui.state

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * 私密暗匣领域状态（独立隔离，直接可跑 JVM 单元测试锁死 v3.2.2 隐私边界）：
 * - 未设 PIN 首次「移入暗匣」→ 先设 PIN → 完成后仅移入该笔记，绝不误跳转进暗匣；
 * - 「修改 PIN」完成后仅保存新哈希，绝不误跳转进暗匣；
 * - 切后台/左滑落锁瞬间清空解锁态与视图，并复位主页筛选。
 */
data class VaultUiState(
    val inVaultView: Boolean = false,
    val vaultUnlocked: Boolean = false,
    val dialogMode: VaultDialogMode? = null,
    val pendingAction: PendingVaultAction = PendingVaultAction.None,
    val contextHint: String? = null
)

class VaultStateHolder {

    private val _state = MutableStateFlow(VaultUiState())
    val state: StateFlow<VaultUiState> = _state.asStateFlow()

    private val _vaultPair = MutableStateFlow(false to false)
    val vaultPair: StateFlow<Pair<Boolean, Boolean>> = _vaultPair.asStateFlow()

    fun requestOpenVault(hasPin: Boolean) {
        val cur = _state.value
        if (cur.inVaultView && cur.vaultUnlocked) {
            lockVault()
            return
        }
        _state.update {
            it.copy(
                dialogMode = if (hasPin) VaultDialogMode.UNLOCK else VaultDialogMode.SET_PIN,
                pendingAction = PendingVaultAction.EnterVault,
                contextHint = if (hasPin) null else "首次使用私密暗匣，请先设置 4–6 位本地 PIN 码"
            )
        }
    }

    /**
     * 请求将单篇笔记移入暗匣：
     * - 若已设置 PIN，直接执行移入；
     * - 若尚未设置 PIN，先弹出 SET_PIN 弹窗并记录 MoveNoteToVault 挂起动作，设完后只移入不跳转。
     */
    fun requestMoveNoteToVault(
        noteId: String,
        hasPin: Boolean,
        onPerformMove: (String) -> Unit
    ) {
        if (hasPin) {
            onPerformMove(noteId)
            return
        }
        _state.update {
            it.copy(
                dialogMode = VaultDialogMode.SET_PIN,
                pendingAction = PendingVaultAction.MoveNoteToVault(noteId),
                contextHint = "首次移入暗匣前，请先设置 4–6 位暗匣 PIN 码"
            )
        }
    }

    fun requestChangePin(hasPin: Boolean) {
        _state.update {
            it.copy(
                dialogMode = if (hasPin) VaultDialogMode.CHANGE_PIN else VaultDialogMode.SET_PIN,
                pendingAction = PendingVaultAction.None,
                contextHint = null
            )
        }
    }

    fun onUnlockSuccess(
        onEnterVault: () -> Unit,
        onMoveNote: (String) -> Unit
    ) {
        val pending = _state.value.pendingAction
        when (pending) {
            is PendingVaultAction.MoveNoteToVault -> {
                _state.update {
                    it.copy(
                        dialogMode = null,
                        pendingAction = PendingVaultAction.None,
                        contextHint = null
                    )
                }
                onMoveNote(pending.noteId)
            }
            PendingVaultAction.EnterVault, PendingVaultAction.None -> {
                _vaultPair.value = true to true
                _state.update {
                    it.copy(
                        inVaultView = true,
                        vaultUnlocked = true,
                        dialogMode = null,
                        pendingAction = PendingVaultAction.None,
                        contextHint = null
                    )
                }
                onEnterVault()
            }
        }
    }

    fun onPinSaved(
        newHash: String,
        onPersistPinHash: (String) -> Unit,
        onEnterVault: () -> Unit,
        onMoveNote: (String) -> Unit,
        onPinChangedOnly: () -> Unit
    ) {
        onPersistPinHash(newHash)
        val mode = _state.value.dialogMode
        val pending = _state.value.pendingAction

        _state.update {
            it.copy(
                dialogMode = null,
                pendingAction = PendingVaultAction.None,
                contextHint = null
            )
        }

        when {
            mode == VaultDialogMode.CHANGE_PIN -> {
                onPinChangedOnly()
            }
            pending is PendingVaultAction.MoveNoteToVault -> {
                // 1:1 v3.2.2：首次设 PIN 并移入暗匣后停留在原列表，不误跳进暗匣
                onMoveNote(pending.noteId)
            }
            pending == PendingVaultAction.EnterVault -> {
                _vaultPair.value = true to true
                _state.update { it.copy(inVaultView = true, vaultUnlocked = true) }
                onEnterVault()
            }
            else -> {
                onPinChangedOnly()
            }
        }
    }

    fun dismissDialog() {
        _state.update {
            it.copy(
                dialogMode = null,
                pendingAction = PendingVaultAction.None,
                contextHint = null
            )
        }
    }

    fun lockVault(): Boolean {
        val wasOpen = _state.value.inVaultView || _state.value.vaultUnlocked
        if (wasOpen) {
            _vaultPair.value = false to false
            _state.update {
                it.copy(
                    inVaultView = false,
                    vaultUnlocked = false,
                    dialogMode = null,
                    pendingAction = PendingVaultAction.None,
                    contextHint = null
                )
            }
        }
        return wasOpen
    }
}
