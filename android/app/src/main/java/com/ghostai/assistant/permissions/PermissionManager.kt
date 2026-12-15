package com.ghostai.assistant.permissions

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.ghostai.assistant.data.model.GhostPermissionItem
import com.ghostai.assistant.data.model.PermissionStatus

object PermissionManager {

    const val ID_NOTIFICATIONS = "notifications"
    const val ID_MICROPHONE = "microphone"
    const val ID_CAMERA = "camera"
    const val ID_LOCATION = "location"
    const val ID_OVERLAY = "overlay"
    const val ID_BLUETOOTH = "bluetooth"

    fun evaluateAll(context: Context, activity: Activity? = null): List<GhostPermissionItem> {
        return listOf(
            evaluateNotifications(context, activity),
            evaluateStandard(
                context = context,
                activity = activity,
                id = ID_MICROPHONE,
                permission = Manifest.permission.RECORD_AUDIO,
                title = "Mikrofon (Canlı Konuşma ve Sesli Komut)",
                explanation = "Eller serbest Canlı Konuşma oturumlarında sesini gerçek zamanlı tanımak için gereklidir. Yalnızca sen başlattığında açılır.",
            ),
            evaluateStandard(
                context = context,
                activity = activity,
                id = ID_CAMERA,
                permission = Manifest.permission.CAMERA,
                title = "Kamera (Görsel Analiz)",
                explanation = "Sohbette fotoğraf çekip Ghost AI'a soru sorman için gereklidir. Arka planda kesinlikle açılmaz.",
            ),
            evaluateStandard(
                context = context,
                activity = activity,
                id = ID_LOCATION,
                permission = Manifest.permission.ACCESS_FINE_LOCATION,
                title = "Konum (Harita ve Yakındaki Yerler)",
                explanation = "Maps & Places stüdyosunda çevrendeki mekanları ve yol tariflerini göstermek için isteğe bağlı olarak kullanılır.",
            ),
            evaluateOverlay(context),
            evaluateBluetooth(context, activity),
        )
    }

    fun hasMicrophonePermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    fun hasCameraPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED

    fun hasLocationPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    fun hasNotificationPermission(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

    fun hasOverlayPermission(context: Context): Boolean =
        Settings.canDrawOverlays(context)

    private fun evaluateNotifications(context: Context, activity: Activity?): GhostPermissionItem {
        val status = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            computeRuntimeStatus(context, activity, Manifest.permission.POST_NOTIFICATIONS)
        } else {
            PermissionStatus.NOT_REQUIRED
        }
        return GhostPermissionItem(
            id = ID_NOTIFICATIONS,
            manifestPermission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Manifest.permission.POST_NOTIFICATIONS
            } else {
                null
            },
            title = "Bildirimler (Android 13+)",
            explanation = "Canlı Konuşma kilit ekranında çalışırken görünür durum bildirimi göstermek için gereklidir.",
            status = status,
        )
    }

    private fun evaluateBluetooth(context: Context, activity: Activity?): GhostPermissionItem {
        val status = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            computeRuntimeStatus(context, activity, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            PermissionStatus.NOT_REQUIRED
        }
        return GhostPermissionItem(
            id = ID_BLUETOOTH,
            manifestPermission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Manifest.permission.BLUETOOTH_CONNECT
            } else {
                null
            },
            title = "Bluetooth Kulaklık Bağlantısı",
            explanation = "Canlı Konuşma sırasında sesi Bluetooth kulaklık ile hoparlör arasında geçirebilmek için kullanılır.",
            status = status,
        )
    }

    private fun evaluateOverlay(context: Context): GhostPermissionItem {
        val granted = Settings.canDrawOverlays(context)
        return GhostPermissionItem(
            id = ID_OVERLAY,
            manifestPermission = null,
            title = "Diğer Uygulamaların Üzerinde Gösterme",
            explanation = "Yalnızca Ghost AI asistan panelini başka uygulamaların üzerinde yarım ekran açmak için, senin açık onayının ardından kullanılır.",
            status = if (granted) PermissionStatus.GRANTED else PermissionStatus.DENIED,
            isSpecialOverlay = true,
        )
    }

    private fun evaluateStandard(
        context: Context,
        activity: Activity?,
        id: String,
        permission: String,
        title: String,
        explanation: String,
    ): GhostPermissionItem {
        return GhostPermissionItem(
            id = id,
            manifestPermission = permission,
            title = title,
            explanation = explanation,
            status = computeRuntimeStatus(context, activity, permission),
        )
    }

    private fun computeRuntimeStatus(
        context: Context,
        activity: Activity?,
        permission: String,
    ): PermissionStatus {
        val granted = ContextCompat.checkSelfPermission(context, permission) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) return PermissionStatus.GRANTED

        val prefs = context.getSharedPreferences("ghost_perm_tracker", Context.MODE_PRIVATE)
        val askedBefore = prefs.getBoolean("asked_$permission", false)
        val canShowRationale = activity != null &&
            ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)

        return if (askedBefore && !canShowRationale) {
            PermissionStatus.PERMANENTLY_DENIED
        } else {
            PermissionStatus.DENIED
        }
    }

    fun markPermissionRequested(context: Context, permission: String) {
        context.getSharedPreferences("ghost_perm_tracker", Context.MODE_PRIVATE)
            .edit()
            .putBoolean("asked_$permission", true)
            .apply()
    }

    fun openAppSettings(context: Context) {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", context.packageName, null),
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun createOverlaySettingsIntent(context: Context): Intent {
        return Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${context.packageName}"),
        )
    }
}
