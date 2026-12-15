package com.ghostai.assistant.assist

import android.os.Build
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import androidx.annotation.RequiresApi

/**
 * Ghost AI'ı Android'in Ayarlar > Varsayılan uygulamalar > Dijital asistan uygulaması
 * listesine kaydeden ve sistem asistanı tetiklemelerini yöneten VoiceInteractionService.
 */
class GhostVoiceInteractionService : VoiceInteractionService() {

    private var isServiceReady = false

    override fun onReady() {
        super.onReady()
        isServiceReady = true
    }

    override fun onLaunchVoiceAssistFromKeyguard() {
        if (!isServiceReady) return
        val args = Bundle().apply {
            putBoolean(KEY_LAUNCHED_FROM_KEYGUARD, true)
        }
        showSession(args, VoiceInteractionSession.SHOW_WITH_ASSIST)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    override fun onGetSupportedVoiceActions(voiceActions: Set<String>): Set<String> {
        return voiceActions
    }

    override fun onShutdown() {
        isServiceReady = false
        super.onShutdown()
    }

    companion object {
        const val KEY_LAUNCHED_FROM_KEYGUARD = "ghost_launched_from_keyguard"
    }
}
