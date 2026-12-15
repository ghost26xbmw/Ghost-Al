package com.ghostai.assistant.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val GhostBg = Color(0xFF0A0A0F)
val GhostSurface = Color(0xFF14141C)
val GhostSurfaceAlt = Color(0xFF1A1A26)
val GhostBorder = Color(0xFF24242F)
val GhostTextPrimary = Color(0xFFEDEDF5)
val GhostTextSecondary = Color(0xFF9A9AB0)
val GhostCyan = Color(0xFF22D3EE)
val GhostViolet = Color(0xFF7C3AED)
val GhostEmerald = Color(0xFF10B981)
val GhostRose = Color(0xFFF43F5E)
val GhostAmber = Color(0xFFF59E0B)

private val DarkColors = darkColorScheme(
    primary = GhostCyan,
    onPrimary = Color(0xFF031015),
    secondary = GhostViolet,
    onSecondary = Color.White,
    background = GhostBg,
    onBackground = GhostTextPrimary,
    surface = GhostSurface,
    onSurface = GhostTextPrimary,
    surfaceVariant = GhostSurfaceAlt,
    onSurfaceVariant = GhostTextSecondary,
    outline = GhostBorder,
    error = GhostRose,
)

@Composable
fun GhostAITheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkColors,
        content = content,
    )
}
