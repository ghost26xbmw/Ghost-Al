package com.ghostai.assistant.voice

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.app.NotificationCompat
import com.ghostai.assistant.GhostApplication
import com.ghostai.assistant.MainActivity
import com.ghostai.assistant.R
import com.ghostai.assistant.data.model.AudioOutputRoute
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.data.model.VoiceUiPhase
import com.ghostai.assistant.data.network.StreamEvent
import com.ghostai.assistant.permissions.PermissionManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/**
 * Kilit ekranında ve arka planda görünür bildirimle çalışan eller serbest Canlı Konuşma ön plan servisi:
 * Akışlı STT -> Akışlı SSE AI yanıtı -> Cümle cümle akışlı TTS + Anlık araya girme (barge-in) + VAD.
 */
class GhostLiveVoiceService : Service(), TextToSpeech.OnInitListener {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var audioRouteManager: AudioRouteManager
    private val vad = VoiceActivityDetector()
    private val sentenceChunker = SentenceChunker()

    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var activeAiJob: Job? = null
    private val pendingUtterances = AtomicInteger(0)
    private var isShuttingDown = false

    private val app: GhostApplication
        get() = application as GhostApplication

    override fun onCreate() {
        super.onCreate()
        audioRouteManager = AudioRouteManager(this)
        tts = TextToSpeech(this, this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopLiveSession()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_ROUTE -> {
                toggleAudioRoute()
                return START_STICKY
            }
            ACTION_BARGE_IN -> {
                triggerBargeIn()
                return START_STICKY
            }
            else -> startLiveSession()
        }
        return START_STICKY
    }

    private fun startLiveSession() {
        if (!PermissionManager.hasMicrophonePermission(this)) {
            LiveVoiceStateHolder.update {
                it.copy(
                    isActive = false,
                    phase = VoiceUiPhase.IDLE,
                    isMicHardwareActive = false,
                    errorMessage = "Canlı Konuşma için mikrofon izni gerekli.",
                )
            }
            stopSelf()
            return
        }

        isShuttingDown = false
        val btAvailable = audioRouteManager.isBluetoothHeadsetAvailable()
        val chosenRoute = audioRouteManager.applyRoute(
            if (btAvailable) AudioOutputRoute.BLUETOOTH else AudioOutputRoute.SPEAKER
        )

        val notification = buildNotification("Dinliyor...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        val currentSettings = app.container.secureStorage.settings.value
        LiveVoiceStateHolder.update {
            it.copy(
                isActive = true,
                phase = VoiceUiPhase.LISTENING,
                activeEngine = currentSettings.preferredEngine,
                audioRoute = chosenRoute,
                bluetoothAvailable = btAvailable,
                isMicHardwareActive = true,
                errorMessage = null,
            )
        }

        startListeningInternal()
    }

    private fun toggleAudioRoute() {
        val current = LiveVoiceStateHolder.state.value.audioRoute
        val nextDesired = if (current == AudioOutputRoute.BLUETOOTH) {
            AudioOutputRoute.SPEAKER
        } else {
            AudioOutputRoute.BLUETOOTH
        }
        val applied = audioRouteManager.applyRoute(nextDesired)
        LiveVoiceStateHolder.update {
            it.copy(
                audioRoute = applied,
                bluetoothAvailable = audioRouteManager.isBluetoothHeadsetAvailable(),
            )
        }
    }

    private fun startListeningInternal() {
        if (isShuttingDown) return
        vad.reset()
        speechRecognizer?.destroy()

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            LiveVoiceStateHolder.update {
                it.copy(errorMessage = "Cihazda konuşma tanıma servisi bulunamadı.")
            }
            return
        }

        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    updatePhase(VoiceUiPhase.LISTENING, "Dinliyor...")
                }

                override fun onBeginningOfSpeech() {
                    if (LiveVoiceStateHolder.state.value.phase == VoiceUiPhase.SPEAKING) {
                        triggerBargeIn()
                    }
                }

                override fun onRmsChanged(rmsdB: Float) {
                    val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                    val phase = LiveVoiceStateHolder.state.value.phase
                    LiveVoiceStateHolder.update { it.copy(micLevel = normalized) }

                    // Kullanıcı AI konuşurken sözünü keserse (barge-in)
                    if (phase == VoiceUiPhase.SPEAKING && vad.shouldTriggerBargeIn(rmsdB)) {
                        triggerBargeIn()
                        return
                    }

                    // Sessizlik algılama (VAD) ile konuşma bitişini otomatik sonlandır
                    if (phase == VoiceUiPhase.LISTENING && vad.onListeningRms(rmsdB)) {
                        speechRecognizer?.stopListening()
                    }
                }

