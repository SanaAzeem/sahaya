package com.arise.sahaya

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The "guarding" part of Sahaya. Keeps listening with the screen off.
 *
 * Start it ONLY while the app is open on screen (Android blocks starting the
 * microphone from the background):
 *   ContextCompat.startForegroundService(this, Intent(this, GuardService::class.java)
 *       .setAction(GuardService.ACTION_START))
 */
class GuardService : Service() {

    companion object {
        const val ACTION_START = "com.arise.sahaya.START"
        const val ACTION_STOP = "com.arise.sahaya.STOP"
        const val ACTION_CANCEL = "com.arise.sahaya.CANCEL"

        private const val CH_GUARD = "sahaya_guard"
        private const val CH_ALERT = "sahaya_alert"
        private const val ID_GUARD = 1
        private const val ID_ALERT = 2

        const val COUNTDOWN = 4              // same as app.js
        const val COOLDOWN_MS = 15000L       // same as app.js

        @Volatile var isRunning = false
        @Volatile private var instance: GuardService? = null

        /** Called by VolumeTriggerService after 3 quick volume-down presses. */
        fun manualTrigger() {
            val s = instance ?: return
            s.main.post { s.onManualTrigger() }
        }

        /** (loudness %, scream score 0..1, state text). Called from a background thread. */
        @Volatile var statusListener: ((Int, Float, String) -> Unit)? = null
    }

    private enum class State { IDLE, COUNTDOWN, ALERTED, COOLDOWN }

    private var state = State.IDLE            // only touched on the main thread
    private var remaining = 0

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val audioWorker = Executors.newSingleThreadExecutor()   // records + uploads the clip
    private val tracker = Executors.newSingleThreadScheduledExecutor()
    private var trackFuture: ScheduledFuture<*>? = null
    private var trackStopFuture: ScheduledFuture<*>? = null
    @Volatile private var trackingId = -1

    private var detector: ScreamDetector? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private val nm: NotificationManager
        get() = getSystemService(NotificationManager::class.java)

    // ---------------------------------------------------------------- lifecycle

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        nm.createNotificationChannel(
            NotificationChannel(CH_GUARD, "Sahaya guarding", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(
            NotificationChannel(CH_ALERT, "Sahaya alerts", NotificationManager.IMPORTANCE_HIGH))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> shutdown()
            ACTION_CANCEL -> cancelCountdown()
            else -> startGuard()
        }
        // NOT_STICKY: Android must not restart the microphone by itself in the background
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        detector?.stop()
        detector = null
        releaseWakeLock()
        isRunning = false
        worker.shutdown()
        audioWorker.shutdown()
        tracker.shutdownNow()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- start / stop

    private fun startGuard() {
        if (isRunning) return
        isRunning = true

        startInForeground(guardNotification("Listening for screams. Tap to open."))

        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Sahaya:guard").apply {
            acquire(12 * 60 * 60 * 1000L)   // safety: 12 hours at most
        }

        worker.execute { AlertSender.wakeServer() }   // wake the free Render server

        detector = ScreamDetector(
            context = this,
            onStatus = { loud, score -> statusListener?.invoke(loud, score, state.name) },
            onMedium = { _ -> main.post { if (state == State.IDLE) startCountdown() } },
            onHigh = { score ->
                main.post {
                    if (state == State.IDLE) {
                        triggerAlert("High scream score " + Math.round(score * 100) + "%")
                    }
                }
            }
        )
        detector?.start()
    }

    private fun shutdown() {
        main.removeCallbacksAndMessages(null)
        detector?.stop()
        detector = null
        // Stopping the guard does NOT tell the server "safe", so contact 2 can still be told.
        stopTracking(false)
        nm.cancel(ID_ALERT)
        releaseWakeLock()
        isRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun releaseWakeLock() {
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (e: Exception) {}
        wakeLock = null
    }

    private fun startInForeground(n: Notification) {
        if (Build.VERSION.SDK_INT >= 30) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (hasLocationPermission()) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            startForeground(ID_GUARD, n, type)
        } else {
            startForeground(ID_GUARD, n)
        }
    }

    // ---------------------------------------------------------------- state machine

    private fun setState(s: State) {
        state = s
        detector?.paused = (s != State.IDLE)
    }

    private val tick = object : Runnable {
        override fun run() {
            remaining -= 1
            vibrate(longArrayOf(0, 100))
            if (remaining <= 0) {
                triggerAlert(pendingReason)
            } else {
                showAlert(countdownTitle,
                    "Alert will be sent in $remaining s. Tap CANCEL if this is a false alarm.", true)
                main.postDelayed(this, 1000)
            }
        }
    }

    private var countdownTitle = "POSSIBLE EMERGENCY HEARD"
    private var pendingReason = "Countdown finished"

    private fun onManualTrigger() {
        if (state != State.IDLE) return
        vibrate(longArrayOf(0, 150, 100, 150))   // confirms the presses were counted
        startCountdown("MANUAL ALERT", "Manual trigger (volume button)")
    }

