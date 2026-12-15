package com.ghostai.assistant.voice

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import androidx.annotation.RequiresApi
import com.ghostai.assistant.data.model.AudioOutputRoute

class AudioRouteManager(context: Context) {

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    fun isBluetoothHeadsetAvailable(): Boolean {
        val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        return devices.any {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    it.type == AudioDeviceInfo.TYPE_BLE_HEADSET)
        }
    }

    fun applyRoute(route: AudioOutputRoute): AudioOutputRoute {
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            applyRouteApi31Plus(route)
        } else {
            applyRouteLegacy(route)
        }
    }

    fun releaseAudioMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audioManager.clearCommunicationDevice()
        } else {
            @Suppress("DEPRECATION")
            audioManager.stopBluetoothSco()
            @Suppress("DEPRECATION")
            audioManager.isBluetoothScoOn = false
        }
        audioManager.mode = AudioManager.MODE_NORMAL
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun applyRouteApi31Plus(desired: AudioOutputRoute): AudioOutputRoute {
        val available = audioManager.availableCommunicationDevices
        val targetDevice = when (desired) {
            AudioOutputRoute.BLUETOOTH -> available.firstOrNull {
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                    it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
            }
            AudioOutputRoute.SPEAKER -> available.firstOrNull {
                it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
            }
            AudioOutputRoute.EARPIECE -> available.firstOrNull {
                it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
            }
        }

        if (targetDevice != null && audioManager.setCommunicationDevice(targetDevice)) {
            return desired
        }

        val fallbackSpeaker = available.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        }
        if (fallbackSpeaker != null) {
            audioManager.setCommunicationDevice(fallbackSpeaker)
        }
        return AudioOutputRoute.SPEAKER
    }

    @Suppress("DEPRECATION")
    private fun applyRouteLegacy(desired: AudioOutputRoute): AudioOutputRoute {
        return when (desired) {
            AudioOutputRoute.BLUETOOTH -> {
                if (isBluetoothHeadsetAvailable()) {
                    audioManager.isSpeakerphoneOn = false
                    audioManager.startBluetoothSco()
                    audioManager.isBluetoothScoOn = true
                    AudioOutputRoute.BLUETOOTH
                } else {
                    audioManager.isSpeakerphoneOn = true
                    AudioOutputRoute.SPEAKER
                }
            }
            AudioOutputRoute.SPEAKER -> {
                audioManager.stopBluetoothSco()
                audioManager.isBluetoothScoOn = false
                audioManager.isSpeakerphoneOn = true
                AudioOutputRoute.SPEAKER
            }
            AudioOutputRoute.EARPIECE -> {
                audioManager.stopBluetoothSco()
                audioManager.isBluetoothScoOn = false
                audioManager.isSpeakerphoneOn = false
                AudioOutputRoute.EARPIECE
            }
        }
    }
}
