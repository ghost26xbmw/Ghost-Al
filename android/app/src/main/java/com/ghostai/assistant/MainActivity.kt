package com.ghostai.assistant

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.ghostai.assistant.assist.AssistOverlayActivity
import com.ghostai.assistant.assist.AssistantRoleHelper
import com.ghostai.assistant.permissions.PermissionManager
import com.ghostai.assistant.ui.MainViewModel
import com.ghostai.assistant.ui.screens.LiveVoiceScreen
import com.ghostai.assistant.ui.screens.MainChatScreen
import com.ghostai.assistant.ui.screens.PermissionsScreen
import com.ghostai.assistant.ui.screens.PrivacyPolicyScreen
import com.ghostai.assistant.ui.screens.SettingsScreen
import com.ghostai.assistant.ui.screens.WebAppScreen
import com.ghostai.assistant.ui.theme.GhostAITheme
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary
import com.ghostai.assistant.voice.GhostLiveVoiceService
import com.ghostai.assistant.voice.LiveVoiceStateHolder

class MainActivity : ComponentActivity() {

    private val viewModel: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        if (intent?.action == Intent.ACTION_ASSIST || intent?.action == Intent.ACTION_VOICE_COMMAND) {
            startActivity(Intent(this, AssistOverlayActivity::class.java))
        }

        val startInLiveVoice = intent?.getBooleanExtra(EXTRA_OPEN_LIVE_VOICE, false) == true

        setContent {
            GhostAITheme {
                GhostRootNav(
                    viewModel = viewModel,
                    activity = this,
                    startInLiveVoice = startInLiveVoice,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == Intent.ACTION_ASSIST || intent.action == Intent.ACTION_VOICE_COMMAND) {
            startActivity(Intent(this, AssistOverlayActivity::class.java))
        }
    }

    companion object {
        const val EXTRA_OPEN_LIVE_VOICE = "extra_open_live_voice"
    }
}

@Composable
private fun GhostRootNav(
    viewModel: MainViewModel,
    activity: ComponentActivity,
    startInLiveVoice: Boolean,
) {
    val navController = rememberNavController()
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    var permissionsState by remember { mutableStateOf(PermissionManager.evaluateAll(context, activity)) }
    var isDefaultAssistant by remember { mutableStateOf(AssistantRoleHelper.isDefaultAssistant(context)) }
    var pendingRationale by remember { mutableStateOf<RationaleRequest?>(null) }
    var deniedFeedback by remember { mutableStateOf<String?>(null) }

    val refreshDeviceState = {
        permissionsState = PermissionManager.evaluateAll(context, activity)
        isDefaultAssistant = AssistantRoleHelper.isDefaultAssistant(context)
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refreshDeviceState()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val roleLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        refreshDeviceState()
    }

    val overlayLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        refreshDeviceState()
    }

