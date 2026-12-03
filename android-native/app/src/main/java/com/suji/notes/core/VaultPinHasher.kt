package com.suji.notes.core

import java.security.MessageDigest

/**
 * 素记私密暗匣 PIN 码校验与加盐 SHA-256 哈希，与 Windows 桌面端 `vaultPin.ts` 逐字节一致。
 */
object VaultPinHasher {
    private const val PIN_SALT = "suji-vault-v1:"
    private val PIN_REGEX = Regex("^\\d{4,6}$")

    fun isValidPin(pin: String): Boolean = PIN_REGEX.matches(pin.trim())

    fun hashPin(pin: String): String {
        val payload = "$PIN_SALT${pin.trim()}"
        val digest = MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun verifyPin(pin: String, expectedHash: String?): Boolean {
        if (expectedHash.isNullOrBlank()) return false
        return hashPin(pin) == expectedHash.trim().lowercase()
    }
}
