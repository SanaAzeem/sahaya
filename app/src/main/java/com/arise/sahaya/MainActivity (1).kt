package com.arise.sahaya

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay

// ---- Sahaya colours (bright pink and white) ----
private val Pink = Color(0xFFFF2E7E)        // main brand pink
private val PinkSoft = Color(0xFFFFE3EE)    // light pink chips and tracks
private val Ink = Color(0xFF3A1030)         // dark plum for text (easy to read)
private val InkSoft = Color(0xFF7A4F6D)     // softer text
private val AlertRed = Color(0xFFE0103A)    // used when an alert is happening
private val Amber = Color(0xFFFF9A3C)
private val Violet = Color(0xFF9B5CFF)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Pink)) {
                SahayaScreen()
            }
        }
    }
}

@Composable
fun SahayaScreen() {
    val context = LocalContext.current

    var guarding by remember { mutableStateOf(GuardService.isRunning) }
    var loud by remember { mutableIntStateOf(0) }
    var score by remember { mutableFloatStateOf(0f) }
    var stateText by remember { mutableStateOf("IDLE") }
    var message by remember { mutableStateOf("") }

    // keep the screen in step with the service
    DisposableEffect(Unit) {
        GuardService.statusListener = { l, s, st ->
            loud = l
            score = s
            stateText = st
        }
        onDispose { GuardService.statusListener = null }
    }
    LaunchedEffect(Unit) {
        while (true) {
            guarding = GuardService.isRunning
            if (!guarding) { loud = 0; score = 0f; stateText = "IDLE" }
            delay(1000)
        }
    }

    fun startGuard() {
        ContextCompat.startForegroundService(
            context,
            Intent(context, GuardService::class.java).setAction(GuardService.ACTION_START)
        )
        guarding = true
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        val micOk = result[Manifest.permission.RECORD_AUDIO] == true
        val locOk = result[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (!micOk) {
            message = "Microphone permission is needed. Open Settings > Apps > Sahaya > Permissions and allow Microphone."
        } else {
            message = if (locOk) "" else "Location is off: alerts will be sent without a map link."
            startGuard()
        }
    }

    fun onOrbTap() {
        if (guarding) {
            context.startService(
                Intent(context, GuardService::class.java).setAction(GuardService.ACTION_STOP)
            )
            guarding = false
            message = ""
        } else {
            val perms = mutableListOf(
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            )
            if (Build.VERSION.SDK_INT >= 33) perms.add(Manifest.permission.POST_NOTIFICATIONS)
            permissionLauncher.launch(perms.toTypedArray())
        }
    }

    fun dial(number: String) {
        // opens the dialer only. The user must press the call button. Never auto-calls.
        context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number")))
    }

    // When the service reports a countdown or an alert, the whole screen turns red.
    val alerting = guarding && (stateText.contains("COUNT", ignoreCase = true) ||
            stateText.contains("ALERT", ignoreCase = true))
    val accent = if (alerting) AlertRed else Pink

    // gentle pulse behind the circle while guarding
    val pulse = rememberInfiniteTransition(label = "pulse")
    val pulseScale by pulse.animateFloat(
        initialValue = 1f, targetValue = 1.2f,
        animationSpec = infiniteRepeatable(tween(1600), RepeatMode.Restart),
        label = "pulseScale"
    )
    val pulseAlpha by pulse.animateFloat(
        initialValue = 0.35f, targetValue = 0f,
        animationSpec = infiniteRepeatable(tween(1600), RepeatMode.Restart),
        label = "pulseAlpha"
    )

    val background = if (alerting)
        Brush.verticalGradient(listOf(Color(0xFFFFFFFF), Color(0xFFFFC2CF), Color(0xFFFF8FA8)))
    else
        Brush.verticalGradient(listOf(Color(0xFFFFFFFF), Color(0xFFFFEAF2), Color(0xFFFFC9DE)))

    Box(modifier = Modifier.fillMaxSize().background(background)) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 22.dp, vertical = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(Modifier.height(16.dp))
            Text(
                "Sahaya",
                color = accent,
                fontSize = 36.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 1.sp
            )
            Text(
                "Help, without touching your phone",
                color = InkSoft,
                fontSize = 16.sp
            )

            Spacer(Modifier.height(28.dp))

            // ---- the big circle: the one memorable thing on this screen ----
            Box(modifier = Modifier.size(270.dp), contentAlignment = Alignment.Center) {
                if (guarding) {
                    Box(
                        modifier = Modifier
                            .size(220.dp)
                            .graphicsLayer {
                                scaleX = pulseScale
                                scaleY = pulseScale
                                alpha = pulseAlpha
                            }
                            .background(accent, CircleShape)
                    )
                }
                Box(
                    modifier = Modifier
                        .size(220.dp)
                        .shadow(16.dp, CircleShape, spotColor = accent, ambientColor = accent)
                        .clip(CircleShape)
                        .background(Color.White)
                        .border(BorderStroke(7.dp, accent), CircleShape)
                        .clickable { onOrbTap() },
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            if (guarding) "Guarding" else "Tap to start",
                            color = accent,
                            fontSize = 28.sp,
                            fontWeight = FontWeight.ExtraBold,
                            textAlign = TextAlign.Center
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            if (guarding) "Tap to stop" else "Sahaya will listen",
                            color = InkSoft,
                            fontSize = 14.sp
                        )
                    }
                }
            }

            Spacer(Modifier.height(12.dp))

            // status message in a soft pink pill
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (alerting) Color(0xFFFFD6DE) else PinkSoft)
                    .padding(horizontal = 18.dp, vertical = 10.dp)
            ) {
                Text(
                    if (alerting) "Alert in progress. Tap the circle to stop."
                    else if (guarding) "You are protected. You can turn the screen off."
                    else "Guard mode is off",
                    color = Ink,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center
                )
            }

            if (message.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    message,
                    color = AlertRed,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center
                )
            }

            Spacer(Modifier.height(24.dp))

            // ---- live sound card (white card, pink bars) ----
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .shadow(8.dp, RoundedCornerShape(22.dp), spotColor = Pink, ambientColor = Pink)
                    .background(Color.White, RoundedCornerShape(22.dp))
                    .padding(18.dp)
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("How loud it is", color = Ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text("$loud%", color = Ink, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(8.dp))
                LinearProgressIndicator(
                    progress = { loud / 100f },
                    modifier = Modifier.fillMaxWidth().height(12.dp).clip(CircleShape),
                    color = if (loud < 50) Pink else if (loud < 75) Amber else AlertRed,
                    trackColor = PinkSoft
                )

                Spacer(Modifier.height(18.dp))

                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Scream score", color = Ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text("${Math.round(score * 100)}%", color = Ink, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(8.dp))
                LinearProgressIndicator(
                    progress = { score.coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth().height(12.dp).clip(CircleShape),
                    color = Violet,
                    trackColor = PinkSoft
                )

                Spacer(Modifier.height(14.dp))
                Text("Status: $stateText", color = InkSoft, fontSize = 14.sp)
            }

            Spacer(Modifier.height(26.dp))

            Text(
                "Need help right now?",
                color = Ink,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(10.dp))

            // helplines: tap to open the dialer (never auto-calls)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(
                    onClick = { dial("112") },
                    modifier = Modifier.weight(1f).height(60.dp),
                    shape = RoundedCornerShape(18.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = AlertRed, contentColor = Color.White)
                ) { Text("Call 112", fontSize = 17.sp, fontWeight = FontWeight.Bold) }
                OutlinedButton(
                    onClick = { dial("181") },
                    modifier = Modifier.weight(1f).height(60.dp),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(2.dp, Pink),
                    colors = ButtonDefaults.outlinedButtonColors(containerColor = Color.White, contentColor = Pink)
                ) { Text("Call 181", fontSize = 17.sp, fontWeight = FontWeight.Bold) }
            }
            Spacer(Modifier.height(4.dp))
            Text("Women's helpline: 181", color = InkSoft, fontSize = 13.sp)

            Spacer(Modifier.height(14.dp))
            TextButton(onClick = {
                // some phones stop background apps to save battery; the user can allow Sahaya here
                context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }) {
                Text(
                    "Keep Sahaya running with the screen off",
                    color = Pink,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
