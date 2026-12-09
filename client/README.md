# SISO Retrofit client

This standalone Kotlin/JVM module mirrors the backend HTTP routes in `SisoApiService`. Use a base URL with a trailing slash, for example `https://api.example/`, and provide the app's current JWT and organization context:

```kotlin
val api = SisoApiClient.create(
    baseUrl = "https://api.example/",
    cacheDirectory = cacheDir.resolve("siso-http"),
    jwtTokenProvider = JwtTokenProvider { tokenStore.accessToken() },
    organizationContextManager = OrganizationContextManager { organizationStore.currentId() },
    debugLogging = false,
)
```

For an app with auth, use the authenticated bundle. Implement `AuthTokenStore` in the Android app backed by `EncryptedSharedPreferences`, and implement `LoginNavigationHandler` with the app's navigation controller:

```kotlin
val client = SisoApiClient.createAuthenticated(
    baseUrl = "https://api.example/",
    cacheDirectory = cacheDir.resolve("siso-http"),
    authTokenStore = encryptedPreferencesTokenStore,
    organizationContextManager = organizationContextManager,
    loginNavigationHandler = LoginNavigationHandler {
        navController.navigate("login") {
            popUpTo(0)
        }
    },
    debugLogging = false,
)

val api = client.api
val authRepository = client.authRepository
```

`AuthRepository` exposes `login`, `register`, `refreshToken` and `recover`. The backend implements `POST /api/v1/auth/register` (`ci`, `nombreCompleto`, `password`), `/login` (`ci`, `password`), and `/refresh`. Registration returns a public user profile; call login to obtain non-empty `accessToken` and `refreshToken` strings. Refresh tokens are stored hashed and rotated. Password recovery remains unavailable until a delivery provider is configured. Auth request bodies are `JsonObject`s so the Android app can supply fields matching its identity provider.

The configured OkHttp `Authenticator` reads the refresh token from `AuthTokenStore`, uses an authentication-only Retrofit client so refresh calls do not recursively authenticate, rotates/saves both tokens, and retries the original request once. If refresh fails or no refresh token remains, it clears the token store and invokes `LoginNavigationHandler` once to return the app to Login. The token-store implementation must use EncryptedSharedPreferences (or an equivalent encrypted store) and synchronize/atomically persist token pairs.

## Offline registration

The Android `android-news` module provides `OfflineRegistrationManager` and `KeystorePendingRegistrationStore`. Queue registration while offline with `queueRegistration()`; the pending CI, name and password are encrypted with an AES-GCM key held by Android Keystore before they are persisted. Call `syncPending()` when connectivity returns. A pending item is removed only after the backend accepts registration (or the same credentials successfully log in after a duplicate response) and login succeeds. The consuming app is responsible for invoking sync when its connectivity policy allows it.

The core `AuthRepository.register()` remains a direct network call. Do not copy pending registration credentials into logs, analytics or unencrypted storage.

An Android app can implement the storage boundary with `androidx.security:security-crypto`:

```kotlin
class EncryptedPreferencesAuthTokenStore(
    context: Context,
) : AuthTokenStore {
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()
    private val preferences = EncryptedSharedPreferences.create(
        context,
        "siso_auth",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    @Synchronized
    override fun accessToken(): String? = preferences.getString("access", null)

    @Synchronized
    override fun refreshToken(): String? = preferences.getString("refresh", null)

    @Synchronized
    override fun saveTokens(accessToken: String, refreshToken: String) {
        check(
            preferences.edit()
                .putString("access", accessToken)
                .putString("refresh", refreshToken)
                .commit(),
        ) { "Could not persist authentication tokens" }
    }

    @Synchronized
    override fun clearTokens() {
        check(preferences.edit().clear().commit()) {
            "Could not clear authentication tokens"
        }
    }
}
```

`LoginNavigationHandler` runs from OkHttp's authenticator thread; post navigation to the Android main looper before using `NavController`.

List methods default to `cursor = null` and `limit = 20`, and return `PagedResponse<T>`. Request and response payloads use Gson `JsonElement` so the client can be used without duplicating every domain DTO; callers can map them to app-specific models.

The client uses 30-second timeouts and a 10 MiB OkHttp disk cache. Tenant-scoped responses are marked `no-store` to prevent data from one organization being served after switching context. Unauthenticated successful GET responses may be cached for 60 seconds unless the server supplies its own cache policy. OkHttp handles transparent gzip response decompression. Debug logging is opt-in and does not log request/response bodies.

`LocalRateLimiter.shared` limits backend traffic to 10 requests/second, permits three login attempts per minute, and caps concurrent uploads at five. Requests wait for a token when the request bucket is empty; a fourth login attempt is rejected with `LoginRateLimitExceededException`. The shared instance is used by default across the API client, auth client, and upload manager. Pass the same custom `LocalRateLimiter` to `SisoApiClient`/`createAuthenticated` and `MediaUploadManager` when configuring or testing a different policy.

`NetworkErrorHandler.map(error)` converts transport and HTTP failures to `SisoError` variants. A 401 clears the authenticated session and invokes the configured Login navigation handler; 429 and 5xx errors are retryable through `executeWithRetry`, which defaults to three retries. It respects numeric or HTTP-date `Retry-After` values (default one second), uses exponential backoff for server errors, and caps retry waits at 30 seconds. Other HTTP statuses are returned as non-retryable mapped errors to the caller.

## Offline news synchronization

