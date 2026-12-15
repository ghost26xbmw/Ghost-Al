package com.ghostai.assistant.data.local

import android.content.Context
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.EngineType
import com.ghostai.assistant.data.model.MessageRole
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

object ContextHistoryTrimmer {
    /**
     * Gereksiz token gönderimini önlemek için sohbet geçmişini sondan başa
     * hem mesaj adedi hem toplam karakter bütçesi sınırında akıllıca kısaltır.
     */
    fun trim(
        messages: List<ChatMessage>,
        maxTurns: Int = 12,
        maxTotalChars: Int = 10_000,
        maxPerMessageChars: Int = 2_400,
    ): List<ChatMessage> {
        val valid = messages
            .filter { !it.isError && it.content.isNotBlank() }
            .takeLast(maxTurns)
            .map { msg ->
                val clean = msg.content.trim()
                val bounded = if (clean.length > maxPerMessageChars) {
                    clean.take(maxPerMessageChars - 3).trimEnd() + "..."
                } else {
                    clean
                }
                msg.copy(content = bounded)
            }

        val selectedReversed = mutableListOf<ChatMessage>()
        var usedChars = 0
        for (i in valid.indices.reversed()) {
            val candidate = valid[i]
            if (usedChars + candidate.content.length > maxTotalChars && selectedReversed.isNotEmpty()) {
                break
            }
            selectedReversed.add(candidate)
            usedChars += candidate.content.length
        }

        val ordered = selectedReversed.reversed().toMutableList()
        while (ordered.isNotEmpty() && ordered.first().role == MessageRole.ASSISTANT) {
            ordered.removeAt(0)
        }
        return ordered
    }
}

class ChatHistoryRepository(context: Context) {

    private val historyFile = File(context.filesDir, "ghost_chat_history.json")
    private val _messages = MutableStateFlow(loadFromDisk())
    val messages: StateFlow<List<ChatMessage>> = _messages.asStateFlow()

    fun addOrUpdateMessage(message: ChatMessage, ghostMode: Boolean) {
        val current = _messages.value.toMutableList()
        val existingIdx = current.indexOfFirst { it.id == message.id }
        if (existingIdx >= 0) {
            current[existingIdx] = message
        } else {
            current.add(message)
        }
        _messages.value = current
        if (!ghostMode) {
            saveToDisk(current)
        }
    }

    fun appendDelta(messageId: String, delta: String, ghostMode: Boolean) {
        val current = _messages.value.toMutableList()
        val idx = current.indexOfFirst { it.id == messageId }
        if (idx >= 0) {
            val prev = current[idx]
            current[idx] = prev.copy(content = prev.content + delta)
            _messages.value = current
            if (!ghostMode) {
                saveToDisk(current)
            }
        }
    }

    fun updateMeta(
        messageId: String,
        modelUsed: String?,
        engineUsed: EngineType?,
        fallbackFrom: String?,
        ghostMode: Boolean,
    ) {
        val current = _messages.value.toMutableList()
        val idx = current.indexOfFirst { it.id == messageId }
        if (idx >= 0) {
            current[idx] = current[idx].copy(
                modelUsed = modelUsed,
                engineUsed = engineUsed,
                fallbackFrom = fallbackFrom,
            )
            _messages.value = current
            if (!ghostMode) {
                saveToDisk(current)
            }
        }
    }

    fun clearHistory() {
        _messages.value = emptyList()
        if (historyFile.exists()) {
            historyFile.delete()
        }
    }

    private fun saveToDisk(items: List<ChatMessage>) {
        try {
            val arr = JSONArray()
            items.takeLast(80).forEach { msg ->
                arr.put(
                    JSONObject().apply {
                        put("id", msg.id)
                        put("role", msg.role.name)
                        put("content", msg.content)
                        put("createdAtMs", msg.createdAtMs)
                        put("modelUsed", msg.modelUsed ?: JSONObject.NULL)
                        put("engineUsed", msg.engineUsed?.id ?: JSONObject.NULL)
                        put("fallbackFrom", msg.fallbackFrom ?: JSONObject.NULL)
                        put("isError", msg.isError)
                    }
                )
            }
            historyFile.writeText(arr.toString())
        } catch (_: Exception) {
            // Disk yazma hatasında bellekte kalmaya devam et
        }
    }

    private fun loadFromDisk(): List<ChatMessage> {
        if (!historyFile.exists()) return emptyList()
        return try {
            val arr = JSONArray(historyFile.readText())
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val roleStr = obj.optString("role", MessageRole.USER.name)
                    add(
                        ChatMessage(
                            id = obj.optString("id"),
                            role = if (roleStr == MessageRole.ASSISTANT.name) MessageRole.ASSISTANT else MessageRole.USER,
                            content = obj.optString("content"),
                            createdAtMs = obj.optLong("createdAtMs", System.currentTimeMillis()),
                            modelUsed = obj.optString("modelUsed").takeIf { it.isNotBlank() && it != "null" },
                            engineUsed = obj.optString("engineUsed")
                                .takeIf { it.isNotBlank() && it != "null" }
                                ?.let { EngineType.fromId(it) },
                            fallbackFrom = obj.optString("fallbackFrom").takeIf { it.isNotBlank() && it != "null" },
                            isError = obj.optBoolean("isError", false),
                        )
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }
}
