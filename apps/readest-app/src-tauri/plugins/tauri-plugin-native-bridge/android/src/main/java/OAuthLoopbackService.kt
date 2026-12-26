package com.readest.native_bridge

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Short-lived foreground service held only while an OAuth Custom Tab is open.
 *
 * On Android 14+ / Samsung One UI, covering Readest with a Custom Tab hosted by
 * another browser UID demotes Readest to `procState=LAST` (`oom=900`), causing
 * the kernel eBPF `APP_BACKGROUND` firewall to silently drop TCP packets from
 * the browser to Readest's `127.0.0.1` OAuth loopback listener. Holding a
 * `shortService` FGS keeps Readest in `procState=FGS` (`blocked=NONE`) until
 * the callback returns or the user resumes Readest.
 */
class OAuthLoopbackService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val autoStop = Runnable { stopSelf() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = true
        ensureChannel()
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Readest")
            .setContentText("Completing sign-in…")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
        } else {
            0
        }
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to enter foreground for OAuth loopback: ${e.message}")
            running = false
            stopSelf()
            return START_NOT_STICKY
        }
        handler.removeCallbacks(autoStop)
        // Stay comfortably below Android's 3-minute shortService ceiling.
        handler.postDelayed(autoStop, MAX_DURATION_MS)
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacks(autoStop)
        running = false
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Sign-in",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }
        manager.createNotificationChannel(channel)
    }

    companion object {
        private const val TAG = "OAuthLoopbackService"
        private const val CHANNEL_ID = "readest_oauth_loopback"
        private const val NOTIFICATION_ID = 49102
        private const val MAX_DURATION_MS = 170_000L

        @Volatile
        private var running = false

        fun start(context: Context) {
            val appContext = context.applicationContext
            val intent = Intent(appContext, OAuthLoopbackService::class.java)
            try {
                ContextCompat.startForegroundService(appContext, intent)
            } catch (e: Exception) {
                Log.w(TAG, "Unable to start OAuthLoopbackService: ${e.message}")
            }
        }

        fun stop(context: Context) {
            if (!running) return
            val appContext = context.applicationContext
            try {
                appContext.stopService(Intent(appContext, OAuthLoopbackService::class.java))
            } catch (_: Exception) {
                // Ignore if already stopped.
            }
        }
    }
}