                override fun onBufferReceived(buffer: ByteArray?) = Unit

                override fun onEndOfSpeech() {
                    LiveVoiceStateHolder.update { it.copy(micLevel = 0f) }
                }

                override fun onError(error: Int) {
                    if (isShuttingDown) return
                    val currentPhase = LiveVoiceStateHolder.state.value.phase
                    if (currentPhase == VoiceUiPhase.LISTENING) {
                        // Zaman aşımı veya eşleşme yoksa eller serbest dinlemeye devam et
                        serviceScope.launch { startListeningInternal() }
                    }
                }

                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val finalText = matches?.firstOrNull()?.trim().orEmpty()
                    if (finalText.isNotEmpty()) {
                        LiveVoiceStateHolder.update { it.copy(liveUserTranscript = finalText) }
                        handleUserUtterance(finalText)
                    } else if (!isShuttingDown) {
                        startListeningInternal()
                    }
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        .orEmpty()
                    if (partial.isNotEmpty()) {
                        if (LiveVoiceStateHolder.state.value.phase == VoiceUiPhase.SPEAKING) {
                            triggerBargeIn()
                        }
                        LiveVoiceStateHolder.update { it.copy(liveUserTranscript = partial) }
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
        }

        val recognizerIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1000L)
        }
        speechRecognizer?.startListening(recognizerIntent)
    }

    private fun handleUserUtterance(userText: String) {
        activeAiJob?.cancel()
        tts?.stop()
        pendingUtterances.set(0)
        sentenceChunker.reset()

        val settings = app.container.secureStorage.settings.value
        val ghostMode = settings.ghostMode
        val repo = app.container.chatHistoryRepository

        val userMsg = ChatMessage(role = MessageRole.USER, content = userText)
        repo.addOrUpdateMessage(userMsg, ghostMode)

        val assistantId = UUID.randomUUID().toString()
        repo.addOrUpdateMessage(
            ChatMessage(id = assistantId, role = MessageRole.ASSISTANT, content = ""),
            ghostMode,
        )

        updatePhase(VoiceUiPhase.THINKING, "Düşünüyor...")
        LiveVoiceStateHolder.update {
            it.copy(liveAssistantTranscript = "", fallbackNotice = null)
        }

        activeAiJob = serviceScope.launch {
            var streamCompleted = false
            val fullReply = StringBuilder()

            app.container.aiStreamingClient.streamChat(
                prompt = userText,
                history = repo.messages.value.dropLast(2),
                preferredEngine = settings.preferredEngine,
                speedMode = settings.speedMode,
                allowFallback = settings.autoFallbackEnabled,
                ghostMode = ghostMode,
                claudeModel = settings.claudeModel,
            ) { event ->
                when (event) {
                    is StreamEvent.Meta -> {
                        repo.updateMeta(
                            messageId = assistantId,
                            modelUsed = event.model,
                            engineUsed = event.engine,
                            fallbackFrom = event.fallbackFrom,
                            ghostMode = ghostMode,
                        )
                        LiveVoiceStateHolder.update {
                            it.copy(
                                activeEngine = event.engine,
                                activeModel = event.model,
                                fallbackNotice = event.fallbackFrom?.let { prev ->
                                    "Yedek motor devrede: ${event.engine.displayName} (önceki: $prev)"
                                },
                            )
                        }
                    }
                    is StreamEvent.Delta -> {
                        fullReply.append(event.text)
                        repo.appendDelta(assistantId, event.text, ghostMode)
                        LiveVoiceStateHolder.update {
                            it.copy(liveAssistantTranscript = fullReply.toString())
                        }
                        // İlk cümle hazır olur olmaz anında sesli okumaya başla!
                        val readySentences = sentenceChunker.appendAndExtractSentences(event.text)
                        readySentences.forEach { speakSentence(it) }
                    }
                    is StreamEvent.Error -> {
                        repo.addOrUpdateMessage(
                            ChatMessage(
                                id = assistantId,
                                role = MessageRole.ASSISTANT,
                                content = event.message,
                                isError = true,
                            ),
                            ghostMode,
                        )
                        LiveVoiceStateHolder.update { it.copy(errorMessage = event.message) }
                        if (!isShuttingDown) startListeningInternal()
                    }
                    StreamEvent.Done -> {
                        streamCompleted = true
                        sentenceChunker.flushRemaining()?.let { speakSentence(it) }
                        if (pendingUtterances.get() == 0 && !isShuttingDown) {
                            startListeningInternal()
                        }
                    }
                    is StreamEvent.Thought -> Unit
                }
            }

            if (streamCompleted && pendingUtterances.get() == 0 && !isShuttingDown) {
                startListeningInternal()
            }
        }
    }

    private fun speakSentence(sentence: String) {
        if (!ttsReady || sentence.isBlank() || isShuttingDown) return
        updatePhase(VoiceUiPhase.SPEAKING, "Konuşuyor...")

        // AI konuşurken kullanıcı araya girerse kesmek için dinlemeyi açık tut
        if (pendingUtterances.getAndIncrement() == 0) {
            serviceScope.launch { startListeningInternal() }
        }

        val utteranceId = UUID.randomUUID().toString()
        tts?.speak(sentence, TextToSpeech.QUEUE_ADD, null, utteranceId)
    }

    private fun triggerBargeIn() {
        activeAiJob?.cancel()
        activeAiJob = null
        tts?.stop()
        pendingUtterances.set(0)
        sentenceChunker.reset()
        updatePhase(VoiceUiPhase.LISTENING, "Dinliyor (sözünüz kesildi)...")
    }

    private fun stopLiveSession() {
        isShuttingDown = true
        activeAiJob?.cancel()
        speechRecognizer?.destroy()
        speechRecognizer = null
        tts?.stop()
        pendingUtterances.set(0)
        audioRouteManager.releaseAudioMode()
        LiveVoiceStateHolder.update {
            it.copy(
                isActive = false,
                phase = VoiceUiPhase.IDLE,
                isMicHardwareActive = false,
                micLevel = 0f,
            )
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun updatePhase(phase: VoiceUiPhase, statusText: String) {
        LiveVoiceStateHolder.update { it.copy(phase = phase) }
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager
        mgr.notify(NOTIFICATION_ID, buildNotification(statusText))
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            100,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stopIntent = PendingIntent.getService(
            this,
            101,
            Intent(this, GhostLiveVoiceService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, GhostApplication.CHANNEL_LIVE_VOICE)
            .setSmallIcon(R.drawable.ic_ghost_logo)
            .setContentTitle("Ghost AI · Canlı Konuşma")
            .setContentText(statusText)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(0, "Durdur", stopIntent)
            .build()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val result = tts?.setLanguage(Locale("tr", "TR"))
            ttsReady = result != TextToSpeech.LANG_MISSING_DATA &&
                result != TextToSpeech.LANG_NOT_SUPPORTED
            if (!ttsReady) {
                tts?.language = Locale.getDefault()
                ttsReady = true
            }
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) = Unit
                override fun onDone(utteranceId: String?) {
                    if (pendingUtterances.decrementAndGet() <= 0) {
                        pendingUtterances.set(0)
                        if (!isShuttingDown) {
                            serviceScope.launch {
                                updatePhase(VoiceUiPhase.LISTENING, "Dinliyor...")
                            }
                        }
                    }
                }

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    pendingUtterances.set(0)
                }
            })
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        isShuttingDown = true
        serviceScope.cancel()
        speechRecognizer?.destroy()
        tts?.shutdown()
        audioRouteManager.releaseAudioMode()
        super.onDestroy()
    }

    companion object {
        private const val NOTIFICATION_ID = 7001
        const val ACTION_START = "com.ghostai.assistant.voice.START"
        const val ACTION_STOP = "com.ghostai.assistant.voice.STOP"
        const val ACTION_TOGGLE_ROUTE = "com.ghostai.assistant.voice.TOGGLE_ROUTE"
        const val ACTION_BARGE_IN = "com.ghostai.assistant.voice.BARGE_IN"

        fun start(context: Context) {
            val intent = Intent(context, GhostLiveVoiceService::class.java).apply {
                action = ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.startService(
                Intent(context, GhostLiveVoiceService::class.java).apply { action = ACTION_STOP }
            )
        }

        fun toggleRoute(context: Context) {
            context.startService(
                Intent(context, GhostLiveVoiceService::class.java).apply { action = ACTION_TOGGLE_ROUTE }
            )
        }
    }
}
