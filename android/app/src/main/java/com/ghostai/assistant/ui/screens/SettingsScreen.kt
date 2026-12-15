package com.ghostai.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Assistant
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.data.model.ClaudeModelTier
import com.ghostai.assistant.data.model.EngineType
import com.ghostai.assistant.data.model.SpeedMode
import com.ghostai.assistant.ui.MainViewModel
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostEmerald
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    viewModel: MainViewModel,
    isDefaultAssistant: Boolean,
    onBack: () -> Unit,
    onRequestDefaultAssistant: () -> Unit,
    onSignInGoogle: () -> Unit,
    onOpenPermissions: () -> Unit,
    onOpenPrivacyPolicy: () -> Unit,
) {
    val settings by viewModel.settings.collectAsState()
    val authStatus by viewModel.authStatusMessage.collectAsState()
    var backendUrlInput by remember(settings.backendBaseUrl) { mutableStateOf(settings.backendBaseUrl) }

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
                title = { Text("Ayarlar", color = GhostTextPrimary, fontWeight = FontWeight.Bold) },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // 1) Tercih edilen motor (Gemini & Anthropic Claude claude-haiku-5-5 kalıcı seçim)
            SettingsCard(title = "Tercih Edilen Yapay Zeka Motoru") {
                EngineType.entries.forEach { engine ->
                    val selected = settings.preferredEngine == engine
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { viewModel.setPreferredEngine(engine) }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = selected,
                            onClick = { viewModel.setPreferredEngine(engine) },
                            colors = RadioButtonDefaults.colors(selectedColor = GhostCyan),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "${engine.displayName} (${engine.fastModelLabel})",
                                color = GhostTextPrimary,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                            )
                            Text(engine.description, color = GhostTextSecondary, fontSize = 12.sp)
                        }
                    }
                }

                if (settings.preferredEngine == EngineType.CLAUDE) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Claude Model Profili",
                        color = GhostCyan,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                    ClaudeModelTier.entries.forEach { tier ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable { viewModel.setClaudeModel(tier) }
                                .padding(vertical = 4.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(
                                selected = settings.claudeModel == tier,
                                onClick = { viewModel.setClaudeModel(tier) },
                                colors = RadioButtonDefaults.colors(selectedColor = GhostCyan),
                            )
                            Column {
                                Text(tier.displayName, color = GhostTextPrimary, fontWeight = FontWeight.Medium, fontSize = 13.sp)
                                Text(tier.subtitle, color = GhostTextSecondary, fontSize = 11.sp)
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(6.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Otomatik Yedek Motor", color = GhostTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        Text(
                            "Bir motor zaman aşımı veya hata verirse diğer motora anında geçer.",
                            color = GhostTextSecondary,
                            fontSize = 12.sp,
                        )
                    }
                    Switch(
                        checked = settings.autoFallbackEnabled,
                        onCheckedChange = { viewModel.setAutoFallback(it) },
                    )
                }
            }

            // 2) Model hızı / güç seçimi
            SettingsCard(title = "Varsayılan Model Modu") {
                SpeedMode.entries.forEach { mode ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { viewModel.setSpeedMode(mode) }
                            .padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = settings.speedMode == mode,
                            onClick = { viewModel.setSpeedMode(mode) },
                            colors = RadioButtonDefaults.colors(selectedColor = GhostCyan),
                        )
                        Column {
                            Text(mode.label, color = GhostTextPrimary, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                            Text(mode.subtitle, color = GhostTextSecondary, fontSize = 12.sp)
                        }
                    }
                }
            }

            // 3) Varsayılan Dijital Asistan
            SettingsCard(title = "Sistem Asistanı (Gemini Gibi)") {
                Text(
                    text = if (isDefaultAssistant) {
                        "Ghost AI şu anda cihazının varsayılan dijital asistanıdır. Güç tuşuna basılı tutarak veya köşeden kaydırarak açabilirsin."
                    } else {
                        "Güç tuşuna uzun basınca veya köşeden kaydırınca Ghost AI'ın açılması için varsayılan asistan rolünü seç."
                    },
                    color = if (isDefaultAssistant) GhostEmerald else GhostTextSecondary,
                    fontSize = 13.sp,
                )
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = onRequestDefaultAssistant,
                    colors = ButtonDefaults.buttonColors(containerColor = GhostCyan),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(Icons.Default.Assistant, contentDescription = null, tint = GhostBg)
                    Text(
                        text = if (isDefaultAssistant) " Asistan Ayarını Değiştir" else " Ghost AI'ı varsayılan asistan yap",
                        color = GhostBg,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }

            // 4) Google Hesabı ve Arka Uç Proxy (API anahtarı APK'ya gömülmez)
            SettingsCard(title = "Hesap ve Güvenli Arka Uç Proxy") {
                Text(
                    text = if (settings.isSignedIn) {
                        "Bağlı hesap: ${settings.signedInEmail ?: "Google Kullanıcısı"}"
                    } else {
                        "Misafir Modu aktif (Google girişi olmadan sohbet edebilirsin). Daha yüksek günlük kota için Google ile giriş isteğe bağlıdır."
                    },
                    color = if (settings.isSignedIn) GhostEmerald else GhostTextSecondary,
                    fontSize = 13.sp,
                )
                authStatus?.let {
                    Text(it, color = GhostCyan, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
                }
                Spacer(modifier = Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onSignInGoogle,
                        colors = ButtonDefaults.buttonColors(containerColor = GhostCyan),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Text(
                            text = if (settings.isSignedIn) "Hesap Değiştir" else "Google ile Oturum Aç",
                            color = GhostBg,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    if (settings.isSignedIn) {
                        OutlinedButton(onClick = { viewModel.signOut() }, shape = RoundedCornerShape(12.dp)) {
                            Text("Çıkış Yap", color = GhostTextPrimary)
                        }
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))
                OutlinedTextField(
                    value = backendUrlInput,
                    onValueChange = { backendUrlInput = it },
                    label = { Text("Arka Uç Sunucu Adresi (HTTPS)", fontSize = 12.sp) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = GhostTextPrimary,
                        unfocusedTextColor = GhostTextPrimary,
                        focusedBorderColor = GhostCyan,
                        unfocusedBorderColor = GhostBorder,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(modifier = Modifier.height(6.dp))
                OutlinedButton(
                    onClick = { viewModel.updateBackendUrl(backendUrlInput) },
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("Sunucu Adresini Kaydet", color = GhostCyan)
                }
            }

            // 5) İzinler ve Gizlilik Açıklaması
            SettingsCard(title = "Gizlilik ve İzinler") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onOpenPermissions,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("İzinleri Yönet", color = GhostTextPrimary)
                    }
                    OutlinedButton(
                        onClick = onOpenPrivacyPolicy,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Default.Lock, contentDescription = null, tint = GhostCyan)
                        Text(" Gizlilik", color = GhostTextPrimary)
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(GhostSurface)
            .border(1.dp, GhostBorder, RoundedCornerShape(18.dp))
            .padding(16.dp),
    ) {
        Text(
            text = title,
            color = GhostCyan,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            modifier = Modifier.padding(bottom = 10.dp),
        )
        content()
    }
}
