package com.ghostai.assistant.voice

/**
 * Basit ve düşük gecikmeli Ses Aktivitesi Algılama (VAD):
 * - Konuşma başlangıcını (barge-in) anlık tespit eder
 * - Sessizlik süresini (hangover) ölçerek konuşma bitişini otomatik algılar
 */
class VoiceActivityDetector(
    private val speechRmsThreshold: Float = 3.2f,
    private val bargeInRmsThreshold: Float = 5.4f,
    private val silenceHangoverMs: Long = 1150L,
) {
    private var hasDetectedSpeech = false
    private var lastSpeechTimestampMs = 0L
    private var consecutiveHighFrames = 0

    fun reset() {
        hasDetectedSpeech = false
        lastSpeechTimestampMs = 0L
        consecutiveHighFrames = 0
    }

    /**
     * AI konuşurken kullanıcı araya girdiğinde (barge-in) true döner.
     */
    fun shouldTriggerBargeIn(rmsDb: Float): Boolean {
        if (rmsDb >= bargeInRmsThreshold) {
            consecutiveHighFrames++
            if (consecutiveHighFrames >= 2) {
                consecutiveHighFrames = 0
                return true
            }
        } else {
            consecutiveHighFrames = 0
        }
        return false
    }

    /**
     * Kullanıcı dinlenirken her RMS karesinde sessizlik zaman aşımını kontrol eder.
     * Konuşma bittiğinde true döner.
     */
    fun onListeningRms(rmsDb: Float, nowMs: Long = System.currentTimeMillis()): Boolean {
        if (rmsDb >= speechRmsThreshold) {
            hasDetectedSpeech = true
            lastSpeechTimestampMs = nowMs
            return false
        }
        if (hasDetectedSpeech && lastSpeechTimestampMs > 0L) {
            return (nowMs - lastSpeechTimestampMs) >= silenceHangoverMs
        }
        return false
    }
}
