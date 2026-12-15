package com.ghostai.assistant.ui.screens

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloseFullscreen
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.OpenInFull
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.AppContainer
import com.ghostai.assistant.data.model.ChatMessage
import com.ghostai.assistant.data.model.MessageRole
import com.ghostai.assistant.data.network.StreamEvent
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary
import com.ghostai.assistant.ui.theme.GhostViolet
import kotlinx.coroutines.launch

/**
 * Güç tuşuna uzun basma veya köşeden kaydırma jestiyle açılan yarım ekran asistan paneli;
 * sağ üstteki genişletme düğmesiyle tek dokunuşta tam ekrana genişler.
 */
@Composable
fun AssistOverlaySheet(
    container: AppContainer,
    onDismiss: () -> Unit,
    onOpenFullApp: () -> Unit,
    onStartLiveVoice: () -> Unit,
) {
    val settings by container.secureStorage.settings.collectAsState()
    var isExpanded by remember { mutableStateOf(false) }
    var promptText by remember { mutableStateOf("") }
    var streamAnswer by remember { mutableStateOf("") }
    var modelLabel by remember { mutableStateOf(settings.preferredEngine.fastModelLabel) }
    var isStreaming by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            ),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(if (isExpanded) 0.96f else 0.52f)
                .animateContentSize()
                .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                .background(GhostBg)
                .border(
                    width = 1.dp,
                    color = GhostBorder,
                    shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
                )
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                )
                .navigationBarsPadding()
                .padding(16.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(
                        text = "@GHOST AI Asistan",
                        color = GhostTextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp,
                    )
                    Text(
                        text = "${settings.preferredEngine.displayName} · $modelLabel",
                        color = GhostCyan,
                        fontSize = 11.sp,
                    )
                }
                Row {
                    IconButton(onClick = { isExpanded = !isExpanded }) {
                        Icon(
                            imageVector = if (isExpanded) Icons.Default.CloseFullscreen else Icons.Default.OpenInFull,
                            contentDescription = if (isExpanded) "Yarım ekran" else "Tam ekran",
                            tint = GhostTextSecondary,
                        )
                    }
                    IconButton(onClick = onOpenFullApp) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                            contentDescription = "Uygulamayı aç",
                            tint = GhostTextSecondary,
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Kapat",
                            tint = GhostTextSecondary,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(GhostSurface)
                    .border(1.dp, GhostBorder, RoundedCornerShape(18.dp))
                    .padding(14.dp)
                    .verticalScroll(rememberScrollState()),
            ) {
                val displayText = when {
                    streamAnswer.isNotEmpty() -> streamAnswer
                    isStreaming -> "Yanıt akışı başlatılıyor..."
                    else -> "Merhaba! Güç tuşu veya köşeden kaydırma ile açıldım. Hızlıca sor veya Canlı Konuş'a bas."
                }
                Text(
                    text = displayText,
                    color = if (streamAnswer.isEmpty() && !isStreaming) GhostTextSecondary else GhostTextPrimary,
                    fontSize = 14.sp,
                    lineHeight = 21.sp,
                )
            }

            Spacer(modifier = Modifier.height(10.dp))

            Button(
                onClick = onStartLiveVoice,
                colors = ButtonDefaults.buttonColors(containerColor = GhostViolet),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Default.GraphicEq, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.size(8.dp))
                Text("Canlı Konuşmayı Başlat (Eller Serbest)", fontWeight = FontWeight.SemiBold)
            }

            Spacer(modifier = Modifier.height(8.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = promptText,
                    onValueChange = { promptText = it },
                    placeholder = { Text("Ghost AI'a hızlıca sor...", color = GhostTextSecondary, fontSize = 13.sp) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = GhostTextPrimary,
                        unfocusedTextColor = GhostTextPrimary,
                        focusedBorderColor = GhostCyan,
                        unfocusedBorderColor = GhostBorder,
                        focusedContainerColor = GhostSurface,
                        unfocusedContainerColor = GhostSurface,
                    ),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.weight(1f),
                )
                IconButton(
                    enabled = promptText.isNotBlank() && !isStreaming,
                    onClick = {
                        val query = promptText.trim()
                        promptText = ""
                        streamAnswer = ""
                        isStreaming = true
                        scope.launch {
                            container.aiStreamingClient.streamChat(
                                prompt = query,
                                history = listOf(ChatMessage(role = MessageRole.USER, content = query)).dropLast(1),
                                preferredEngine = settings.preferredEngine,
                                speedMode = settings.speedMode,
                                allowFallback = settings.autoFallbackEnabled,
                                ghostMode = settings.ghostMode,
                                claudeModel = settings.claudeModel,
                            ) { evt ->
                                when (evt) {
                                    is StreamEvent.Meta -> modelLabel = evt.model
                                    is StreamEvent.Delta -> streamAnswer += evt.text
                                    is StreamEvent.Error -> streamAnswer = evt.message
                                    StreamEvent.Done -> isStreaming = false
                                    is StreamEvent.Thought -> Unit
                                }
                            }
                            isStreaming = false
                        }
                    },
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(GhostCyan),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Gönder", tint = GhostBg)
                }
            }
        }
    }
}
