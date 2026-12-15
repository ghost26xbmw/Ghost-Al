package com.ghostai.assistant.data.model

import java.util.UUID

enum class EngineType(
    val id: String,
    val displayName: String,
    val fastModelLabel: String,
    val deepModelLabel: String,
    val description: String,
) {
    GEMINI(
        id = "gemini",
        displayName = "Google Gemini",
        fastModelLabel = "gemini-3.1-flash-lite",
        deepModelLabel = "gemini-4-hydrogen",
        description = "Çok modlu giriş, Web Arama ve en düşük gecikme.",
    ),
    CLAUDE(
        id = "claude",
        displayName = "Anthropic Claude",
        fastModelLabel = "claude-haiku-5-5",
        deepModelLabel = "claude-sonnet-4-5",
        description = "claude-haiku-5-5, claude-Mythos 5.2 ve Fable 5.2 akışlı yanıt seçenekleri.",
    );

    companion object {
        fun fromId(id: String?): EngineType =
            entries.firstOrNull { it.id.equals(id, ignoreCase = true) } ?: GEMINI
    }
}

enum class ClaudeModelTier(
    val apiId: String,
    val displayName: String,
    val subtitle: String,
) {
    AUTO("auto", "Otomatik (Haiku 5.5 / Sonnet 4.5)", "Moda göre otomatik seçer"),
    HAIKU_5_5("claude-haiku-5-5", "claude-haiku-5-5", "Düşük gecikmeli varsayılan Claude modeli"),
    MYTHOS_5_2("claude-mythos-5-2", "claude-Mythos 5.2", "Mythos 5.2 Claude profili"),
    FABLE_5_2("claude-fable-5-2", "Fable 5.2", "Fable 5.2 yaratıcı anlatım profili"),
    SONNET_4_5("claude-sonnet-4-5", "claude-sonnet-4-5", "Derin analiz ve uzun bağlam");

    companion object {
        fun fromId(id: String?): ClaudeModelTier =
            entries.firstOrNull { it.apiId.equals(id, ignoreCase = true) } ?: AUTO
    }
}

enum class SpeedMode(val apiValue: String, val label: String, val subtitle: String) {
    FAST("fast", "Hızlı", "Anlık hafif model"),
    AUTO("auto", "Otomatik", "Soruya göre seçer"),
    DEEP("deep", "Güçlü", "Derin akıl yürütme");

    companion object {
        fun fromApi(value: String?): SpeedMode =
            entries.firstOrNull { it.apiValue.equals(value, ignoreCase = true) } ?: AUTO
    }
}

enum class MessageRole {
    USER,
    ASSISTANT,
}

data class ChatMessage(
    val id: String = UUID.randomUUID().toString(),
    val role: MessageRole,
    val content: String,
    val createdAtMs: Long = System.currentTimeMillis(),
    val modelUsed: String? = null,
    val engineUsed: EngineType? = null,
    val fallbackFrom: String? = null,
    val isError: Boolean = false,
)

enum class VoiceUiPhase(val label: String) {
    IDLE("Hazır"),
    LISTENING("Dinliyor..."),
    THINKING("Düşünüyor..."),
    SPEAKING("Konuşuyor..."),
}

enum class AudioOutputRoute(val label: String) {
    SPEAKER("Hoparlör"),
    BLUETOOTH("Bluetooth Kulaklık"),
    EARPIECE("Ahize"),
}

data class LiveVoiceUiState(
    val isActive: Boolean = false,
    val phase: VoiceUiPhase = VoiceUiPhase.IDLE,
    val liveUserTranscript: String = "",
    val liveAssistantTranscript: String = "",
    val activeEngine: EngineType = EngineType.GEMINI,
    val activeModel: String = "",
    val fallbackNotice: String? = null,
    val micLevel: Float = 0f,
    val audioRoute: AudioOutputRoute = AudioOutputRoute.SPEAKER,
    val bluetoothAvailable: Boolean = false,
    val isMicHardwareActive: Boolean = false,
    val errorMessage: String? = null,
)

enum class PermissionStatus {
    GRANTED,
    DENIED,
    PERMANENTLY_DENIED,
    NOT_REQUIRED,
}

data class GhostPermissionItem(
    val id: String,
    val manifestPermission: String?,
    val title: String,
    val explanation: String,
    val status: PermissionStatus,
    val isSpecialOverlay: Boolean = false,
)
