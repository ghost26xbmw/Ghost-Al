package com.ghostai.assistant.ui.screens

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.BluetoothAudio
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.data.model.AudioOutputRoute
import com.ghostai.assistant.data.model.VoiceUiPhase
import com.ghostai.assistant.ui.components.PrivacyIndicatorBanner
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostEmerald
import com.ghostai.assistant.ui.theme.GhostRose
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary
import com.ghostai.assistant.ui.theme.GhostViolet
import com.ghostai.assistant.voice.LiveVoiceStateHolder

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveVoiceScreen(
    onBack: () -> Unit,
    onStartOrRestart: () -> Unit,
    onStop: () -> Unit,
    onToggleAudioRoute: () -> Unit,
) {
    val state by LiveVoiceStateHolder.state.collectAsState()
    val isCameraActive by LiveVoiceStateHolder.isCameraActive.collectAsState()

    val infinite = rememberInfiniteTransition(label = "voice_orb")
    val idlePulse by infinite.animateFloat(
        initialValue = 0.94f,
        targetValue = 1.08f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "orb_pulse",
    )
    val dynamicScale by animateFloatAsState(
        targetValue = if (state.phase == VoiceUiPhase.LISTENING) {
            1f + (state.micLevel * 0.28f)
        } else {
            idlePulse
        },
        label = "orb_scale",
    )

    val phaseColor = when (state.phase) {
        VoiceUiPhase.LISTENING -> GhostCyan
        VoiceUiPhase.THINKING -> GhostViolet
        VoiceUiPhase.SPEAKING -> GhostEmerald
        VoiceUiPhase.IDLE -> GhostTextSecondary
    }

    Scaffold(
        containerColor = GhostBg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = GhostBg),
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Geri", tint = GhostTextPrimary)
                    }
                },
                title = {
                    Column {
                        Text("Canlı Konuşma", color = GhostTextPrimary, fontWeight = FontWeight.Bold)
                        Text(
                            text = "${state.activeEngine.displayName} ${state.activeModel}".trim(),
                            color = GhostCyan,
                            fontSize = 11.sp,
                        )
                    }
                },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 18.dp, vertical = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            PrivacyIndicatorBanner(
                isMicActive = state.isMicHardwareActive,
                isCameraActive = isCameraActive,
                modifier = Modifier.padding(bottom = 12.dp),
            )

            state.fallbackNotice?.let { notice ->
                Text(
                    text = notice,
                    color = GhostCyan,
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(GhostSurface)
                        .padding(10.dp),
                )
                Spacer(modifier = Modifier.height(10.dp))
            }

            state.errorMessage?.let { err ->
                Text(
                    text = err,
                    color = GhostRose,
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(GhostRose.copy(alpha = 0.14f))
                        .padding(10.dp),
                )
                Spacer(modifier = Modifier.height(10.dp))
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Durum animasyon küresi (Dinliyor / Düşünüyor / Konuşuyor)
            Box(
                modifier = Modifier
                    .size(156.dp)
                    .scale(dynamicScale)
                    .clip(CircleShape)
                    .background(Brush.radialGradient(listOf(phaseColor.copy(alpha = 0.42f), GhostSurface)))
                    .border(2.dp, phaseColor, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Default.GraphicEq,
                    contentDescription = state.phase.label,
                    tint = Color.White,
                    modifier = Modifier.size(62.dp),
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            Text(
                text = state.phase.label,
                color = phaseColor,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = "Konuşmaya başladığında AI sesi anında kesilir (Barge-in) · Kilit ekranında aktif",
                color = GhostTextSecondary,
                fontSize = 11.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 4.dp),
            )

            Spacer(modifier = Modifier.height(18.dp))

            // Canlı transkript kartları
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(GhostSurface)
                    .border(1.dp, GhostBorder, RoundedCornerShape(20.dp))
                    .padding(14.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Sen (Canlı Transkript)", color = GhostTextSecondary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = state.liveUserTranscript.ifBlank { "Konuşman bekleniyor..." },
                    color = GhostTextPrimary,
                    fontSize = 14.sp,
                )

                Text("@GHOST AI (Cümle Cümle Okuma)", color = GhostCyan, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = state.liveAssistantTranscript.ifBlank { "Hazır..." },
                    color = GhostTextPrimary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Bluetooth Kulaklık / Hoparlör geçişi ve Başlat / Durdur düğmeleri
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onToggleAudioRoute,
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(52.dp),
                ) {
                    Icon(
                        imageVector = if (state.audioRoute == AudioOutputRoute.BLUETOOTH) {
                            Icons.Default.BluetoothAudio
                        } else {
                            Icons.Default.VolumeUp
                        },
                        contentDescription = null,
                        tint = GhostCyan,
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(state.audioRoute.label, color = GhostTextPrimary, fontSize = 13.sp)
                }

                if (state.isActive) {
                    Button(
                        onClick = onStop,
                        colors = ButtonDefaults.buttonColors(containerColor = GhostRose),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(52.dp),
                    ) {
                        Icon(Icons.Default.CallEnd, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Oturumu Bitir", fontWeight = FontWeight.Bold)
                    }
                } else {
                    Button(
                        onClick = onStartOrRestart,
                        colors = ButtonDefaults.buttonColors(containerColor = GhostCyan),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(52.dp),
                    ) {
                        Text("Canlı Başlat", color = GhostBg, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