`SyncRepository.createNewsOffline()` stores a news draft and a `NOTICIA/CREATE` operation through `SyncLocalStore`; it does not make a network request. `syncChanges()` submits up to 100 queued operations with a stable `Idempotency-Key`, records processed and failed operation IDs, and pulls changes. `DeltaPullManager` follows every cursor page and advances the stored timestamp only after all pages are saved. The sync endpoints require an authenticated authority/administrator and the active `X-Organization-Id` must match the requested organization.

This JVM module intentionally defines `SyncLocalStore` as a persistence boundary rather than shipping an in-memory or Android-specific database. The Android app must implement it with durable storage (for example Room), atomically saving the local draft and outbox operation and deduplicating pulled records by `operationId`. The in-memory store in the sync tests is test-only.

## Offline election votes

The Android `android-news` module provides `OfflineVoteSyncManager` and `KeystoreOfflineVoteStore`. `queueVote()` records an encrypted pending ballot and a stable `Idempotency-Key` without making a network request. `syncPending()` sends `URGENTE` votes before normal-priority votes for the active organization and removes each ballot only after a successful response. The app should invoke it when connectivity returns. Ballot fields are encrypted with an AES-GCM key held by Android Keystore.

The backend returns a `reciboHash`; the vote endpoint's idempotency interceptor replays the original receipt for the same key and payload. The E2E tests compare the persisted commitment and receipt hashes and ensure the replay does not create another vote. The five-second threshold is measured by the instrumented test; it is a test assertion, not a latency guarantee under arbitrary network conditions.

## Media uploads

`MediaUploadManager.upload(file)` emits `Flow<UploadProgress>`. Prepared files smaller than 5 MiB use multipart `POST /api/v1/documents/upload`; files at least 5 MiB use `POST /api/v1/documents/init`, `PUT /api/v1/documents/{uploadId}/chunk?chunkNumber={zeroBasedIndex}`, and `POST /api/v1/documents/{uploadId}/complete`. The assumed request parts/JSON fields are represented in `MediaUploadModels.kt`. These generic document-upload routes are a client contract only; the backend currently has no matching controller, so a server implementation is required before connecting to it.

Images are resized without upscaling to fit within 1920x1920, converted to JPEG at quality 85, and then uploaded. For videos, the JVM preprocessor requires `ffprobe` and `ffmpeg` on `PATH` (or executable paths passed to `JvmMediaPreprocessor`); videos longer than 30 seconds are transcoded to H.264/AAC MP4 with a maximum 1280x720 frame. Upload progress covers the prepared file bytes and completes with the server response in the final event. Temporary compressed files are removed when upload finishes or fails.

Build from this directory with `gradle build`.

The Android Paging 3 + Room news repository is in the `android-news` library module. Add that module to an Android app and provide its Room-backed `SisoNewsDatabase`; `NewsRepository.news(organizationId)` returns a `Flow<PagingData<JsonElement>>`. The feed first loads from `GET /api/v1/news` and transactionally caches each successful page in the organization-scoped Room tables. On request or HTTP failure it reads the matching cached page; if that page is absent or Room also fails, Paging receives `LoadResult.Error`. The standalone JVM client remains separate because its media preprocessor uses JVM-only APIs.

Build the Android library with an installed Android SDK using `gradle -p android-news testDebugUnitTest`.

The `androidTest` suite includes a MockWebServer check that queues a registration without making network calls, verifies its persisted credentials are encrypted, and syncs when the server is available. It also tests offline voting, urgent-first dispatch, the stable idempotency key and receipt hash within five seconds, plus the account/news sync and second-device pull/hash flow. To run against a real Compose API from the standard Android emulator, start the stack and use `gradle -p client/android-news connectedAndroidTest -PsisoApiBaseUrl=http://10.0.2.2:3000/`; backend E2E then verifies stored vote hashes and idempotent replay. On other devices, pass a reachable HTTPS URL or the host's LAN address. The JVM sync tests also cover the mock-device pull and hash check without an Android SDK.

## Realtime notifications

`WebSocketClient` connects to the server's `/notifications` Socket.IO namespace using `auth: { token, orgId? }`, matching the backend handshake. It enables automatic reconnect with exponential backoff (1 second initial delay, capped at 30 seconds with jitter), parses any incoming event into `SisoEvent`, and exposes events and connection state as flows. Call `reconnectWithLatestCredentials()` after rotating the JWT.

The Android `android-news` library includes `SisoFcmService` and `NotificationService`. The consuming app must configure Firebase Messaging and its `google-services.json`, initialize `SisoFcmService` with the authenticated Retrofit API in its `Application`, and request `POST_NOTIFICATIONS` on Android 13+:

```kotlin
class SisoApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val api = SisoApiClient.createAuthenticated(
            baseUrl = BuildConfig.API_BASE_URL,
            cacheDirectory = cacheDir.resolve("siso-http"),
            authTokenStore = authTokenStore,
            organizationContextManager = organizationContextManager,
            loginNavigationHandler = loginNavigationHandler,
        ).api
        SisoFcmService.initialize(api)
    }
}
```

The service displays mandato, compromiso, noticia, resultado, and fallecimiento events in category channels; messages also enter `FcmNotificationRelay` and are emitted as `SisoEventSource.FCM` only while the socket is disconnected. `onNewToken()` saves the latest registration token and posts it to `POST /api/v1/users/fcm-token`. If no authenticated session/network is available, the token remains persisted; call `SisoFcmService.syncPendingToken(context)` after the user signs in. The backend endpoint updates only the authenticated active user.
