package com.ghostai.assistant.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Assistant
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.ghostai.assistant.permissions.PermissionManager
import com.ghostai.assistant.ui.MainViewModel
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostRose
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebAppScreen(
    viewModel: MainViewModel,
    onOpenNativeAssistant: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val context = LocalContext.current
    val settings by viewModel.settings.collectAsState()

    val baseUrl = remember(settings.backendBaseUrl) {
        sanitizeAppUrl(settings.backendBaseUrl)
    }
    val targetUrl = remember(baseUrl) {
        if (baseUrl.isNotBlank()) "$baseUrl/?autostart=1" else ""
    }
    val appHost = remember(baseUrl) {
        runCatching { Uri.parse(baseUrl).host?.lowercase() }.getOrNull()
    }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var loadProgress by remember { mutableIntStateOf(0) }
    var isLoading by remember { mutableStateOf(true) }
    var mainFrameError by remember { mutableStateOf<String?>(null) }

    var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var pendingWebPermission by remember { mutableStateOf<PermissionRequest?>(null) }
    var pendingGeoOrigin by remember { mutableStateOf<String?>(null) }
    var pendingGeoCallback by remember { mutableStateOf<GeolocationPermissions.Callback?>(null) }

    val fileChooserLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        pendingFileCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
        pendingFileCallback = null
    }

    val mediaPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val req = pendingWebPermission
        pendingWebPermission = null
        if (req != null) {
            val allowedResources = req.resources.filter { res ->
                when (res) {
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE ->
                        PermissionManager.hasMicrophonePermission(context)
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE ->
                        PermissionManager.hasCameraPermission(context)
                    else -> false
                }
            }.toTypedArray()
            if (allowedResources.isNotEmpty()) {
                req.grant(allowedResources)
            } else {
                req.deny()
            }
        }
    }

    val geoPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val origin = pendingGeoOrigin
        val callback = pendingGeoCallback
        pendingGeoOrigin = null
        pendingGeoCallback = null
        if (origin != null && callback != null) {
            callback.invoke(origin, PermissionManager.hasLocationPermission(context), false)
        }
    }

    BackHandler(enabled = canGoBack) {
        webViewRef?.goBack()
    }

    LaunchedEffect(targetUrl) {
        val wv = webViewRef ?: return@LaunchedEffect
        if (targetUrl.isNotBlank() && wv.url != targetUrl) {
            mainFrameError = null
            wv.loadUrl(targetUrl)
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = null
            pendingWebPermission?.deny()
            pendingWebPermission = null
            webViewRef?.stopLoading()
            webViewRef?.destroy()
            webViewRef = null
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(GhostBg)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        // Compact native shell header for switching between Full Web App and Native Assistant/Settings
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(GhostBg)
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (canGoBack) {
                    IconButton(
                        onClick = { webViewRef?.goBack() },
                        modifier = Modifier.size(34.dp),
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Geri",
                            tint = GhostTextPrimary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                Text(
                    text = "@GHOST AI",
                    color = GhostTextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    modifier = Modifier.padding(start = if (canGoBack) 2.dp else 6.dp),
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                OutlinedButton(
                    onClick = onOpenNativeAssistant,
                    shape = RoundedCornerShape(10.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    modifier = Modifier.height(32.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.Assistant,
                        contentDescription = null,
                        tint = GhostCyan,
                        modifier = Modifier.size(14.dp),
                    )
                    Spacer(modifier = Modifier.width(5.dp))
                    Text("Asistan", color = GhostTextPrimary, fontSize = 12.sp)
                }

                IconButton(
                    onClick = {
                        mainFrameError = null
                        val wv = webViewRef
                        if (wv != null) {
                            if (wv.url.isNullOrBlank() && targetUrl.isNotBlank()) {
                                wv.loadUrl(targetUrl)
                            } else {
                                wv.reload()
                            }
                        }
                    },
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Yenile",
                        tint = GhostTextSecondary,
                        modifier = Modifier.size(18.dp),
                    )
                }

                IconButton(
                    onClick = onOpenSettings,
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.Settings,
                        contentDescription = "Ayarlar",
                        tint = GhostTextSecondary,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        if (isLoading && loadProgress in 1..99) {
            LinearProgressIndicator(
                progress = { loadProgress / 100f },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.dp),
                color = GhostRose,
                trackColor = GhostSurface,
            )
        } else {
            HorizontalDivider(color = GhostBorder, thickness = 0.5.dp)
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (targetUrl.isBlank()) {
                OfflineOrUrlErrorCard(
                    title = "Geçersiz Sunucu Adresi",
                    message = "Ayarlar ekranından geçerli bir HTTPS sunucu adresi girin.",
                    onRetry = onOpenSettings,
                    retryLabel = "Ayarları Aç",
                    onOpenNative = onOpenNativeAssistant,
                )
            } else {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        WebView(ctx).apply {
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT,
                            )
                            setBackgroundColor(AndroidColor.parseColor("#0A0A0F"))
                            setLayerType(View.LAYER_TYPE_HARDWARE, null)

                            with(this.settings) {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                databaseEnabled = true
                                mediaPlaybackRequiresUserGesture = false
                                useWideViewPort = true
                                loadWithOverviewMode = true
                                setSupportZoom(false)
                                builtInZoomControls = false
                                displayZoomControls = false
                                allowFileAccess = false
                                allowContentAccess = false
                                @Suppress("DEPRECATION")
                                allowFileAccessFromFileURLs = false
                                @Suppress("DEPRECATION")
                                allowUniversalAccessFromFileURLs = false
                                mixedContentMode = if (isLocalDevUrl(targetUrl)) {
                                    WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                                } else {
                                    WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                }
                            }

                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                ): Boolean {
                                    val uri = request?.url ?: return true
                                    val scheme = uri.scheme?.lowercase() ?: return true
                                    if (scheme != "https" && !(scheme == "http" && isLocalDevHost(uri.host))) {
                                        return true
                                    }
                                    if (isAllowedInAppHost(uri, appHost)) {
                                        return false
                                    }
                                    runCatching {
                                        ctx.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                    }
                                    return true
                                }

                                override fun onPageStarted(
                                    view: WebView?,
                                    url: String?,
                                    favicon: Bitmap?,
                                ) {
                                    isLoading = true
                                    mainFrameError = null
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    isLoading = false
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onReceivedError(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                    error: WebResourceError?,
                                ) {
                                    if (request?.isForMainFrame == true) {
                                        isLoading = false
                                        mainFrameError = error?.description?.toString()
                                            ?: "Web uygulamasına şu anda ulaşılamıyor."
                                    }
                                }
                            }

                            webChromeClient = object : WebChromeClient() {
                                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                    loadProgress = newProgress
                                    isLoading = newProgress < 100
                                }

                                override fun onShowFileChooser(
                                    webView: WebView?,
                                    filePathCallback: ValueCallback<Array<Uri>>?,
                                    fileChooserParams: FileChooserParams?,
                                ): Boolean {
                                    pendingFileCallback?.onReceiveValue(null)
                                    pendingFileCallback = filePathCallback
                                    val accept = fileChooserParams?.acceptTypes
                                        ?.filter { it.isNotBlank() }
                                        ?.takeIf { it.isNotEmpty() }
                                        ?.toTypedArray()
                                        ?: arrayOf("*/*")
                                    fileChooserLauncher.launch(accept)
                                    return true
                                }

                                override fun onPermissionRequest(request: PermissionRequest?) {
                                    if (request == null) return
                                    val neededPermissions = buildList {
                                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources &&
                                            !PermissionManager.hasMicrophonePermission(ctx)
                                        ) {
                                            add(Manifest.permission.RECORD_AUDIO)
                                        }
                                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE in request.resources &&
                                            !PermissionManager.hasCameraPermission(ctx)
                                        ) {
                                            add(Manifest.permission.CAMERA)
                                        }
                                    }
                                    if (neededPermissions.isEmpty()) {
                                        val grantable = request.resources.filter { res ->
                                            res == PermissionRequest.RESOURCE_AUDIO_CAPTURE ||
                                                res == PermissionRequest.RESOURCE_VIDEO_CAPTURE
                                        }.toTypedArray()
                                        if (grantable.isNotEmpty()) request.grant(grantable) else request.deny()
                                    } else {
                                        pendingWebPermission?.deny()
                                        pendingWebPermission = request
                                        neededPermissions.forEach { PermissionManager.markPermissionRequested(ctx, it) }
                                        mediaPermissionLauncher.launch(neededPermissions.toTypedArray())
                                    }
                                }

                                override fun onGeolocationPermissionsShowPrompt(
                                    origin: String?,
                                    callback: GeolocationPermissions.Callback?,
                                ) {
                                    if (origin == null || callback == null) return
                                    if (PermissionManager.hasLocationPermission(ctx)) {
                                        callback.invoke(origin, true, false)
                                    } else {
                                        pendingGeoOrigin = origin
                                        pendingGeoCallback = callback
                                        PermissionManager.markPermissionRequested(
                                            ctx,
                                            Manifest.permission.ACCESS_FINE_LOCATION,
                                        )
                                        geoPermissionLauncher.launch(
                                            arrayOf(
                                                Manifest.permission.ACCESS_FINE_LOCATION,
                                                Manifest.permission.ACCESS_COARSE_LOCATION,
                                            )
                                        )
                                    }
                                }
                            }

                            webViewRef = this
                            loadUrl(targetUrl)
                        }
                    },
                    update = { view ->
                        webViewRef = view
                        canGoBack = view.canGoBack()
                    },
                )

                mainFrameError?.let { errorMsg ->
                    OfflineOrUrlErrorCard(
                        title = "@GHOST AI Çevrimdışı",
                        message = errorMsg,
                        onRetry = {
                            mainFrameError = null
                            webViewRef?.loadUrl(targetUrl)
                        },
                        retryLabel = "Tekrar Dene",
                        onOpenNative = onOpenNativeAssistant,
                    )
                }
            }
        }
    }
}

