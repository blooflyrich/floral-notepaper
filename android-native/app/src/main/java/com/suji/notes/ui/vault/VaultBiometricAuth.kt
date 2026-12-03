package com.suji.notes.ui.vault

import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity

/**
 * 原生 Android 生物识别（指纹 / 面容）认证桥接，优先 BIOMETRIC_STRONG | BIOMETRIC_WEAK，
 * 并在用户选择「使用 PIN 码」或硬件不可用时平滑回落至本地 4–6 位暗匣 PIN 键盘。
 */
object VaultBiometricAuth {

    private const val ALLOWED_AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.BIOMETRIC_WEAK

    fun isAvailable(context: Context): Boolean {
        val res = BiometricManager.from(context).canAuthenticate(ALLOWED_AUTHENTICATORS)
        return res == BiometricManager.BIOMETRIC_SUCCESS
    }

    fun findFragmentActivity(context: Context): FragmentActivity? {
        var cur: Context? = context
        while (cur is ContextWrapper) {
            if (cur is FragmentActivity) return cur
            cur = cur.baseContext
        }
        return cur as? FragmentActivity
    }

    fun authenticate(
        activity: FragmentActivity,
        title: String = "开启素记暗匣",
        subtitle: String = "验证指纹或面容以查看私密笔记",
        negativeText: String = "使用 PIN 码",
        onSuccess: () -> Unit,
        onFallbackPin: () -> Unit,
        onError: (String) -> Unit
    ) {
        if (!isAvailable(activity)) {
            onFallbackPin()
            return
        }
        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    when (errorCode) {
                        BiometricPrompt.ERROR_NEGATIVE_BUTTON,
                        BiometricPrompt.ERROR_USER_CANCELED,
                        BiometricPrompt.ERROR_CANCELED -> onFallbackPin()
                        else -> onError(errString.toString().ifBlank { "可继续输入 PIN 码解锁" })
                    }
                }
            }
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setNegativeButtonText(negativeText)
            .setAllowedAuthenticators(ALLOWED_AUTHENTICATORS)
            .build()
        runCatching { prompt.authenticate(info) }.onFailure { onFallbackPin() }
    }
}