    private fun startCountdown(
        title: String = "POSSIBLE EMERGENCY HEARD",
        reason: String = "Countdown finished"
    ) {
        countdownTitle = title
        pendingReason = reason
        setState(State.COUNTDOWN)
        remaining = COUNTDOWN
        vibrate(longArrayOf(0, 200))
        showAlert(countdownTitle,
            "Alert will be sent in $remaining s. Tap CANCEL if this is a false alarm.", true)
        main.postDelayed(tick, 1000)
    }

    private fun cancelCountdown() {
        if (state != State.COUNTDOWN) return
        main.removeCallbacks(tick)
        nm.cancel(ID_ALERT)
        startCooldown()
    }

    private val endCooldown = Runnable { if (state == State.COOLDOWN) setState(State.IDLE) }

    private fun startCooldown() {
        setState(State.COOLDOWN)
        main.removeCallbacks(endCooldown)
        main.postDelayed(endCooldown, COOLDOWN_MS)
    }

    private fun triggerAlert(reason: String) {
        main.removeCallbacks(tick)
        setState(State.ALERTED)
        vibrate(longArrayOf(0, 300, 100, 300))
        showAlert("ALERT TRIGGERED", "Sending alert to your contacts...", false)

        worker.execute {
            val loc = getLocation()
            val note = if (loc != null)
                " [location accuracy about " + Math.round(loc.accuracy) + " m]"
            else
                " [location not available]"

            val result = AlertSender.sendAlert(reason + note, loc?.latitude, loc?.longitude)

            main.post {
                if (result != null && result.telegram == "sent") {
                    showAlert("ALERT SENT",
                        "Your contact was messaged on Telegram. Live location is on.", false)
                } else if (result != null) {
                    showAlert("ALERT NOT DELIVERED",
                        "Telegram problem. Call 112 or 181 now.", false)
                } else {
                    showAlert("ALERT NOT SENT",
                        "No internet or server problem. Call 112 or 181 now.", false)
                }
                if (result != null) {
                    startTracking(result.id)
                    if (result.audioKey.isNotEmpty()) sendClip(result.id, result.audioKey)
                }
                startCooldown()
            }
        }
    }

    // ---------------------------------------------------------------- sound clip

    /** After an alert: record about 10 seconds and upload it. Never blocks the alert itself. */
    private fun sendClip(id: Int, key: String) {
        audioWorker.execute {
            val clip = AudioClipRecorder.record(this, 10)
            if (clip != null) {
                AlertSender.sendAudio(id, key, clip)
                clip.delete()   // the phone keeps nothing
            }
        }
    }

    // ---------------------------------------------------------------- live location

    private fun startTracking(id: Int) {
        stopTracking(false)
        trackingId = id
        trackFuture = tracker.scheduleWithFixedDelay({
            val loc = getLocation()
            if (loc != null) AlertSender.sendLocation(id, loc.latitude, loc.longitude)
        }, 30, 30, TimeUnit.SECONDS)
        // safety: stop by itself after 30 minutes (same as the web app)
        trackStopFuture = tracker.schedule({ stopTracking(true) }, 30, TimeUnit.MINUTES)
    }

    @Synchronized
    private fun stopTracking(tellServer: Boolean) {
        trackFuture?.cancel(false)
        trackStopFuture?.cancel(false)
        trackFuture = null
        trackStopFuture = null
        val id = trackingId
        trackingId = -1
        if (tellServer && id > 0) worker.execute { AlertSender.stop(id) }
    }

    private fun hasLocationPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /** Blocks up to ~13 s, so only call it from a background thread. */
    @SuppressLint("MissingPermission")
    private fun getLocation(): Location? {
        if (!hasLocationPermission()) return null
        val client = LocationServices.getFusedLocationProviderClient(this)
        val cts = CancellationTokenSource()
        return try {
            Tasks.await(
                client.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token),
                10, TimeUnit.SECONDS)
        } catch (e: Exception) {
            cts.cancel()
            try { Tasks.await(client.lastLocation, 3, TimeUnit.SECONDS) }
            catch (e2: Exception) { null }
        }
    }

    // ---------------------------------------------------------------- notifications

    private fun openAppIntent(): PendingIntent =
        PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun serviceIntent(action: String): PendingIntent =
        PendingIntent.getService(
            this, action.hashCode(),
            Intent(this, GuardService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun guardNotification(text: String): Notification =
        NotificationCompat.Builder(this, CH_GUARD)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Sahaya is guarding")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(openAppIntent())
            .addAction(0, "Stop guarding", serviceIntent(ACTION_STOP))
            .build()

    private fun showAlert(title: String, text: String, withCancel: Boolean) {
        val b = NotificationCompat.Builder(this, CH_ALERT)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOnlyAlertOnce(true)
            .setAutoCancel(!withCancel)
            .setContentIntent(openAppIntent())
        if (withCancel) b.addAction(0, "CANCEL", serviceIntent(ACTION_CANCEL))
        nm.notify(ID_ALERT, b.build())
    }

    private fun vibrate(pattern: LongArray) {
        try {
            getSystemService(Vibrator::class.java)
                ?.vibrate(VibrationEffect.createWaveform(pattern, -1))
        } catch (e: Exception) {
            // vibration is a bonus, never crash because of it
        }
    }
}
