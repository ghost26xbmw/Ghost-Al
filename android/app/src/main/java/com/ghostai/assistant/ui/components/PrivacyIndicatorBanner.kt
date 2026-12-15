package com.ghostai.assistant.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.ui.theme.GhostEmerald
import com.ghostai.assistant.ui.theme.GhostRose
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary

/**
 * Gizlilik göstergesi: Mikrofon veya kamera kullanıcı tarafından başlatılıp
 * aktif olduğunda ekranda görünür, yanıp sönen donanım göstergesi çıkarır.
 */
@Composable
fun PrivacyIndicatorBanner(
    isMicActive: Boolean,
    isCameraActive: Boolean,
    modifier: Modifier = Modifier,
) {
    val visible = isMicActive || isCameraActive
    val transition = rememberInfiniteTransition(label = "privacy_pulse")
    val pulse by transition.animateFloat(
        initialValue = 0.4f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(700),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "pulse",
    )

    AnimatedVisibility(visible = visible, modifier = modifier) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(GhostSurface)
                .border(1.dp, GhostRose.copy(alpha = 0.5f), RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .alpha(pulse)
                    .clip(CircleShape)
                    .background(if (isMicActive) GhostRose else GhostEmerald),
            )
            Icon(
                imageVector = if (isMicActive) Icons.Default.Mic else Icons.Default.CameraAlt,
                contentDescription = null,
                tint = GhostTextPrimary,
                modifier = Modifier.size(16.dp),
            )
            val text = buildString {
                if (isMicActive) append("Mikrofon aktif (kullanıcı tetiklemeli)")
                if (isMicActive && isCameraActive) append(" · ")
                if (isCameraActive) append("Kamera aktif")
            }
            Text(
                text = text,
                color = GhostTextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}
