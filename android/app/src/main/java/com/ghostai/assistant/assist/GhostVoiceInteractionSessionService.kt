package com.ghostai.assistant.assist

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.view.View
import androidx.annotation.RequiresApi
import androidx.compose.ui.platform.ComposeView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import com.ghostai.assistant.GhostApplication
import com.ghostai.assistant.MainActivity
import com.ghostai.assistant.ui.screens.AssistOverlaySheet
import com.ghostai.assistant.ui.theme.GhostAITheme
import com.ghostai.assistant.voice.GhostLiveVoiceService

/**
 * Sistem dijital asistanı çağrıldığında (güç tuşu uzun basma, köşeden kaydırma veya
 * VoiceInteractionService.showSession) yeni bir oturum üreten VoiceInteractionSessionService.
 */
class GhostVoiceInteractionSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession {
        return GhostVoiceInteractionSession(this)
    }
}

/**
 * Yarım ekrandan tam ekrana genişleyebilen yerel Ghost AI asistan oturumu.
 * ComposeView için izole LifecycleOwner / SavedStateRegistryOwner / ViewModelStoreOwner yönetir.
 */
class GhostVoiceInteractionSession(context: Context) : VoiceInteractionSession(context) {

    private var lifecycleOwner: SessionComposeLifecycleOwner? = null
    private var launchedFromKeyguard: Boolean = false
    private var lastAssistTitle: String? = null

    override fun onCreate() {
        super.onCreate()
        lifecycleOwner = SessionComposeLifecycleOwner().apply {
            performRestore(null)
            handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        }
    }

    override fun onCreateContentView(): View {
        val owner = lifecycleOwner ?: SessionComposeLifecycleOwner().also {
            it.performRestore(null)
            it.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
            lifecycleOwner = it
        }

        val app = context.applicationContext as GhostApplication
        return ComposeView(context).apply {
            setViewTreeLifecycleOwner(owner)
            setViewTreeViewModelStoreOwner(owner)
            setViewTreeSavedStateRegistryOwner(owner)
            setContent {
                GhostAITheme {
                    AssistOverlaySheet(
                        container = app.container,
                        onDismiss = { finish() },
                        onOpenFullApp = {
                            finish()
                            context.startActivity(
                                Intent(context, MainActivity::class.java).apply {
                                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                }
                            )
                        },
                        onStartLiveVoice = {
                            GhostLiveVoiceService.start(context)
                            finish()
                            context.startActivity(
                                Intent(context, MainActivity::class.java).apply {
                                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    putExtra(MainActivity.EXTRA_OPEN_LIVE_VOICE, true)
                                }
                            )
                        },
                    )
                }
            }
        }
    }

    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        launchedFromKeyguard = args?.getBoolean(
            GhostVoiceInteractionService.KEY_LAUNCHED_FROM_KEYGUARD,
            false,
        ) ?: false
        lifecycleOwner?.handleLifecycleEvent(Lifecycle.Event.ON_START)
        lifecycleOwner?.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    override fun onHandleAssist(state: AssistState) {
        super.onHandleAssist(state)
        lastAssistTitle = state.assistContent?.webUri?.toString()
    }

    override fun onHide() {
        lifecycleOwner?.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        lifecycleOwner?.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        super.onHide()
    }

    override fun onDestroy() {
        lifecycleOwner?.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        lifecycleOwner?.clear()
        lifecycleOwner = null
        lastAssistTitle = null
        super.onDestroy()
    }

    private class SessionComposeLifecycleOwner :
        LifecycleOwner,
        SavedStateRegistryOwner,
        ViewModelStoreOwner {
        private val lifecycleRegistry = LifecycleRegistry(this)
        private val savedStateController = SavedStateRegistryController.create(this)
        override val viewModelStore = ViewModelStore()

        override val lifecycle: Lifecycle
            get() = lifecycleRegistry

        override val savedStateRegistry: SavedStateRegistry
            get() = savedStateController.savedStateRegistry

        fun performRestore(savedState: Bundle?) {
            savedStateController.performRestore(savedState)
        }

        fun handleLifecycleEvent(event: Lifecycle.Event) {
            lifecycleRegistry.handleLifecycleEvent(event)
        }

        fun clear() {
            viewModelStore.clear()
        }
    }
}
