package com.siso.api.storage

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class KeystoreEncryptedPreferences(
    context: Context,
    preferencesName: String,
) {
    private val preferences = context.applicationContext.getSharedPreferences(
        preferencesName,
        Context.MODE_PRIVATE,
    )
    private val keyAlias = "siso.encrypted-payload.${sha256(preferencesName).take(32)}"

    fun read(): String? = synchronized(PROCESS_LOCK) { readUnlocked() }

    fun write(value: String?) {
        synchronized(PROCESS_LOCK) { writeUnlocked(value) }
    }

    fun <T> update(transform: (String?) -> Pair<String?, T>): T =
        synchronized(PROCESS_LOCK) {
            val (value, result) = transform(readUnlocked())
            writeUnlocked(value)
            result
        }

    private fun readUnlocked(): String? {
        val encoded = preferences.getString(PAYLOAD_KEY, null) ?: return null
        val packed = Base64.decode(encoded, Base64.NO_WRAP)
        check(packed.size > GCM_IV_LENGTH) { "Encrypted local data is corrupted" }
        val iv = packed.copyOfRange(0, GCM_IV_LENGTH)
        val ciphertext = packed.copyOfRange(GCM_IV_LENGTH, packed.size)
        val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, encryptionKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher.doFinal(ciphertext).toString(StandardCharsets.UTF_8)
    }

    private fun writeUnlocked(value: String?) {
        if (value == null) {
            check(preferences.edit().remove(PAYLOAD_KEY).commit()) {
                "Could not clear encrypted local data"
            }
            return
        }
        val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, encryptionKey())
        val ciphertext = cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
        val encoded = Base64.encodeToString(cipher.iv + ciphertext, Base64.NO_WRAP)
        check(preferences.edit().putString(PAYLOAD_KEY, encoded).commit()) {
            "Could not persist encrypted local data"
        }
    }

    private fun encryptionKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        (keyStore.getKey(keyAlias, null) as? SecretKey)?.let { return it }

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(StandardCharsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte) }

    private companion object {
        const val ANDROID_KEY_STORE = "AndroidKeyStore"
        const val CIPHER_TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_IV_LENGTH = 12
        const val GCM_TAG_BITS = 128
        const val PAYLOAD_KEY = "payload"
        val PROCESS_LOCK = Any()
    }
}
