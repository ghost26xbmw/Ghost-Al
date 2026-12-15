package com.ghostai.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ghostai.assistant.data.model.GhostPermissionItem
import com.ghostai.assistant.data.model.PermissionStatus
import com.ghostai.assistant.ui.theme.GhostAmber
import com.ghostai.assistant.ui.theme.GhostBg
import com.ghostai.assistant.ui.theme.GhostBorder
import com.ghostai.assistant.ui.theme.GhostCyan
import com.ghostai.assistant.ui.theme.GhostEmerald
import com.ghostai.assistant.ui.theme.GhostRose
import com.ghostai.assistant.ui.theme.GhostSurface
import com.ghostai.assistant.ui.theme.GhostTextPrimary
import com.ghostai.assistant.ui.theme.GhostTextSecondary

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PermissionsScreen(
    permissions: List<GhostPermissionItem>,
    onBack: () -> Unit,
    onRequestPermission: (GhostPermissionItem) -> Unit,
    onOpenAppSettings: () -> Unit,
) {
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
                title = { Text("İzinler ve Güvenlik", color = GhostTextPrimary, fontWeight = FontWeight.Bold) },
            )
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp),
            contentPadding = PaddingValues(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Text(
                    text = "Her izin yalnızca ilgili özelliği kullandığında istenir. İzin reddedilirse uygulama çalışmaya devam eder; istediğin zaman buradan veya Sistem Ayarları'ndan açabilirsin.",
                    color = GhostTextSecondary,
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                )
            }

            items(permissions, key = { it.id }) { item ->
                PermissionCard(
                    item = item,
                    onRequest = { onRequestPermission(item) },
                    onOpenSettings = onOpenAppSettings,
                )
            }
        }
    }
}

@Composable
private fun PermissionCard(
    item: GhostPermissionItem,
    onRequest: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val (statusLabel, statusColor) = when (item.status) {
        PermissionStatus.GRANTED -> "İzin Verildi" to GhostEmerald
        PermissionStatus.NOT_REQUIRED -> "Bu Sürümde Gerekmez" to GhostEmerald
        PermissionStatus.DENIED -> "Onay Bekliyor" to GhostAmber
        PermissionStatus.PERMANENTLY_DENIED -> "Reddedildi (Ayarlar Gerekli)" to GhostRose
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(GhostSurface)
            .border(1.dp, GhostBorder, RoundedCornerShape(18.dp))
            .padding(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = item.title,
                color = GhostTextPrimary,
                fontWeight = FontWeight.SemiBold,
                fontSize = 15.sp,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = statusLabel,
                color = statusColor,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(statusColor.copy(alpha = 0.14f))
                    .padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }

        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = item.explanation,
            color = GhostTextSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )

        if (item.status != PermissionStatus.GRANTED && item.status != PermissionStatus.NOT_REQUIRED) {
            Spacer(modifier = Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (item.status != PermissionStatus.PERMANENTLY_DENIED) {
                    Button(
                        onClick = onRequest,
                        colors = ButtonDefaults.buttonColors(containerColor = GhostCyan),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Text(
                            text = if (item.isSpecialOverlay) "Onay Ekranını Aç" else "İzin Ver",
                            color = GhostBg,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 12.sp,
                        )
                    }
                }
                OutlinedButton(
                    onClick = onOpenSettings,
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("Ayarlara Git", color = GhostTextPrimary, fontSize = 12.sp)
                }
            }
        }
    }
}
