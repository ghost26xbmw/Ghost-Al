package com.ghostai.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PrivacyPolicyScreen(onBack: () -> Unit) {
    val sections = listOf(
        "1. Mikrofon ve Kamera Kullanımı" to
            "Mikrofon yalnızca Canlı Konuşma düğmesine bastığında, kamera ise sohbet çubuğundan fotoğraf çekmeyi seçtiğinde açılır. Donanım aktifken ekranda her zaman görünür bir uyarı göstergesi yer alır; arka planda gizli kayıt yapılmaz.",
        "2. API Anahtarı Güvenliği ve Android Keystore" to
            "Gemini veya Claude API anahtarları uygulama paketinin (APK/AAB) içine gömülmez. Tüm yapay zeka akışları HTTPS üzerinden @GHOST AI arka uç sunucusundan geçirilir; oturum jetonları ve tercihler cihazında Android Keystore (AES256-GCM EncryptedSharedPreferences) ile şifrelenir.",
        "3. Hayalet Modu ve Sohbet Geçmişi" to
            "Hayalet Modu açıkken mesajların cihazına kaydedilmez. Normal modda gönderilen sohbet geçmişi ise gereksiz veri ve token tüketimini azaltmak için yalnızca son mesaj bağlamıyla sınırlandırılarak iletilir.",
        "4. Ön Plan Servisi ve Bildirim Şeffaflığı" to
            "Kilit ekranında eller serbest Canlı Konuşma açık olduğunda Android sistemi gereği kalıcı bir bildirim gösterilir; tek dokunuşla oturumu kapatabilirsin.",
        "5. Varsayılan Asistan Paneli" to
            "Ghost AI'ı varsayılan asistan seçtiğinde yalnızca güç tuşu veya köşeden kaydırma jestiyle çağırdığın anda açılır. Diğer uygulamaların üzerinde gösterim izni yalnızca senin açık onayınla asistan paneli için kullanılır.",
    )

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
                title = { Text("Gizlilik Açıklaması", color = GhostTextPrimary, fontWeight = FontWeight.Bold) },
            )
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            sections.forEach { (heading, body) ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(GhostSurface)
                        .border(1.dp, GhostBorder, RoundedCornerShape(16.dp))
                        .padding(14.dp),
                ) {
                    Text(heading, color = GhostCyan, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    Text(
                        text = body,
                        color = GhostTextSecondary,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
            }
        }
    }
}