@Composable
private fun OfflineOrUrlErrorCard(
    title: String,
    message: String,
    onRetry: () -> Unit,
    retryLabel: String,
    onOpenNative: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(GhostBg)
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(GhostSurface)
                .border(1.dp, GhostBorder, RoundedCornerShape(20.dp))
                .padding(22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                imageVector = Icons.Default.WifiOff,
                contentDescription = null,
                tint = GhostRose,
                modifier = Modifier.size(36.dp),
            )
            Text(
                text = title,
                color = GhostTextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 18.sp,
            )
            Text(
                text = message,
                color = GhostTextSecondary,
                fontSize = 13.sp,
                lineHeight = 19.sp,
            )
            Button(
                onClick = onRetry,
                colors = ButtonDefaults.buttonColors(containerColor = GhostRose),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(retryLabel, color = Color.White, fontWeight = FontWeight.SemiBold)
            }
            OutlinedButton(
                onClick = onOpenNative,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Yerel Asistan Ekranına Geç", color = GhostCyan)
            }
        }
    }
}

private fun sanitizeAppUrl(raw: String): String {
    val trimmed = raw.trim().trimEnd('/')
    val uri = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return ""
    val scheme = uri.scheme?.lowercase() ?: return ""
    val host = uri.host?.lowercase() ?: return ""
    return when {
        scheme == "https" -> trimmed
        scheme == "http" && isLocalDevHost(host) -> trimmed
        else -> ""
    }
}

private fun isLocalDevUrl(url: String): Boolean {
    val host = runCatching { Uri.parse(url).host }.getOrNull()
    return url.startsWith("http://") && isLocalDevHost(host)
}

private fun isLocalDevHost(host: String?): Boolean {
    val h = host?.lowercase() ?: return false
    return h == "localhost" || h == "127.0.0.1" || h == "10.0.2.2"
}

private fun isAllowedInAppHost(uri: Uri, appHost: String?): Boolean {
    val host = uri.host?.lowercase() ?: return false
    if (appHost != null && host == appHost) return true
    if (isLocalDevHost(host)) return true
    return host == "robotic-enterprise-1kpm1.firebaseapp.com" ||
        host == "robotic-enterprise-1kpm1.web.app" ||
        host == "accounts.google.com" ||
        host == "apis.google.com" ||
        host.endsWith(".firebaseapp.com") ||
        host.endsWith(".googleapis.com") ||
        host.endsWith(".gstatic.com") ||
        host.endsWith(".google.com")
}
