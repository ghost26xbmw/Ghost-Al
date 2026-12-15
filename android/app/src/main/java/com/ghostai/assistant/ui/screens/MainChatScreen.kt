package com.ghostai.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Assistant
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.data.model.SpeedMode
import com.ghostai.assistant.ui.MainViewModel
import com.ghostai.assistant.ui.components.PrivacyIndicatorBanner
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostRose
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostSurfaceAlt
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary
import com.ghostai.assistant.ui.theme.GhostViolet

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainChatScreen(
    viewModel: MainViewModel,
    isDefaultAssistant: Boolean,
    onRequestDefaultAssistant: () -> Unit,
    onOpenLiveVoice: () -> Unit,
    onTriggerCamera: () -> Unit,
    onOpenPermissions: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenWebApp: () -> Unit,
    onSignInClick: () -> Unit,
) {
    val settings by viewModel.settings.collectAsState()
    val messages by viewModel.messages.collectAsState()
    val isStreaming by viewModel.isStreaming.collectAsState()
    val liveState by viewModel.liveVoiceState.collectAsState()
    val isCameraActive by viewModel.isCameraActive.collectAsState()
    val pendingPhoto by viewModel.pendingPhotoBytes.collectAsState()

    var input by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    LaunchedEffect(messages.size, messages.lastOrNull()?.content?.length) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.lastIndex)
        }
    }

    Scaffold(
        containerColor = GhostBg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = GhostBg),
                title = {
                    Column {
                        Text(
                            text = "@GHOST AI",
                            color = GhostTextPrimary,
                            fontWeight = FontWeight.Bold,
                            fontSize = 18.sp,
                        )
                        Text(
                            text = "${settings.preferredEngine.displayName} · ${settings.speedMode.label}",
                            color = GhostCyan,
                            fontSize = 11.sp,
                        )
                    }
                },
                actions = {
                    IconButton(onClick = { viewModel.setGhostMode(!settings.ghostMode) }) {
                        Icon(
                            imageVector = Icons.Default.VisibilityOff,
                            contentDescription = "Hayalet Modu",
                            tint = if (settings.ghostMode) GhostCyan else GhostTextSecondary,
                        )
                    }
                    IconButton(onClick = onOpenPermissions) {
                        Icon(
                            imageVector = Icons.Default.Shield,
                            contentDescription = "İzinler",
                            tint = GhostTextSecondary,
                        )
                    }
                    IconButton(onClick = { viewModel.clearHistory() }) {
                        Icon(
                            imageVector = Icons.Default.DeleteOutline,
                            contentDescription = "Sohbeti Temizle",
                            tint = GhostTextSecondary,
                        )
                    }
                    IconButton(onClick = onOpenSettings) {
                        Icon(
                            imageVector = Icons.Default.Settings,
                            contentDescription = "Ayarlar",
                            tint = GhostTextSecondary,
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
                .padding(horizontal = 14.dp),
        ) {
            PrivacyIndicatorBanner(
                isMicActive = liveState.isMicHardwareActive,
                isCameraActive = isCameraActive,
                modifier = Modifier.padding(bottom = 8.dp),
            )

            // Ana ekranda büyük "Canlı Konuş" düğmesi
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(22.dp))
                    .background(Brush.horizontalGradient(listOf(GhostViolet, GhostCyan)))
                    .clickable(onClick = onOpenLiveVoice)
                    .padding(horizontal = 18.dp, vertical = 16.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Canlı Konuş",
                            color = Color.White,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        Text(
                            text = if (liveState.isActive) {
                                "Aktif · ${liveState.phase.label} · Dokunarak aç"
                            } else {
                                "Eller serbest sürekli sesli sohbet başlat"
                            },
                            color = Color.White.copy(alpha = 0.9f),
                            fontSize = 12.sp,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.2f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Default.GraphicEq,
                            contentDescription = "Canlı Konuş",
                            tint = Color.White,
                            modifier = Modifier.size(28.dp),
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            OutlinedButton(
                onClick = onOpenWebApp,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Default.Language, contentDescription = null, tint = GhostCyan, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Tam Web Stüdyosu (Harita · 3D · Müzik · Görsel)", color = GhostTextPrimary, fontSize = 13.sp)
            }

            if (!isDefaultAssistant) {
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedButton(
                    onClick = onRequestDefaultAssistant,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(Icons.Default.Assistant, contentDescription = null, tint = GhostCyan, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Ghost AI'ı varsayılan asistan yap", color = GhostTextPrimary, fontSize = 13.sp)
                }
            }

            if (!settings.isSignedIn) {
                Spacer(modifier = Modifier.height(8.dp))
                Button(
                    onClick = onSignInClick,
                    colors = ButtonDefaults.buttonColors(containerColor = GhostSurfaceAlt),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Misafir modu aktif · Google ile giriş isteğe bağlı", color = GhostCyan, fontSize = 13.sp)
                }
            }

            // Hızlı / Otomatik / Güçlü model seçimi
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SpeedMode.entries.forEach { mode ->
                    val selected = settings.speedMode == mode
                    FilterChip(
                        selected = selected,
                        onClick = { viewModel.setSpeedMode(mode) },
                        label = { Text(mode.label, fontSize = 12.sp) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = GhostCyan.copy(alpha = 0.2f),
                            selectedLabelColor = GhostCyan,
                            labelColor = GhostTextSecondary,
                        ),
                    )
                }
            }

            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (messages.isEmpty()) {
                    item {
                        EmptyWelcomeCard(ghostMode = settings.ghostMode)
                    }
                } else {
                    items(messages, key = { it.id }) { msg ->
                        ChatBubble(msg = msg, isStreamingLast = isStreaming && msg.id == messages.lastOrNull()?.id)
                    }
                }
            }

            if (pendingPhoto != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 6.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(GhostSurface)
                        .border(1.dp, GhostCyan.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Kamera fotoğrafı eklendi", color = GhostCyan, fontSize = 12.sp)
                    IconButton(onClick = { viewModel.clearPendingPhoto() }, modifier = Modifier.size(24.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Kaldır", tint = GhostTextSecondary)
                    }
                }
            }

            // Mesaj yazma ve kullanıcı tetiklemeli kamera çubuğu
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                IconButton(
                    onClick = onTriggerCamera,
                    modifier = Modifier
                        .size(46.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(GhostSurface)
                        .border(1.dp, GhostBorder, RoundedCornerShape(14.dp)),
                ) {
                    Icon(Icons.Default.CameraAlt, contentDescription = "Kamera ile çek", tint = GhostTextSecondary)
                }

                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    placeholder = {
                        Text(
                            text = if (settings.ghostMode) "Hayalet Modu (kaydedilmez)..." else "Ghost AI'a yaz...",
                            color = GhostTextSecondary,
                            fontSize = 14.sp,
                        )
                    },
                    maxLines = 4,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = GhostTextPrimary,
                        unfocusedTextColor = GhostTextPrimary,
                        focusedBorderColor = GhostCyan,
                        unfocusedBorderColor = GhostBorder,
                        focusedContainerColor = GhostSurface,
                        unfocusedContainerColor = GhostSurface,
                    ),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier.weight(1f),
                )

                if (isStreaming) {
                    IconButton(
                        onClick = { viewModel.stopStreaming() },
                        modifier = Modifier
                            .size(46.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(GhostRose),
                    ) {
                        Icon(Icons.Default.Stop, contentDescription = "Durdur", tint = Color.White)
                    }
                } else {
                    IconButton(
                        enabled = input.isNotBlank() || pendingPhoto != null,
                        onClick = {
                            val toSend = input
                            input = ""
                            viewModel.sendMessage(toSend)
                        },
                        modifier = Modifier
                            .size(46.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(GhostCyan),
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Gönder", tint = GhostBg)
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyWelcomeCard(ghostMode: Boolean) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(GhostSurface)
            .border(1.dp, GhostBorder, RoundedCornerShape(20.dp))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            text = if (ghostMode) "Hayalet Modu Açık" else "Hızlı. Gizli. Sınırsız.",
            color = GhostCyan,
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
        )
        Text(
            text = "Yanıtlar token token akar. İstersen Gemini veya Claude (claude-haiku-5-5) arasında Ayarlar'dan seçim yapabilirsin.",
            color = GhostTextSecondary,
            fontSize = 13.sp,
            lineHeight = 19.sp,
        )
    }
}

@Composable
private fun ChatBubble(msg: ChatMessage, isStreamingLast: Boolean) {
    val isUser = msg.role == MessageRole.USER
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isUser) Alignment.End else Alignment.Start,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth(if (isUser) 0.85f else 0.96f)
                .clip(RoundedCornerShape(18.dp))
                .background(if (isUser) GhostSurfaceAlt else GhostSurface)
                .border(
                    1.dp,
                    when {
                        msg.isError -> GhostRose.copy(alpha = 0.6f)
                        isUser -> GhostBorder
                        else -> GhostCyan.copy(alpha = 0.25f)
                    },
                    RoundedCornerShape(18.dp),
                )
                .padding(14.dp),
        ) {
            if (!isUser) {
                val badge = buildString {
                    append(msg.engineUsed?.displayName ?: "@GHOST AI")
                    if (!msg.modelUsed.isNullOrBlank()) append(" · ${msg.modelUsed}")
                    if (!msg.fallbackFrom.isNullOrBlank()) append(" · Yedek")
                }
                Text(
                    text = badge,
                    color = GhostCyan,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(bottom = 4.dp),
                )
            }
            Text(
                text = if (msg.content.isEmpty() && isStreamingLast) "Yanıt hazırlanıyor..." else msg.content,
                color = if (msg.isError) GhostRose else GhostTextPrimary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
    }
}