    val cameraCaptureLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.TakePicturePreview()
    ) { bitmap ->
        viewModel.attachCapturedBitmap(bitmap)
    }

    var onGrantedAction by remember { mutableStateOf<(() -> Unit)?>(null) }

    val singlePermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        refreshDeviceState()
        if (granted) {
            onGrantedAction?.invoke()
            onGrantedAction = null
        } else {
            onGrantedAction = null
            deniedFeedback = "İzin verilmedi. Bu özelliği kullanmak için uygulama ayarlarından izin verebilirsin."
        }
    }

    val liveVoicePermsLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        refreshDeviceState()
        val micGranted = results[Manifest.permission.RECORD_AUDIO] == true ||
            PermissionManager.hasMicrophonePermission(context)
        if (micGranted) {
            GhostLiveVoiceService.start(context)
            navController.navigate("live_voice")
        } else {
            deniedFeedback = "Canlı Konuşma için mikrofon izni gerekli. Ayarlardan Mikrofon iznini açabilirsin."
        }
    }

    val startLiveVoiceWithPermissionCheck = {
        val needed = buildList {
            if (!PermissionManager.hasMicrophonePermission(context)) add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !PermissionManager.hasNotificationPermission(context)
            ) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        }
        if (needed.isEmpty() || PermissionManager.hasMicrophonePermission(context)) {
            if (needed.isNotEmpty()) {
                needed.forEach { PermissionManager.markPermissionRequested(context, it) }
                liveVoicePermsLauncher.launch(needed.toTypedArray())
            } else {
                GhostLiveVoiceService.start(context)
                navController.navigate("live_voice")
            }
        } else {
            pendingRationale = RationaleRequest(
                title = "Canlı Konuşma İzinleri",
                message = "Eller serbest sesli sohbet ve kilit ekranında görünür bildirim için Mikrofon ve Bildirim izinleri istenir. Mikrofon yalnızca sen başlattığında açılır.",
                onConfirm = {
                    needed.forEach { PermissionManager.markPermissionRequested(context, it) }
                    liveVoicePermsLauncher.launch(needed.toTypedArray())
                },
            )
        }
    }

    val triggerCameraWithPermissionCheck = {
        if (PermissionManager.hasCameraPermission(context)) {
            LiveVoiceStateHolder.setCameraActive(true)
            cameraCaptureLauncher.launch(null)
        } else {
            pendingRationale = RationaleRequest(
                title = "Kamera İzni",
                message = "Kamera yalnızca sen fotoğraf çekmeye bastığında açılır ve Ghost AI'a görsel göndermek için kullanılır.",
                onConfirm = {
                    PermissionManager.markPermissionRequested(context, Manifest.permission.CAMERA)
                    onGrantedAction = {
                        LiveVoiceStateHolder.setCameraActive(true)
                        cameraCaptureLauncher.launch(null)
                    }
                    singlePermLauncher.launch(Manifest.permission.CAMERA)
                },
            )
        }
    }

    LaunchedEffect(startInLiveVoice) {
        if (startInLiveVoice) {
            navController.navigate("live_voice")
        }
    }

    NavHost(navController = navController, startDestination = "web_app") {
        composable("web_app") {
            WebAppScreen(
                viewModel = viewModel,
                onOpenNativeAssistant = {
                    navController.navigate("chat") {
                        launchSingleTop = true
                    }
                },
                onOpenSettings = {
                    navController.navigate("settings") {
                        launchSingleTop = true
                    }
                },
            )
        }

        composable("chat") {
            MainChatScreen(
                viewModel = viewModel,
                isDefaultAssistant = isDefaultAssistant,
                onRequestDefaultAssistant = {
                    roleLauncher.launch(AssistantRoleHelper.createSetDefaultAssistantIntent(context))
                },
                onOpenLiveVoice = startLiveVoiceWithPermissionCheck,
                onTriggerCamera = triggerCameraWithPermissionCheck,
                onOpenPermissions = { navController.navigate("permissions") },
                onOpenSettings = { navController.navigate("settings") },
                onOpenWebApp = {
                    navController.navigate("web_app") {
                        launchSingleTop = true
                    }
                },
                onSignInClick = { viewModel.signInWithGoogle(activity) },
            )
        }

        composable("live_voice") {
            LiveVoiceScreen(
                onBack = { navController.popBackStack() },
                onStartOrRestart = startLiveVoiceWithPermissionCheck,
                onStop = { GhostLiveVoiceService.stop(context) },
                onToggleAudioRoute = { GhostLiveVoiceService.toggleRoute(context) },
            )
        }

        composable("permissions") {
            PermissionsScreen(
                permissions = permissionsState,
                onBack = { navController.popBackStack() },
                onRequestPermission = { item ->
                    if (item.isSpecialOverlay) {
                        pendingRationale = RationaleRequest(
                            title = item.title,
                            message = item.explanation,
                            onConfirm = {
                                overlayLauncher.launch(PermissionManager.createOverlaySettingsIntent(context))
                            },
                        )
                    } else if (item.manifestPermission != null) {
                        pendingRationale = RationaleRequest(
                            title = item.title,
                            message = item.explanation,
                            onConfirm = {
                                PermissionManager.markPermissionRequested(context, item.manifestPermission)
                                singlePermLauncher.launch(item.manifestPermission)
                            },
                        )
                    }
                },
                onOpenAppSettings = { PermissionManager.openAppSettings(context) },
            )
        }

        composable("settings") {
            SettingsScreen(
                viewModel = viewModel,
                isDefaultAssistant = isDefaultAssistant,
                onBack = { navController.popBackStack() },
                onRequestDefaultAssistant = {
                    roleLauncher.launch(AssistantRoleHelper.createSetDefaultAssistantIntent(context))
                },
                onSignInGoogle = { viewModel.signInWithGoogle(activity) },
                onOpenPermissions = { navController.navigate("permissions") },
                onOpenPrivacyPolicy = { navController.navigate("privacy") },
            )
        }

        composable("privacy") {
            PrivacyPolicyScreen(onBack = { navController.popBackStack() })
        }
    }

    pendingRationale?.let { req ->
        AlertDialog(
            onDismissRequest = { pendingRationale = null },
            containerColor = GhostSurface,
            title = { Text(req.title, color = GhostTextPrimary) },
            text = { Text(req.message, color = GhostTextSecondary) },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingRationale = null
                        req.onConfirm()
                    }
                ) {
                    Text("Devam Et", color = GhostCyan)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingRationale = null }) {
                    Text("İptal", color = GhostTextSecondary)
                }
            },
        )
    }

    deniedFeedback?.let { message ->
        AlertDialog(
            onDismissRequest = { deniedFeedback = null },
            containerColor = GhostSurface,
            title = { Text("İzin Gerekli", color = GhostTextPrimary) },
            text = { Text(message, color = GhostTextSecondary) },
            confirmButton = {
                TextButton(
                    onClick = {
                        deniedFeedback = null
                        PermissionManager.openAppSettings(context)
                    }
                ) {
                    Text("Ayarlara Git", color = GhostCyan)
                }
            },
            dismissButton = {
                TextButton(onClick = { deniedFeedback = null }) {
                    Text("Kapat", color = GhostTextSecondary)
                }
            },
        )
    }
}

private data class RationaleRequest(
    val title: String,
    val message: String,
    val onConfirm: () -> Unit,
)
