package com.ghostai.assistant.assist

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.ghostai.assistant.GhostApplication
import com.ghostai.assistant.MainActivity
import com.ghostai.assistant.ui.screens.AssistOverlaySheet
import com.ghostai.assistant.ui.theme.GhostAITheme
import com.ghostai.assistant.voice.GhostLiveVoiceService

/**
 * ACTION_ASSIST veya SEARCH_LONG_PRESS ile açılan, yarım ekrandan tam ekrana genişleyebilen
 * yerel Ghost AI asistan paneli aktivitesi.
 */
class AssistOverlayActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as GhostApplication

        setContent {
            GhostAITheme {
                AssistOverlaySheet(
                    container = app.container,
                    onDismiss = { finish() },
                    onOpenFullApp = {
                        startActivity(
                            Intent(this, MainActivity::class.java).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                        )
                        finish()
                    },
                    onStartLiveVoice = {
                        GhostLiveVoiceService.start(this)
                        startActivity(
                            Intent(this, MainActivity::class.java).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                putExtra(MainActivity.EXTRA_OPEN_LIVE_VOICE, true)
                            }
                        )
                        finish()
                    },
                )
            }
        }
    }
}
