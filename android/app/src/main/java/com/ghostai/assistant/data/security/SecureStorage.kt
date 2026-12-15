package com.ghostai.assistant.data.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.ghostai.assistant.BuildConfig
import com.ghostai.assistant.data.model.ClaudeModelTier
import com.ghostai.assistant.data.model.EngineType
import com.ghostai.assistant.data.model.SpeedMode
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class UserSettingsState(
    val preferredEngine: EngineType = EngineType.GEMINI,
    val claudeModel: ClaudeModelTier = ClaudeModelTier.AUTO,
    val speedMode: SpeedMode = SpeedMode.AUTO,
    val autoFallbackEnabled: Boolean = true,
    val backendBaseUrl: String = BuildConfig.DEFAULT_BACKEND_URL,
    val ghostMode: Boolean = false,
    val signedInEmail: String? = null,
    val isSignedIn: Boolean = false,
)

/**
 * Android Keystore (AES256-GCM) destekli şifreli yerel depolama.
 * AI sağlayıcı API anahtarları hiçbir zaman APK içine gömülmez veya istemcide tutulmaz;
 * yalnızca kullanıcının kısa ömürlü oturum jetonu ve tercihleri güvenli biçimde saklanır.
 */
class SecureStorage(context: Context) {

    private val prefs: SharedPreferences = createEncryptedPrefs(context.applicationContext)

    private val _settings = MutableStateFlow(loadSettings())
    val settings: StateFlow<UserSettingsState> = _settings.asStateFlow()

    private fun createEncryptedPrefs(appContext: Context): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()

            EncryptedSharedPreferences.create(
                appContext,
                PREFS_FILE,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        } catch (_: Exception) {
            // Keystore anahtarı bozulursa sıfırlayıp yeniden şifreli depolama oluştur
            appContext.deleteSharedPreferences(PREFS_FILE)
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                PREFS_FILE,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        }
    }

    private fun loadSettings(): UserSettingsState {
        val token = prefs.getString(KEY_ID_TOKEN, null)
        return UserSettingsState(
            preferredEngine = EngineType.fromId(prefs.getString(KEY_PREFERRED_ENGINE, EngineType.GEMINI.id)),
            claudeModel = ClaudeModelTier.fromId(prefs.getString(KEY_CLAUDE_MODEL, ClaudeModelTier.AUTO.apiId)),
            speedMode = SpeedMode.fromApi(prefs.getString(KEY_SPEED_MODE, SpeedMode.AUTO.apiValue)),
            autoFallbackEnabled = prefs.getBoolean(KEY_AUTO_FALLBACK, true),
            backendBaseUrl = prefs.getString(KEY_BACKEND_URL, BuildConfig.DEFAULT_BACKEND_URL)
                ?.trimEnd('/')
                ?.ifBlank { BuildConfig.DEFAULT_BACKEND_URL }
                ?: BuildConfig.DEFAULT_BACKEND_URL,
            ghostMode = prefs.getBoolean(KEY_GHOST_MODE, false),
            signedInEmail = prefs.getString(KEY_USER_EMAIL, null),
            isSignedIn = !token.isNullOrBlank(),
        )
    }

    fun getIdToken(): String? = prefs.getString(KEY_ID_TOKEN, null)

    fun getGuestToken(): String? = prefs.getString(KEY_GUEST_TOKEN, null)

    fun getEffectiveBearerToken(): String? =
        getIdToken()?.takeIf { it.isNotBlank() } ?: getGuestToken()?.takeIf { it.isNotBlank() }

    fun saveGuestToken(guestToken: String) {
        prefs.edit()
            .putString(KEY_GUEST_TOKEN, guestToken)
            .apply()
    }

    fun saveSession(idToken: String?, email: String?) {
        prefs.edit()
            .putString(KEY_ID_TOKEN, idToken)
            .putString(KEY_USER_EMAIL, email)
            .remove(KEY_GUEST_TOKEN)
            .apply()
        _settings.value = loadSettings()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_ID_TOKEN)
            .remove(KEY_USER_EMAIL)
            .remove(KEY_GUEST_TOKEN)
            .apply()
        _settings.value = loadSettings()
    }

    fun setPreferredEngine(engine: EngineType) {
        prefs.edit().putString(KEY_PREFERRED_ENGINE, engine.id).apply()
        _settings.value = loadSettings()
    }

    fun setClaudeModel(model: ClaudeModelTier) {
        prefs.edit().putString(KEY_CLAUDE_MODEL, model.apiId).apply()
        _settings.value = loadSettings()
    }

    fun setSpeedMode(mode: SpeedMode) {
        prefs.edit().putString(KEY_SPEED_MODE, mode.apiValue).apply()
        _settings.value = loadSettings()
    }

    fun setAutoFallback(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_FALLBACK, enabled).apply()
        _settings.value = loadSettings()
    }

    fun setBackendBaseUrl(url: String) {
        val normalized = url.trim().trimEnd('/')
        if (normalized.startsWith("https://") ||
            normalized.startsWith("http://10.0.2.2") ||
            normalized.startsWith("http://localhost")
        ) {
            prefs.edit().putString(KEY_BACKEND_URL, normalized).apply()
            _settings.value = loadSettings()
        }
    }

    fun setGhostMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_GHOST_MODE, enabled).apply()
        _settings.value = loadSettings()
    }

    companion object {
        private const val PREFS_FILE = "ghost_ai_keystore_prefs"
        private const val KEY_PREFERRED_ENGINE = "preferred_engine"
        private const val KEY_CLAUDE_MODEL = "claude_model"
        private const val KEY_SPEED_MODE = "speed_mode"
        private const val KEY_AUTO_FALLBACK = "auto_fallback"
        private const val KEY_BACKEND_URL = "backend_base_url"
        private const val KEY_GHOST_MODE = "ghost_mode"
        private const val KEY_ID_TOKEN = "firebase_id_token"
        private const val KEY_USER_EMAIL = "signed_in_email"
        private const val KEY_GUEST_TOKEN = "guest_session_token"
    }
}
