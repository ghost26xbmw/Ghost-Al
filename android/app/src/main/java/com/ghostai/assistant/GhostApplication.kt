package com.ghostai.assistant

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.ghostai.assistant.data.local.ChatHistoryRepository
import com.ghostai.assistant.data.network.AiStreamingClient
import com.ghostai.assistant.data.security.SecureStorage

class AppContainer(application: Application) {
    val secureStorage = SecureStorage(application)
    val chatHistoryRepository = ChatHistoryRepository(application)
    val aiStreamingClient = AiStreamingClient(secureStorage)
}

class GhostApplication : Application() {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        createNotificationChannels()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            val liveChannel = NotificationChannel(
                CHANNEL_LIVE_VOICE,
                getString(R.string.live_voice_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.live_voice_channel_desc)
            }
            manager.createNotificationChannel(liveChannel)
        }
    }

    companion object {
        const val CHANNEL_LIVE_VOICE = "live_voice_channel"
    }
}
