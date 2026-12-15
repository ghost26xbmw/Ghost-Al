package com.ghostai.assistant.voice

import com.ghostai.assistant.data.model.LiveVoiceUiState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Canlı Konuşma durumunu ve gizlilik donanım göstergelerini (mikrofon / kamera)
 * uygulama ve servisler arasında paylaşır.
 */
object LiveVoiceStateHolder {
    private val _state = MutableStateFlow(LiveVoiceUiState())
    val state: StateFlow<LiveVoiceUiState> = _state.asStateFlow()

    private val _isCameraActive = MutableStateFlow(false)
    val isCameraActive: StateFlow<Boolean> = _isCameraActive.asStateFlow()

    fun update(transform: (LiveVoiceUiState) -> LiveVoiceUiState) {
        _state.update(transform)
    }

    fun setCameraActive(active: Boolean) {
        _isCameraActive.value = active
    }
}
