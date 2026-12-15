package com.ghostai.assistant.voice

import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.util.Log

/**
 * VoiceInteractionService meta verisinin geçerli bir Speech RecognitionService
 * çözümlemesi için AndroidManifest içinde kayıtlı yerel RecognitionService.
 */
class GhostRecognitionService : RecognitionService() {

    private var delegateRecognizer: SpeechRecognizer? = null

    override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) {
        if (listener == null) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            runCatching { listener.error(SpeechRecognizer.ERROR_CLIENT) }
            return
        }

        delegateRecognizer?.destroy()
        delegateRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    runCatching { listener.readyForSpeech(params) }
                }

                override fun onBeginningOfSpeech() {
                    runCatching { listener.beginningOfSpeech() }
                }

                override fun onRmsChanged(rmsdB: Float) {
                    runCatching { listener.rmsChanged(rmsdB) }
                }

                override fun onBufferReceived(buffer: ByteArray?) {
                    runCatching { listener.bufferReceived(buffer) }
                }

                override fun onEndOfSpeech() {
                    runCatching { listener.endOfSpeech() }
                }

                override fun onError(error: Int) {
                    runCatching { listener.error(error) }
                }

                override fun onResults(results: Bundle?) {
                    runCatching { listener.results(results) }
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    runCatching { listener.partialResults(partialResults) }
                }

                override fun onEvent(eventType: Int, params: Bundle?) {
                    Log.d("GhostRecognition", "Speech event: $eventType")
                }
            })
        }

        val forwardIntent = recognizerIntent ?: Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        delegateRecognizer?.startListening(forwardIntent)
    }

    override fun onCancel(listener: Callback?) {
        delegateRecognizer?.cancel()
    }

    override fun onStopListening(listener: Callback?) {
        delegateRecognizer?.stopListening()
    }

    override fun onDestroy() {
        delegateRecognizer?.destroy()
        delegateRecognizer = null
        super.onDestroy()
    }
}
