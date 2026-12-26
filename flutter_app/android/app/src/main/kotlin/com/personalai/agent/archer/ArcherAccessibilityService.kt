package com.personalai.agent.archer

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Archer AI-style AccessibilityService for hands-free Android screen control.
 *
 * Runs strictly on-device and executes actions ONLY when explicitly invoked by
 * the user's voice or text command via MainActivity's MethodChannel.
 */
class ArcherAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: ArcherAccessibilityService? = null
            private set

        fun isEnabled(): Boolean = instance != null
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // On-demand screen inspection only; no background logging or upload.
    }

    override fun onInterrupt() {
        // Required override.
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    fun performSystemAction(actionName: String): Boolean {
        val action = when (actionName.trim().lowercase()) {
            "home" -> GLOBAL_ACTION_HOME
            "back" -> GLOBAL_ACTION_BACK
            "recents", "recent" -> GLOBAL_ACTION_RECENTS
            "notifications", "notification_shade" -> GLOBAL_ACTION_NOTIFICATIONS
            "quick_settings" -> GLOBAL_ACTION_QUICK_SETTINGS
            "power_dialog" -> GLOBAL_ACTION_POWER_DIALOG
            "lock", "lock_screen" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    GLOBAL_ACTION_LOCK_SCREEN
                } else {
                    return false
                }
            }
            "screenshot" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    GLOBAL_ACTION_TAKE_SCREENSHOT
                } else {
                    return false
                }
            }
            else -> return false
        }
        return performGlobalAction(action)
    }

    fun getScreenElements(maxItems: Int = 35): List<Map<String, Any>> {
        val root = rootInActiveWindow ?: return emptyList()
        val items = mutableListOf<Map<String, Any>>()
        val seen = HashSet<String>()
        val safeMax = maxItems.coerceIn(5, 80)

        fun visit(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || items.size >= safeMax || depth > 18) return
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val label = if (text.isNotEmpty()) text else desc

            if (label.isNotEmpty()) {
                val rect = Rect()
                node.getBoundsInScreen(rect)
                val key = "${label.lowercase()}|${node.isClickable}|${node.isEditable}"
                if (rect.width() > 0 && rect.height() > 0 && seen.add(key)) {
                    items.add(
                        mapOf(
                            "text" to label.take(120),
                            "clickable" to node.isClickable,
                            "editable" to node.isEditable,
                            "scrollable" to node.isScrollable,
                            "className" to (node.className?.toString()?.substringAfterLast('.') ?: "")
                        )
                    )
                }
            }

            for (i in 0 until node.childCount) {
                val child = node.getChild(i)
                visit(child, depth + 1)
            }
        }

        visit(root, 0)
        return items
    }

    fun tapByText(target: String): Boolean {
        val needle = target.trim().lowercase()
        if (needle.isEmpty()) return false
        val root = rootInActiveWindow ?: return false

        val directMatches = mutableListOf<AccessibilityNodeInfo>()
        fun search(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 20) return
            val text = node.text?.toString()?.trim()?.lowercase().orEmpty()
            val desc = node.contentDescription?.toString()?.trim()?.lowercase().orEmpty()
            val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                node.hintText?.toString()?.trim()?.lowercase().orEmpty()
            } else {
                ""
            }
            if (text == needle || desc == needle || text.contains(needle) || desc.contains(needle) || hint.contains(needle)) {
                directMatches.add(node)
            }
            for (i in 0 until node.childCount) {
                search(node.getChild(i), depth + 1)
            }
        }

        search(root, 0)
        // Prefer exact match first, then partial.
        val ordered = directMatches.sortedBy { node ->
            val t = node.text?.toString()?.trim()?.lowercase().orEmpty()
            val d = node.contentDescription?.toString()?.trim()?.lowercase().orEmpty()
            if (t == needle || d == needle) 0 else 1
        }

        for (match in ordered) {
            var current: AccessibilityNodeInfo? = match
            var hops = 0
            while (current != null && hops < 6) {
                if (current.isClickable) {
                    if (current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        return true
                    }
                }
                current = current.parent
                hops++
            }
            // Fallback: tap center coordinate via gesture if API 24+
            val rect = Rect()
            match.getBoundsInScreen(rect)
            if (rect.width() > 0 && rect.height() > 0) {
                if (tapCoordinates(rect.exactCenterX(), rect.exactCenterY())) {
                    return true
                }
            }
        }
        return false
    }

    fun scrollScreen(direction: String): Boolean {
        val norm = direction.trim().lowercase()
        val forward = norm == "down" || norm == "next" || norm == "right"
        val root = rootInActiveWindow ?: return false

        fun findScrollable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
            if (node == null || depth > 18) return null
            if (node.isScrollable) return node
            for (i in 0 until node.childCount) {
                val found = findScrollable(node.getChild(i), depth + 1)
                if (found != null) return found
            }
            return null
        }

        val scrollable = findScrollable(root, 0)
        if (scrollable != null) {
            val action = if (forward) {
                AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            } else {
                AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            }
            if (scrollable.performAction(action)) return true
        }

        // Gesture swipe fallback for non-standard scrollable layouts
        val dm = resources.displayMetrics
        val cx = dm.widthPixels / 2f
        val startY = if (forward) dm.heightPixels * 0.72f else dm.heightPixels * 0.30f
        val endY = if (forward) dm.heightPixels * 0.28f else dm.heightPixels * 0.74f
        return swipe(cx, startY, cx, endY, 320L)
    }

    fun inputText(text: String, targetHint: String = ""): Boolean {
        val root = rootInActiveWindow ?: return false
        var targetNode: AccessibilityNodeInfo? = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)

        if (targetNode == null || !targetNode.isEditable) {
            val needle = targetHint.trim().lowercase()
            fun findEditable(node: AccessibilityNodeInfo?, depth: Int): AccessibilityNodeInfo? {
                if (node == null || depth > 18) return null
                if (node.isEditable) {
                    if (needle.isEmpty()) return node
                    val t = node.text?.toString()?.lowercase().orEmpty()
                    val d = node.contentDescription?.toString()?.lowercase().orEmpty()
                    val h = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        node.hintText?.toString()?.lowercase().orEmpty()
                    } else {
                        ""
                    }
                    if (t.contains(needle) || d.contains(needle) || h.contains(needle)) {
                        return node
                    }
                }
                for (i in 0 until node.childCount) {
                    val found = findEditable(node.getChild(i), depth + 1)
                    if (found != null) return found
                }
                return null
            }
            targetNode = findEditable(root, 0)
        }

        val node = targetNode ?: return false
        node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    /**
     * Automates sending a WhatsApp message step-by-step just like Archer AI:
     * 1. Opens WhatsApp
     * 2. Taps the search button
     * 3. Types the contact name
     * 4. Taps the matching chat row
     * 5. Types the message into the composer
     * 6. Taps Send (when autoSend == true)
     */
    fun sendWhatsAppMessageAutomated(
        contactName: String,
        message: String,
        autoSend: Boolean,
        onComplete: (Boolean, String) -> Unit
    ) {
        val cleanContact = contactName.trim()
        val cleanMessage = message.trim()
        if (cleanContact.isEmpty() || cleanMessage.isEmpty()) {
            onComplete(false, "missing_input")
            return
        }

        val waPkg = listOf("com.whatsapp", "com.whatsapp.w4b").firstOrNull { pkg ->
            packageManager.getLaunchIntentForPackage(pkg) != null
        }
        if (waPkg == null) {
            onComplete(false, "whatsapp_not_installed")
            return
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(waPkg)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        if (launchIntent == null) {
            onComplete(false, "launch_failed")
            return
        }

        val handler = Handler(Looper.getMainLooper())
        try {
            startActivity(launchIntent)
        } catch (_: Exception) {
            onComplete(false, "launch_failed")
            return
        }

        // Step 2: Tap Search bar / icon inside WhatsApp
        handler.postDelayed({
            val tappedSearch = tapByText("Search") ||
                tapByText("Ask Meta AI or Search") ||
                tapByText("খুঁজুন") ||
                tapByViewIdSuffix("menuitem_search") ||
                tapByViewIdSuffix("my_search_bar") ||
                tapByViewIdSuffix("search_bar_inner_layout")

            // Step 3: Enter contact name into search field
            handler.postDelayed({
                val typedContact = inputText(cleanContact, "search") ||
                    inputText(cleanContact, "খুঁজুন") ||
                    inputText(cleanContact, "")

                if (!typedContact && !tappedSearch) {
                    onComplete(false, "search_failed")
                    return@postDelayed
                }

                // Step 4: Tap the matching contact/chat row (prefer row below search input)
                handler.postDelayed({
                    val openedChat = tapChatResultByName(cleanContact)
                    if (!openedChat) {
                        onComplete(false, "contact_not_found")
                        return@postDelayed
                    }

                    // Step 5: Type message into WhatsApp composer
                    handler.postDelayed({
                        val typedMsg = inputText(cleanMessage, "message") ||
                            inputText(cleanMessage, "বার্তা") ||
                            inputText(cleanMessage, "")
                        if (!typedMsg) {
                            onComplete(false, "message_box_not_found")
                            return@postDelayed
                        }

                        if (!autoSend) {
                            onComplete(true, "draft_ready")
                            return@postDelayed
                        }

                        // Step 6: Tap Send button
                        handler.postDelayed({
                            val sent = tapByViewIdSuffix("send") ||
                                tapByText("Send") ||
                                tapByText("পাঠান")
                            if (sent) {
                                onComplete(true, "sent")
                            } else {
                                onComplete(false, "send_button_not_found")
                            }
                        }, 650L)
                    }, 950L)
                }, 1150L)
            }, 650L)
        }, 1250L)
    }

    private fun tapByViewIdSuffix(suffix: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val needle = suffix.lowercase()
        var found: AccessibilityNodeInfo? = null
        fun search(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || found != null || depth > 22) return
            val id = node.viewIdResourceName?.lowercase().orEmpty()
            if (id.endsWith(needle) || id.contains(":id/$needle")) {
                found = node
                return
            }
            for (i in 0 until node.childCount) {
                search(node.getChild(i), depth + 1)
            }
        }
        search(root, 0)
        var cur = found
        var hops = 0
        while (cur != null && hops < 5) {
            if (cur.isClickable && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true
            }
            cur = cur.parent
            hops++
        }
        val target = found ?: return false
        val rect = Rect()
        target.getBoundsInScreen(rect)
        return rect.width() > 0 && rect.height() > 0 && tapCoordinates(rect.exactCenterX(), rect.exactCenterY())
    }

    private fun tapChatResultByName(contactName: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val needle = contactName.trim().lowercase()
        val matches = mutableListOf<AccessibilityNodeInfo>()

        fun search(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 22) return
            // Skip editable search input box so we don't tap our own query text
            if (!node.isEditable) {
                val text = node.text?.toString()?.trim()?.lowercase().orEmpty()
                val desc = node.contentDescription?.toString()?.trim()?.lowercase().orEmpty()
                if (text.contains(needle) || desc.contains(needle)) {
                    matches.add(node)
                }
            }
            for (i in 0 until node.childCount) {
                search(node.getChild(i), depth + 1)
            }
        }
        search(root, 0)

        val ordered = matches.sortedBy { node ->
            val t = node.text?.toString()?.trim()?.lowercase().orEmpty()
            val rect = Rect()
            node.getBoundsInScreen(rect)
            val exactPenalty = if (t == needle) 0 else 1000
            exactPenalty + rect.top
        }

        for (match in ordered) {
            var cur: AccessibilityNodeInfo? = match
            var hops = 0
            while (cur != null && hops < 6) {
                if (cur.isClickable && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return true
                }
                cur = cur.parent
                hops++
            }
            val rect = Rect()
            match.getBoundsInScreen(rect)
            if (rect.width() > 0 && rect.height() > 0 && tapCoordinates(rect.exactCenterX(), rect.exactCenterY())) {
                return true
            }
        }
        return false
    }

    private fun tapCoordinates(x: Float, y: Float): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 60L)
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    private fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long): Boolean {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs)
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }
}
