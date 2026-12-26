package com.personalai.agent.archer

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.ArrayDeque

/**
 * On-device NotificationListenerService for Archer AI voice readout.
 * Keeps only the most recent notifications in memory (never transmitted off-device).
 */
class ArcherNotificationListener : NotificationListenerService() {

    companion object {
        private const val MAX_ITEMS = 25
        private val recentItems = ArrayDeque<Map<String, Any>>()

        @Volatile
        var isConnected: Boolean = false
            private set

        @Synchronized
        fun getRecent(limit: Int = 10): List<Map<String, Any>> {
            val safe = limit.coerceIn(1, MAX_ITEMS)
            return recentItems.toList().take(safe)
        }

        @Synchronized
        fun clearAll() {
            recentItems.clear()
        }

        @Synchronized
        private fun push(item: Map<String, Any>) {
            recentItems.addFirst(item)
            while (recentItems.size > MAX_ITEMS) {
                recentItems.removeLast()
            }
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        isConnected = true
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        isConnected = false
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        sbn ?: return
        if (sbn.packageName == packageName) return
        if (sbn.isOngoing) return

        val extras = sbn.notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val body = if (bigText.isNotEmpty()) bigText else text
        if (title.isEmpty() && body.isEmpty()) return

        val appLabel = try {
            val ai = packageManager.getApplicationInfo(sbn.packageName, 0)
            packageManager.getApplicationLabel(ai).toString()
        } catch (_: Exception) {
            sbn.packageName
        }

        push(
            mapOf(
                "packageName" to sbn.packageName,
                "appName" to appLabel,
                "title" to title.take(120),
                "body" to body.take(280),
                "timestamp" to sbn.postTime
            )
        )
    }
}
