package com.ghostai.assistant

import com.ghostai.assistant.data.local.ContextHistoryTrimmer
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.voice.SentenceChunker
import com.ghostai.assistant.voice.VoiceActivityDetector
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GhostAssistantUnitTest {

    @Test
    fun sentenceChunkerExtractsFirstSentenceImmediatelyWithoutWaitingForEnd() {
        val chunker = SentenceChunker()
        val first = chunker.appendAndExtractSentences("Merhaba, nasılsın? Bugün ")
        assertEquals(listOf("Merhaba, nasılsın?"), first)

        val second = chunker.appendAndExtractSentences("hava harika.")
        assertEquals(listOf("Bugün hava harika."), second)
    }

    @Test
    fun vadDetectsBargeInAndSilenceHangover() {
        val vad = VoiceActivityDetector(speechRmsThreshold = 3.0f, bargeInRmsThreshold = 5.0f, silenceHangoverMs = 1000L)
        assertFalse(vad.shouldTriggerBargeIn(6.0f))
        assertTrue(vad.shouldTriggerBargeIn(6.0f))

        vad.reset()
        assertFalse(vad.onListeningRms(4.5f, nowMs = 1000L))
        assertFalse(vad.onListeningRms(0.5f, nowMs = 1500L))
        assertTrue(vad.onListeningRms(0.5f, nowMs = 2100L))
    }

    @Test
    fun contextHistoryTrimmerCapsTokensAndRemovesLeadingAssistantTurn() {
        val msgs = listOf(
            ChatMessage(role = MessageRole.ASSISTANT, content = "Eski giriş"),
            ChatMessage(role = MessageRole.USER, content = "A".repeat(4000)),
            ChatMessage(role = MessageRole.ASSISTANT, content = "Son yanıt"),
            ChatMessage(role = MessageRole.USER, content = "Yeni soru"),
        )
        val trimmed = ContextHistoryTrimmer.trim(msgs, maxTurns = 3, maxTotalChars = 3000)
        assertEquals(MessageRole.USER, trimmed.first().role)
        assertTrue(trimmed.sumOf { it.content.length } <= 3000)
    }
}
