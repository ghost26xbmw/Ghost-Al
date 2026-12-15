package com.ghostai.assistant.ui

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ghostai.assistant.GhostApplication
import com.ghostai.assistant.auth.GoogleSignInHelper
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.ClaudeModelTier
import com.ghostai.assistant.data.model.EngineType
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.data.model.SpeedMode
import com.ghostai.assistant.data.network.StreamEvent
import com.ghostai.assistant.data.security.UserSettingsState
import com.ghostai.assistant.voice.LiveVoiceStateHolder
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.util.UUID

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val container = (application as GhostApplication).container
    val settings: StateFlow<UserSettingsState> = container.secureStorage.settings
    val messages: StateFlow<List<ChatMessage>> = container.chatHistoryRepository.messages
    val liveVoiceState = LiveVoiceStateHolder.state
    val isCameraActive = LiveVoiceStateHolder.isCameraActive

    private val _isStreaming = MutableStateFlow(false)
    val isStreaming: StateFlow<Boolean> = _isStreaming.asStateFlow()

    private val _pendingPhotoBytes = MutableStateFlow<ByteArray?>(null)
    val pendingPhotoBytes: StateFlow<ByteArray?> = _pendingPhotoBytes.asStateFlow()

    private val _authStatusMessage = MutableStateFlow<String?>(null)
    val authStatusMessage: StateFlow<String?> = _authStatusMessage.asStateFlow()

    private var activeStreamJob: Job? = null

    fun setPreferredEngine(engine: EngineType) {
        container.secureStorage.setPreferredEngine(engine)
    }

    fun setClaudeModel(model: ClaudeModelTier) {
        container.secureStorage.setClaudeModel(model)
    }

    fun setSpeedMode(mode: SpeedMode) {
        container.secureStorage.setSpeedMode(mode)
    }

    fun setAutoFallback(enabled: Boolean) {
        container.secureStorage.setAutoFallback(enabled)
    }

    fun setGhostMode(enabled: Boolean) {
        container.secureStorage.setGhostMode(enabled)
    }

    fun updateBackendUrl(url: String) {
        container.secureStorage.setBackendBaseUrl(url)
    }

    fun clearHistory() {
        container.chatHistoryRepository.clearHistory()
    }

    fun attachCapturedBitmap(bitmap: Bitmap?) {
        LiveVoiceStateHolder.setCameraActive(false)
        if (bitmap == null) return
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
        _pendingPhotoBytes.value = out.toByteArray()
    }

    fun clearPendingPhoto() {
        _pendingPhotoBytes.value = null
    }

    fun signInWithGoogle(activityContext: Context) {
        viewModelScope.launch {
            _authStatusMessage.value = "Google hesabı doğrulanıyor..."
            val res = GoogleSignInHelper.signInWithGoogle(activityContext, container.secureStorage)
            _authStatusMessage.value = res.fold(
                onSuccess = { email -> "Oturum açıldı: $email" },
                onFailure = { err -> err.localizedMessage ?: "Google girişi tamamlanamadı." },
            )
        }
    }

    fun signOut() {
        GoogleSignInHelper.signOut(getApplication(), container.secureStorage)
        _authStatusMessage.value = "Oturum kapatıldı."
    }

    fun stopStreaming() {
        activeStreamJob?.cancel()
        activeStreamJob = null
        _isStreaming.value = false
    }

    fun sendMessage(rawPrompt: String) {
        val prompt = rawPrompt.trim()
        val photo = _pendingPhotoBytes.value
        if ((prompt.isEmpty() && photo == null) || _isStreaming.value) return

        val effectivePrompt = if (prompt.isNotEmpty()) prompt else "Bu fotoğrafı analiz et ve özetle."
        val currentSettings = settings.value
        val ghostMode = currentSettings.ghostMode

        val userMsg = ChatMessage(
            role = MessageRole.USER,
            content = if (photo != null) "[Kamera Görüntüsü] $effectivePrompt" else effectivePrompt,
        )
        container.chatHistoryRepository.addOrUpdateMessage(userMsg, ghostMode)
        _pendingPhotoBytes.value = null

        val assistantId = UUID.randomUUID().toString()
        container.chatHistoryRepository.addOrUpdateMessage(
            ChatMessage(id = assistantId, role = MessageRole.ASSISTANT, content = ""),
            ghostMode,
        )

        _isStreaming.value = true
        activeStreamJob = viewModelScope.launch {
            try {
                val priorHistory = container.chatHistoryRepository.messages.value.dropLast(2)
                container.aiStreamingClient.streamChat(
                    prompt = effectivePrompt,
                    history = priorHistory,
                    preferredEngine = currentSettings.preferredEngine,
                    speedMode = currentSettings.speedMode,
                    allowFallback = currentSettings.autoFallbackEnabled,
                    ghostMode = ghostMode,
                    imageJpegBytes = photo,
                    claudeModel = currentSettings.claudeModel,
                ) { event ->
                    when (event) {
                        is StreamEvent.Meta -> {
                            container.chatHistoryRepository.updateMeta(
                                messageId = assistantId,
                                modelUsed = event.model,
                                engineUsed = event.engine,
                                fallbackFrom = event.fallbackFrom,
                                ghostMode = ghostMode,
                            )
                        }
                        is StreamEvent.Delta -> {
                            container.chatHistoryRepository.appendDelta(
                                messageId = assistantId,
                                delta = event.text,
                                ghostMode = ghostMode,
                            )
                        }
                        is StreamEvent.Error -> {
                            container.chatHistoryRepository.addOrUpdateMessage(
                                ChatMessage(
                                    id = assistantId,
                                    role = MessageRole.ASSISTANT,
                                    content = event.message,
                                    isError = true,
                                ),
                                ghostMode,
                            )
                        }
                        StreamEvent.Done, is StreamEvent.Thought -> Unit
                    }
                }
            } finally {
                _isStreaming.value = false
            }
        }
    }
}
