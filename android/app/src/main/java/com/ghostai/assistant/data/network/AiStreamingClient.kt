package com.ghostai.assistant.data.network

import android.util.Base64
import com.ghostai.assistant.data.local.ContextHistoryTrimmer
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.ClaudeModelTier
import com.ghostai.assistant.data.model.EngineType
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.data.model.SpeedMode
import com.ghostai.assistant.data.security.SecureStorage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.pow

sealed interface StreamEvent {
    data class Meta(
        val engine: EngineType,
        val model: String,
        val reason: String,
        val fallbackFrom: String? = null,
    ) : StreamEvent

    data class Delta(val text: String) : StreamEvent
    data class Thought(val text: String) : StreamEvent
    data class Error(val message: String) : StreamEvent
    data object Done : StreamEvent
}

/**
 * Bağlantıyı yeniden kullanan (HTTP keep-alive ConnectionPool), zaman aşımı ve
 * üstel geri çekilme (retry) + otomatik yedek motor geçişi destekleyen SSE istemcisi.
 * API anahtarları istemcide değil, yalnızca @GHOST AI arka uç proxy'sinde tutulur.
 */
class AiStreamingClient(
    private val secureStorage: SecureStorage,
) {
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(5, 5, TimeUnit.MINUTES))
        .connectTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .readTimeout(65, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    suspend fun streamChat(
        prompt: String,
        history: List<ChatMessage>,
        preferredEngine: EngineType,
        speedMode: SpeedMode,
        allowFallback: Boolean,
        ghostMode: Boolean,
        imageJpegBytes: ByteArray? = null,
        claudeModel: ClaudeModelTier = ClaudeModelTier.AUTO,
        onEvent: suspend (StreamEvent) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val settings = secureStorage.settings.value
        val googleToken = secureStorage.getIdToken()?.takeIf { it.isNotBlank() }
        val idToken = googleToken ?: run {
            secureStorage.getGuestToken()?.takeIf { it.isNotBlank() }
                ?: runCatching { fetchAndSaveGuestToken(settings.backendBaseUrl) }.getOrNull()
        }
        if (idToken.isNullOrBlank()) {
            onEvent(StreamEvent.Error("Misafir oturumu başlatılamadı. İnternet bağlantını kontrol et veya Ayarlar'dan Google ile giriş yap."))
            return@withContext
        }

        val trimmedHistory = ContextHistoryTrimmer.trim(history)
        val primaryEngine = preferredEngine
        val backupEngine = if (primaryEngine == EngineType.GEMINI) EngineType.CLAUDE else EngineType.GEMINI

        var primaryEmittedDelta = false
        val primaryResult = runCatching {
            executeSingleEngineWithRetry(
                baseUrl = settings.backendBaseUrl,
                idToken = idToken,
                prompt = prompt,
                trimmedHistory = trimmedHistory,
                engine = primaryEngine,
                speedMode = speedMode,
                claudeModel = claudeModel,
                allowServerFallback = allowFallback,
                ghostMode = ghostMode,
                imageJpegBytes = imageJpegBytes,
                onEvent = { evt ->
                    if (evt is StreamEvent.Delta) primaryEmittedDelta = true
                    onEvent(evt)
                },
            )
        }

        val primaryErr = primaryResult.exceptionOrNull()
        if (primaryErr is CancellationException) throw primaryErr

        if (primaryErr != null) {
            if (allowFallback && !primaryEmittedDelta) {
                onEvent(
                    StreamEvent.Meta(
                        engine = backupEngine,
                        model = if (backupEngine == EngineType.CLAUDE) {
                            backupEngine.fastModelLabel
                        } else {
                            backupEngine.fastModelLabel
                        },
                        reason = "${primaryEngine.displayName} yanıt vermedi; otomatik olarak ${backupEngine.displayName} motoruna geçildi.",
                        fallbackFrom = primaryEngine.id,
                    )
                )
                val backupResult = runCatching {
                    executeSingleEngineWithRetry(
                        baseUrl = settings.backendBaseUrl,
                        idToken = idToken,
                        prompt = prompt,
                        trimmedHistory = trimmedHistory,
                        engine = backupEngine,
                        speedMode = speedMode,
                        claudeModel = claudeModel,
                        allowServerFallback = false,
                        ghostMode = ghostMode,
                        imageJpegBytes = imageJpegBytes,
                        onEvent = onEvent,
                    )
                }
                val backupErr = backupResult.exceptionOrNull()
                if (backupErr is CancellationException) throw backupErr
                if (backupErr != null) {
                    onEvent(StreamEvent.Error(backupErr.message ?: "Her iki AI motoru da geçici olarak yanıt veremedi."))
                }
            } else {
                onEvent(StreamEvent.Error(primaryErr.message ?: "Bağlantı kesildi. Lütfen tekrar dene."))
            }
        }
    }

    private suspend fun executeSingleEngineWithRetry(
        baseUrl: String,
        idToken: String,
        prompt: String,
        trimmedHistory: List<ChatMessage>,
        engine: EngineType,
        speedMode: SpeedMode,
        claudeModel: ClaudeModelTier,
        allowServerFallback: Boolean,
        ghostMode: Boolean,
        imageJpegBytes: ByteArray?,
        onEvent: suspend (StreamEvent) -> Unit,
    ) {
        var lastError: Throwable? = null
        val maxAttempts = 3

        for (attempt in 0 until maxAttempts) {
            var emittedAnyToken = false
            try {
                executeSseRequest(
                    baseUrl = baseUrl,
                    idToken = idToken,
                    prompt = prompt,
                    trimmedHistory = trimmedHistory,
                    engine = engine,
                    speedMode = speedMode,
                    claudeModel = claudeModel,
                    allowServerFallback = allowServerFallback,
                    ghostMode = ghostMode,
                    imageJpegBytes = imageJpegBytes,
                    onEvent = { evt ->
                        if (evt is StreamEvent.Delta) emittedAnyToken = true
                        onEvent(evt)
                    },
                )
                return
            } catch (ce: CancellationException) {
                throw ce
            } catch (t: Throwable) {
                lastError = t
                val isAuthErr = t is NonRetryableHttpException
                if (emittedAnyToken || isAuthErr || attempt == maxAttempts - 1) {
                    throw t
                }
                val backoffMs = min(3000.0, 350.0 * 2.0.pow(attempt.toDouble())).toLong()
                delay(backoffMs)
            }
        }
        throw lastError ?: IOException("Bilinmeyen ağ hatası")
    }

    private suspend fun executeSseRequest(
        baseUrl: String,
        idToken: String,
        prompt: String,
        trimmedHistory: List<ChatMessage>,
        engine: EngineType,
        speedMode: SpeedMode,
        claudeModel: ClaudeModelTier,
        allowServerFallback: Boolean,
        ghostMode: Boolean,
        imageJpegBytes: ByteArray?,
        onEvent: suspend (StreamEvent) -> Unit,
    ) {
        val historyJson = JSONArray().apply {
            trimmedHistory.forEach { msg ->
                put(
                    JSONObject().apply {
                        put("role", if (msg.role == MessageRole.ASSISTANT) "assistant" else "user")
                        put("content", msg.content)
                    }
                )
            }
        }

        val attachmentsJson = JSONArray().apply {
            if (imageJpegBytes != null && imageJpegBytes.isNotEmpty()) {
                put(
                    JSONObject().apply {
                        put("name", "kamera_goruntu.jpg")
                        put("mimeType", "image/jpeg")
                        put("size", imageJpegBytes.size)
                        put("kind", "image")
                        put("base64", Base64.encodeToString(imageJpegBytes, Base64.NO_WRAP))
                    }
                )
            }
        }

        val payload = JSONObject().apply {
            put("prompt", prompt)
            put("preferredEngine", engine.id)
            put("claudeModel", claudeModel.apiId)
            put("speedMode", speedMode.apiValue)
            put("allowFallback", allowServerFallback)
            put("ghostMode", ghostMode)
            put("history", historyJson)
            put("attachments", attachmentsJson)
        }

        var activeToken = idToken
        var retriedGuest401 = false
        while (true) {
            val request = Request.Builder()
                .url("$baseUrl/api/chat/stream")
                .header("Authorization", "Bearer $activeToken")
                .header("Accept", "text/event-stream")
                .header("Connection", "keep-alive")
                .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()

            var shouldRetryAfterGuestRefresh = false
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    if (response.code == 401 && !retriedGuest401 && secureStorage.getIdToken().isNullOrBlank()) {
                        val refreshed = runCatching { fetchAndSaveGuestToken(baseUrl) }.getOrNull()
                        if (!refreshed.isNullOrBlank()) {
                            activeToken = refreshed
                            retriedGuest401 = true
                            shouldRetryAfterGuestRefresh = true
                            return@use
                        }
                    }
                    val errBody = response.body?.string().orEmpty()
                    val msg = runCatching { JSONObject(errBody).optString("error") }.getOrNull()
                        ?.takeIf { it.isNotBlank() }
                        ?: "Sunucu hatası (${response.code})"
                    if (response.code in listOf(400, 401, 403, 429)) {
                        throw NonRetryableHttpException(msg)
                    }
                    throw IOException(msg)
                }

                val source = response.body?.source() ?: throw IOException("Boş akış yanıtı")
                var currentEvent = "message"
                val dataBuffer = StringBuilder()

                while (!source.exhausted()) {
                    val line = source.readUtf8Line() ?: break
                    if (line.isBlank()) {
                        if (dataBuffer.isNotEmpty()) {
                            dispatchSseFrame(currentEvent, dataBuffer.toString(), engine, onEvent)
                            dataBuffer.setLength(0)
                        }
                        currentEvent = "message"
                    } else if (line.startsWith("event:")) {
                        currentEvent = line.removePrefix("event:").trim()
                    } else if (line.startsWith("data:")) {
                        if (dataBuffer.isNotEmpty()) dataBuffer.append('\n')
                        dataBuffer.append(line.removePrefix("data:").trim())
                    }
                }

                if (dataBuffer.isNotEmpty()) {
                    dispatchSseFrame(currentEvent, dataBuffer.toString(), engine, onEvent)
                }
                return
            }

            if (!shouldRetryAfterGuestRefresh) break
        }
    }

    private fun fetchAndSaveGuestToken(baseUrl: String): String {
        val req = Request.Builder()
            .url("$baseUrl/api/auth/guest")
            .post("{}".toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()
        client.newCall(req).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IOException("Misafir oturumu açılamadı (${resp.code})")
            }
            val token = JSONObject(raw).optString("token")
            if (token.isBlank()) {
                throw IOException("Geçersiz misafir oturum yanıtı")
            }
            secureStorage.saveGuestToken(token)
            return token
        }
    }

    private suspend fun dispatchSseFrame(
        eventName: String,
        rawData: String,
        requestedEngine: EngineType,
        onEvent: suspend (StreamEvent) -> Unit,
    ) {
        val json = runCatching { JSONObject(rawData) }.getOrNull() ?: return
        when (eventName) {
            "meta" -> {
                val engine = EngineType.fromId(json.optString("engine", requestedEngine.id))
                val model = json.optString("modelLabel")
                    .takeIf { it.isNotBlank() && it != "null" }
                    ?: json.optString("model", engine.fastModelLabel)
                val reason = json.optString("reason", "")
                val fallbackFrom = json.optString("fallbackFrom").takeIf { it.isNotBlank() && it != "null" }
                onEvent(StreamEvent.Meta(engine, model, reason, fallbackFrom))
            }
            "thought" -> {
                val txt = json.optString("text")
                if (txt.isNotEmpty()) onEvent(StreamEvent.Thought(txt))
            }
            "delta" -> {
                val txt = json.optString("text")
                if (txt.isNotEmpty()) onEvent(StreamEvent.Delta(txt))
            }
            "error" -> {
                val msg = json.optString("message", "Yanıt üretilirken bir hata oluştu.")
                throw IOException(msg)
            }
            "done" -> onEvent(StreamEvent.Done)
        }
    }

    private class NonRetryableHttpException(message: String) : IOException(message)
}
