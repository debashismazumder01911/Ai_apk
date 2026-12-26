package com.personalai.agent.calling

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.Settings
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * Production Android Native Calling Module for Personal AI Assistant.
 *
 * Security & Privacy guarantees:
 * - Contacts and CallLog are read ONLY on-device when runtime permissions are granted.
 * - Emergency numbers are blocked from automatic ACTION_CALL (routed to ACTION_DIAL only).
 * - Requires CALL_PHONE permission for ACTION_CALL; cleanly falls back to ACTION_DIAL.
 * - Compatible with Android 10 (API 29) through Android 15 (API 35) and MIUI/HyperOS.
 */
class CallingBridge(
    private val context: Context,
    messenger: BinaryMessenger
) : MethodChannel.MethodCallHandler, EventChannel.StreamHandler {

    companion object {
        const val METHOD_CHANNEL = "personal_ai_agent/smart_calling"
        const val EVENT_CHANNEL = "personal_ai_agent/call_state_events"

        private val EMERGENCY_FALLBACK_NUMBERS = setOf(
            "999", "112", "911", "100", "101", "102", "103", "104", "108",
            "109", "199", "333", "1098", "16263", "16430", "106", "105"
        )
    }

    private val methodChannel = MethodChannel(messenger, METHOD_CHANNEL)
    private val eventChannel = EventChannel(messenger, EVENT_CHANNEL)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val telephonyManager = context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager

    private var eventSink: EventChannel.EventSink? = null
    private var api31Callback: Any? = null
    @Suppress("DEPRECATION")
    private var legacyListener: PhoneStateListener? = null

    private var lastCallState: Int = TelephonyManager.CALL_STATE_IDLE
    private var callStartedAtMs: Long = 0L
    private var callConnectedAtMs: Long = 0L
    private var activeOutgoingNumber: String = ""
    private var activeOutgoingPending: Boolean = false

    init {
        methodChannel.setMethodCallHandler(this)
        eventChannel.setStreamHandler(this)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getPermissionsStatus" -> result.success(getPermissionsStatus())

            "isEmergencyNumber" -> {
                val raw = call.argument<String>("phoneNumber").orEmpty()
                val normalized = normalizePhoneNumber(raw)
                result.success(isEmergencyNumberInternal(normalized))
            }

            "fetchDeviceContacts" -> {
                if (!hasPermission(Manifest.permission.READ_CONTACTS)) {
                    result.error("PERMISSION_DENIED", "READ_CONTACTS permission is required.", null)
                    return
                }
                try {
                    result.success(queryContacts())
                } catch (e: SecurityException) {
                    result.error("PERMISSION_DENIED", e.localizedMessage, null)
                } catch (e: Exception) {
                    result.error("CONTACTS_ERROR", e.localizedMessage ?: "Failed to read contacts.", null)
                }
            }

            "fetchCallHistory" -> {
                if (!hasPermission(Manifest.permission.READ_CALL_LOG)) {
                    result.error("PERMISSION_DENIED", "READ_CALL_LOG permission is required.", null)
                    return
                }
                val limit = (call.argument<Int>("limit") ?: 40).coerceIn(1, 150)
                try {
                    result.success(queryCallLog(limit))
                } catch (e: SecurityException) {
                    result.error("PERMISSION_DENIED", e.localizedMessage, null)
                } catch (e: Exception) {
                    result.error("CALL_LOG_ERROR", e.localizedMessage ?: "Failed to read call history.", null)
                }
            }

            "getLastCalledNumber" -> {
                if (!hasPermission(Manifest.permission.READ_CALL_LOG)) {
                    result.success(null)
                    return
                }
                try {
                    val items = queryCallLog(1)
                    result.success(items.firstOrNull())
                } catch (_: Exception) {
                    result.success(null)
                }
            }

            "placeCall" -> {
                val rawNumber = call.argument<String>("phoneNumber").orEmpty()
                val useDialerOnly = call.argument<Boolean>("useDialerOnly") ?: false
                result.success(placeCallInternal(rawNumber, useDialerOnly))
            }

            "openDialer" -> {
                val rawNumber = call.argument<String>("phoneNumber").orEmpty()
                result.success(openDialerInternal(rawNumber))
            }

            "openAppSettings" -> {
                try {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", context.packageName, null)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    context.startActivity(intent)
                    result.success(true)
                } catch (_: Exception) {
                    result.success(false)
                }
            }

            else -> result.notImplemented()
        }
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        eventSink = events
        registerCallStateListener()
    }

    override fun onCancel(arguments: Any?) {
        unregisterCallStateListener()
        eventSink = null
    }

    fun dispose() {
        unregisterCallStateListener()
        eventSink = null
        methodChannel.setMethodCallHandler(null)
        eventChannel.setStreamHandler(null)
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun getPermissionsStatus(): Map<String, Boolean> {
        return mapOf(
            "callPhone" to hasPermission(Manifest.permission.CALL_PHONE),
            "readContacts" to hasPermission(Manifest.permission.READ_CONTACTS),
            "readPhoneState" to hasPermission(Manifest.permission.READ_PHONE_STATE),
            "readCallLog" to hasPermission(Manifest.permission.READ_CALL_LOG),
            "recordAudio" to hasPermission(Manifest.permission.RECORD_AUDIO)
        )
    }

    private fun normalizePhoneNumber(raw: String): String {
        val ascii = buildString(raw.length) {
            for (ch in raw.trim()) {
                if (ch in '\u09E6'..'\u09EF') {
                    append((ch.code - 0x09E6 + '0'.code).toChar())
                } else {
                    append(ch)
                }
            }
        }
        return ascii.replace(Regex("[^0-9+*#]"), "")
    }

    private fun isValidCallableNumber(clean: String): Boolean {
        if (clean.isEmpty()) return false
        val isUssd = clean.startsWith("*") && clean.endsWith("#") && clean.length >= 3
        if (isUssd) return true
        val digitsOnly = clean.replace(Regex("[^0-9]"), "")
        return digitsOnly.length in 3..15
    }

    private fun isEmergencyNumberInternal(clean: String): Boolean {
        val digits = clean.replace(Regex("[^0-9]"), "")
        if (digits.isEmpty()) return false
        if (EMERGENCY_FALLBACK_NUMBERS.contains(digits)) return true
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                telephonyManager.isEmergencyNumber(digits)
            } catch (_: Exception) {
                false
            }
        } else {
            false
        }
    }

    private fun placeCallInternal(rawNumber: String, useDialerOnly: Boolean): Map<String, Any?> {
        val clean = normalizePhoneNumber(rawNumber)
        if (!isValidCallableNumber(clean)) {
            return mapOf(
                "status" to "invalid_number",
                "number" to clean
            )
        }

        // Security rule: Never automatically dial emergency numbers via ACTION_CALL.
        if (isEmergencyNumberInternal(clean)) {
            val opened = openDialerInternal(clean)
            return mapOf(
                "status" to if (opened) "emergency_blocked" else "failed",
                "number" to clean,
                "emergencyBlocked" to true
            )
        }

        val uri = Uri.fromParts("tel", clean, null)

        if (useDialerOnly) {
            val opened = openDialerInternal(clean)
            return mapOf(
                "status" to if (opened) "opened_dialer" else "failed",
                "number" to clean
            )
        }

        if (!hasPermission(Manifest.permission.CALL_PHONE)) {
            return mapOf(
                "status" to "permission_required",
                "number" to clean
            )
        }

        return try {
            activeOutgoingNumber = clean
            activeOutgoingPending = true
            callStartedAtMs = System.currentTimeMillis()
            callConnectedAtMs = 0L

            val callIntent = Intent(Intent.ACTION_CALL, uri).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(callIntent)
            emitCallEvent(
                state = "dialing",
                number = clean,
                durationSeconds = 0
            )
            mapOf(
                "status" to "placed_direct",
                "number" to clean
            )
        } catch (_: SecurityException) {
            activeOutgoingPending = false
            val opened = openDialerInternal(clean)
            mapOf(
                "status" to if (opened) "opened_dialer" else "permission_required",
                "number" to clean
            )
        } catch (_: ActivityNotFoundException) {
            activeOutgoingPending = false
            emitCallEvent(state = "failed", number = clean, durationSeconds = 0)
            mapOf(
                "status" to "failed",
                "number" to clean
            )
        } catch (_: Exception) {
            activeOutgoingPending = false
            emitCallEvent(state = "failed", number = clean, durationSeconds = 0)
            mapOf(
                "status" to "failed",
                "number" to clean
            )
        }
    }

    private fun openDialerInternal(rawNumber: String): Boolean {
        val clean = normalizePhoneNumber(rawNumber)
        val uri = if (clean.isNotEmpty()) Uri.fromParts("tel", clean, null) else Uri.parse("tel:")
        return try {
            val intent = Intent(Intent.ACTION_DIAL, uri).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun queryContacts(): List<Map<String, Any>> {
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME_PRIMARY,
            ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.TYPE,
            ContactsContract.CommonDataKinds.Phone.LABEL,
            ContactsContract.CommonDataKinds.Phone.STARRED
        )

        val grouped = LinkedHashMap<String, MutableMap<String, Any>>()
        val seenNumbersPerContact = HashMap<String, MutableSet<String>>()

        val cursor: Cursor? = context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            projection,
            null,
            null,
            "${ContactsContract.CommonDataKinds.Phone.STARRED} DESC, ${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME_PRIMARY} COLLATE NOCASE ASC"
        )

        cursor?.use { c ->
            val idIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
            val nameIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME_PRIMARY)
            val numIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            val typeIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.TYPE)
            val labelIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.LABEL)
            val starIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.STARRED)

            while (c.moveToNext()) {
                val id = if (idIdx >= 0) c.getString(idIdx).orEmpty() else ""
                val name = if (nameIdx >= 0) c.getString(nameIdx)?.trim().orEmpty() else ""
                val rawPhone = if (numIdx >= 0) c.getString(numIdx)?.trim().orEmpty() else ""
                val cleanPhone = normalizePhoneNumber(rawPhone)
                if (id.isEmpty() || name.isEmpty() || cleanPhone.isEmpty()) continue

                val typeVal = if (typeIdx >= 0) c.getInt(typeIdx) else ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
                val customLabel = if (labelIdx >= 0) c.getString(labelIdx) else null
                val typeLabel = ContactsContract.CommonDataKinds.Phone.getTypeLabel(
                    context.resources,
                    typeVal,
                    customLabel
                )?.toString().orEmpty().ifEmpty { "Mobile" }
                val isStarred = starIdx >= 0 && c.getInt(starIdx) == 1

                val entry = grouped.getOrPut(id) {
                    mutableMapOf(
                        "id" to id,
                        "name" to name,
                        "isFavourite" to isStarred,
                        "phones" to mutableListOf<Map<String, String>>()
                    )
                }

                if (isStarred) {
                    entry["isFavourite"] = true
                }

                val dedupKey = cleanPhone.replace(Regex("[^0-9+]"), "")
                val seen = seenNumbersPerContact.getOrPut(id) { mutableSetOf() }
                if (seen.add(dedupKey)) {
                    @Suppress("UNCHECKED_CAST")
                    val phones = entry["phones"] as MutableList<Map<String, String>>
                    phones.add(
                        mapOf(
                            "number" to cleanPhone,
                            "label" to typeLabel
                        )
                    )
                }
            }
        }

        return grouped.values.toList()
    }

    @SuppressLint("MissingPermission")
    private fun queryCallLog(limit: Int): List<Map<String, Any>> {
        val projection = arrayOf(
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.NUMBER,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION
        )

        val entries = mutableListOf<Map<String, Any>>()
        val cursor: Cursor? = context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            "${CallLog.Calls.DATE} DESC"
        )

        cursor?.use { c ->
            val nameIdx = c.getColumnIndex(CallLog.Calls.CACHED_NAME)
            val numIdx = c.getColumnIndex(CallLog.Calls.NUMBER)
            val typeIdx = c.getColumnIndex(CallLog.Calls.TYPE)
            val dateIdx = c.getColumnIndex(CallLog.Calls.DATE)
            val durIdx = c.getColumnIndex(CallLog.Calls.DURATION)

            while (c.moveToNext() && entries.size < limit) {
                val number = if (numIdx >= 0) normalizePhoneNumber(c.getString(numIdx).orEmpty()) else ""
                if (number.isEmpty()) continue
                val cachedName = if (nameIdx >= 0) c.getString(nameIdx)?.trim().orEmpty() else ""
                val callTypeInt = if (typeIdx >= 0) c.getInt(typeIdx) else CallLog.Calls.INCOMING_TYPE
                val typeStr = when (callTypeInt) {
                    CallLog.Calls.INCOMING_TYPE -> "incoming"
                    CallLog.Calls.OUTGOING_TYPE -> "outgoing"
                    CallLog.Calls.MISSED_TYPE -> "missed"
                    CallLog.Calls.REJECTED_TYPE -> "rejected"
                    CallLog.Calls.BLOCKED_TYPE -> "blocked"
                    else -> "unknown"
                }
                val dateMillis = if (dateIdx >= 0) c.getLong(dateIdx) else 0L
                val durationSeconds = if (durIdx >= 0) c.getLong(durIdx) else 0L

                entries.add(
                    mapOf(
                        "name" to cachedName,
                        "number" to number,
                        "type" to typeStr,
                        "dateMillis" to dateMillis,
                        "durationSeconds" to durationSeconds
                    )
                )
            }
        }
        return entries
    }

    private fun registerCallStateListener() {
        if (!hasPermission(Manifest.permission.READ_PHONE_STATE)) {
            return
        }
        unregisterCallStateListener()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                registerApi31Callback()
            } else {
                registerLegacyListener()
            }
        } catch (_: SecurityException) {
            // Permission revoked mid-session; ignore safely.
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun registerApi31Callback() {
        val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
            override fun onCallStateChanged(state: Int) {
                handleCallStateChanged(state)
            }
        }
        api31Callback = cb
        telephonyManager.registerTelephonyCallback(context.mainExecutor, cb)
    }

    @Suppress("DEPRECATION")
    private fun registerLegacyListener() {
        val listener = object : PhoneStateListener() {
            @Deprecated("Deprecated in Java")
            override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                handleCallStateChanged(state)
            }
        }
        legacyListener = listener
        telephonyManager.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
    }

    private fun unregisterCallStateListener() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val cb = api31Callback as? TelephonyCallback
                if (cb != null) {
                    telephonyManager.unregisterTelephonyCallback(cb)
                }
                api31Callback = null
            }
            @Suppress("DEPRECATION")
            val listener = legacyListener
            if (listener != null) {
                @Suppress("DEPRECATION")
                telephonyManager.listen(listener, PhoneStateListener.LISTEN_NONE)
                legacyListener = null
            }
        } catch (_: Exception) {
            // Ignore cleanup errors
        }
    }

    private fun handleCallStateChanged(state: Int) {
        if (state == lastCallState) return
        val prevState = lastCallState
        lastCallState = state

        when (state) {
            TelephonyManager.CALL_STATE_RINGING -> {
                emitCallEvent(state = "ringing", number = activeOutgoingNumber, durationSeconds = 0)
            }

            TelephonyManager.CALL_STATE_OFFHOOK -> {
                callConnectedAtMs = System.currentTimeMillis()
                emitCallEvent(state = "offhook", number = activeOutgoingNumber, durationSeconds = 0)
            }

            TelephonyManager.CALL_STATE_IDLE -> {
                val endNow = System.currentTimeMillis()
                val durationSec = if (callConnectedAtMs > 0L) {
                    ((endNow - callConnectedAtMs) / 1000L).toInt().coerceAtLeast(0)
                } else {
                    0
                }
                val number = activeOutgoingNumber

                val resolvedEventState = if (prevState == TelephonyManager.CALL_STATE_OFFHOOK && activeOutgoingPending) {
                    resolvePostCallOutcome(number, durationSec)
                } else if (activeOutgoingPending && prevState == TelephonyManager.CALL_STATE_IDLE) {
                    "failed"
                } else {
                    "ended"
                }

                activeOutgoingPending = false
                activeOutgoingNumber = ""
                callConnectedAtMs = 0L
                callStartedAtMs = 0L

                emitCallEvent(
                    state = resolvedEventState,
                    number = number,
                    durationSeconds = durationSec
                )
            }
        }
    }

    private fun resolvePostCallOutcome(number: String, elapsedSec: Int): String {
        // Inspect the latest CallLog entry briefly if READ_CALL_LOG is granted
        // to detect rejected/missed/busy vs completed calls accurately.
        if (hasPermission(Manifest.permission.READ_CALL_LOG)) {
            try {
                val latest = queryCallLog(1).firstOrNull()
                if (latest != null) {
                    val logType = latest["type"]?.toString().orEmpty()
                    val logDuration = (latest["durationSeconds"] as? Long)?.toInt() ?: 0
                    val logDate = (latest["dateMillis"] as? Long) ?: 0L
                    val isRecent = (System.currentTimeMillis() - logDate) < 30_000L
                    if (isRecent) {
                        if (logType == "rejected") return "busy"
                        if (logType == "outgoing" && logDuration == 0 && elapsedSec < 6) {
                            return "failed"
                        }
                        if (logType == "outgoing" && logDuration > 0) {
                            return "ended"
                        }
                    }
                }
            } catch (_: Exception) {
                // Fall back to duration heuristic below
            }
        }
        return if (elapsedSec in 0..3 && callStartedAtMs > 0L) "failed" else "ended"
    }

    private fun emitCallEvent(state: String, number: String, durationSeconds: Int) {
        mainHandler.post {
            eventSink?.success(
                mapOf(
                    "state" to state,
                    "number" to number,
                    "durationSeconds" to durationSeconds,
                    "timestamp" to System.currentTimeMillis()
                )
            )
        }
    }
}
