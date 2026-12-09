package com.siso.api.auth

import android.content.Context
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.siso.api.AuthRepository
import com.siso.api.storage.KeystoreEncryptedPreferences
import java.nio.charset.StandardCharsets
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import retrofit2.HttpException

data class PendingRegistration(
    val id: String,
    val ci: String,
    val nombreCompleto: String,
    val password: String,
) {
    override fun toString(): String =
        "PendingRegistration(id=$id, ci=[redacted], nombreCompleto=[redacted], password=[redacted])"
}

data class RegistrationSyncResult(
    val registrationId: String,
    val userId: String?,
)

interface PendingRegistrationStore {
    suspend fun enqueue(registration: PendingRegistration)

    suspend fun loadPending(): List<PendingRegistration>

    suspend fun remove(registrationId: String)
}

class OfflineRegistrationManager(
    private val authRepository: AuthRepository,
    private val store: PendingRegistrationStore,
) {
    suspend fun queueRegistration(
        ci: String,
        nombreCompleto: String,
        password: String,
    ): String {
        require(ci.length in 3..32) { "ci must contain between 3 and 32 characters" }
        require(nombreCompleto.trim().length in 2..120) {
            "nombreCompleto must contain between 2 and 120 characters"
        }
        require(password.length in 12..128) {
            "password must contain between 12 and 128 characters"
        }
        require(password.toByteArray(StandardCharsets.UTF_8).size <= MAX_BCRYPT_PASSWORD_BYTES) {
            "password must not exceed 72 UTF-8 bytes"
        }

        val registrationId = UUID.randomUUID().toString()
        store.enqueue(
            PendingRegistration(
                id = registrationId,
                ci = ci,
                nombreCompleto = nombreCompleto.trim(),
                password = password,
            ),
        )
        return registrationId
    }

    suspend fun syncPending(): List<RegistrationSyncResult> {
        val completed = mutableListOf<RegistrationSyncResult>()
        for (registration in store.loadPending()) {
            val registrationBody = JsonObject().apply {
                addProperty("ci", registration.ci)
                addProperty("nombreCompleto", registration.nombreCompleto)
                addProperty("password", registration.password)
            }

            val userId = try {
                authRepository.register(registrationBody)
                    .asJsonObject
                    .get("id")
                    ?.takeUnless { it.isJsonNull }
                    ?.asString
                    ?.takeIf(String::isNotBlank)
                    ?: throw IllegalStateException(
                        "Registration response did not contain a user id",
                    )
            } catch (error: HttpException) {
                if (error.code() != 409) throw error
                null
            }

            authRepository.login(
                JsonObject().apply {
                    addProperty("ci", registration.ci)
                    addProperty("password", registration.password)
                },
            )
            store.remove(registration.id)
            completed += RegistrationSyncResult(registration.id, userId)
        }
        return completed
    }

    private companion object {
        const val MAX_BCRYPT_PASSWORD_BYTES = 72
    }
}

class KeystorePendingRegistrationStore(
    context: Context,
    private val preferencesName: String = DEFAULT_PREFERENCES_NAME,
) : PendingRegistrationStore {
    private val encryptedPreferences =
        KeystoreEncryptedPreferences(context, preferencesName)

    override suspend fun enqueue(registration: PendingRegistration) {
        withContext(Dispatchers.IO) {
            encryptedPreferences.update { serialized ->
                val current = decodePending(serialized)
                check(current.none { it.id == registration.id }) {
                    "Pending registration already exists"
                }
                encodePending(current + registration) to Unit
            }
        }
    }

    override suspend fun loadPending(): List<PendingRegistration> =
        withContext(Dispatchers.IO) { decodePending(encryptedPreferences.read()) }

    override suspend fun remove(registrationId: String) {
        withContext(Dispatchers.IO) {
            encryptedPreferences.update { serialized ->
                decodePending(serialized)
                    .filterNot { it.id == registrationId }
                    .let { remaining -> encodePending(remaining) to Unit }
            }
        }
    }

    private fun decodePending(serialized: String?): List<PendingRegistration> {
        if (serialized == null) return emptyList()
        val array = JsonParser.parseString(serialized).asJsonArray
        return array.map { element ->
            val value = element.asJsonObject
            PendingRegistration(
                id = value.get("id").asString,
                ci = value.get("ci").asString,
                nombreCompleto = value.get("nombreCompleto").asString,
                password = value.get("password").asString,
            )
        }
    }

    private fun encodePending(registrations: List<PendingRegistration>): String? {
        if (registrations.isEmpty()) return null
        return JsonArray().apply {
            registrations.forEach { registration ->
                add(
                    JsonObject().apply {
                        addProperty("id", registration.id)
                        addProperty("ci", registration.ci)
                        addProperty("nombreCompleto", registration.nombreCompleto)
                        addProperty("password", registration.password)
                    },
                )
            }
        }.toString()
    }

    private companion object {
        const val DEFAULT_PREFERENCES_NAME = "siso_pending_registrations"
    }
}
