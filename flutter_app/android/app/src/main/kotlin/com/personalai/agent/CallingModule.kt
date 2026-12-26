package com.personalai.agent

import android.Manifest
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.provider.ContactsContract
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

class CallingModule(private val ctx: Context) {

    private var methodChannel: MethodChannel? = null
    private var eventChannel: EventChannel? = null
    private var sink: EventChannel.EventSink? = null
    private var legacyListener: PhoneStateListener? = null
    private var modernCallback: TelephonyCallback? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val tm get() = ctx.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager

    private val emergency = setOf("999", "112", "911", "100", "101", "102", "199", "998", "333")

    private fun granted(p: String) =
        ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

    fun register(m: BinaryMessenger) {
        methodChannel = MethodChannel(m, "ai_agent/calling").also { ch ->
            ch.setMethodCallHandler { call, res ->
                try {
                    when (call.method) {
                        "searchContacts" -> res.success(searchContacts(call.argument<String>("query") ?: "", false))
                        "favorites" -> res.success(searchContacts("", true))
                        "recentCalls" -> res.success(recentCalls(call.argument<Int>("limit") ?: 30))
                        "lastDialed" -> res.success(lastDialed())
                        "lastCallInfo" -> res.success(recentCalls(1).firstOrNull())
                        "isEmergency" -> res.success(isEmergency(call.argument<String>("number") ?: ""))
                        "placeCall" -> res.success(
                            placeCall(call.argument<String>("number") ?: "", call.argument<Boolean>("direct") ?: true)
                        )
                        else -> res.notImplemented()
                    }
                } catch (e: SecurityException) {
                    res.error("PERMISSION", e.message, null)
                } catch (e: Exception) {
                    res.error("ERROR", e.message, null)
                }
            }
        }
        eventChannel = EventChannel(m, "ai_agent/call_state").also { ch ->
            ch.setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(args: Any?, events: EventChannel.EventSink?) {
                    sink = events
                    startStateListening()
                }
                override fun onCancel(args: Any?) {
                    stopStateListening()
                    sink = null
                }
            })
        }
    }

    fun dispose() {
        stopStateListening()
        sink = null
        methodChannel?.setMethodCallHandler(null)
        eventChannel?.setStreamHandler(null)
        methodChannel = null
        eventChannel = null
    }

    // ---------- Contacts ----------
    private fun searchContacts(query: String, onlyStarred: Boolean): List<Map<String, Any?>> {
        if (!granted(Manifest.permission.READ_CONTACTS)) throw SecurityException("READ_CONTACTS not granted")
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val proj = arrayOf(
            ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.STARRED
        )
        val where = mutableListOf<String>()
        val args = mutableListOf<String>()
        if (query.isNotBlank()) {
            where += "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?"
            args += "%$query%"
        }
        if (onlyStarred) where += "${ContactsContract.CommonDataKinds.Phone.STARRED} = 1"
        val grouped = LinkedHashMap<Long, MutableMap<String, Any?>>()
        ctx.contentResolver.query(
            uri,
            proj,
            if (where.isEmpty()) null else where.joinToString(" AND "),
            if (args.isEmpty()) null else args.toTypedArray(),
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} COLLATE LOCALIZED ASC"
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                val name = c.getString(1) ?: ""
                val num = c.getString(2) ?: continue
                val e = grouped.getOrPut(id) {
                    mutableMapOf(
                        "id" to id.toString(),
                        "name" to name,
                        "starred" to (c.getInt(3) == 1),
                        "numbers" to mutableListOf<String>()
                    )
                }
                @Suppress("UNCHECKED_CAST")
                val list = e["numbers"] as MutableList<String>
                val tail = num.filter(Char::isDigit).takeLast(10)
                if (list.none { it.filter(Char::isDigit).takeLast(10) == tail }) {
                    list.add(num)
                }
            }
        }
        return grouped.values.take(200)
    }

    // ---------- Call log ----------
    private fun recentCalls(limit: Int): List<Map<String, Any?>> {
        if (!granted(Manifest.permission.READ_CALL_LOG)) throw SecurityException("READ_CALL_LOG not granted")
        val safeLimit = limit.coerceIn(1, 200)
        val out = mutableListOf<Map<String, Any?>>()
        val proj = arrayOf(
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION
        )

        val cursor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val q = Bundle().apply {
                putInt(ContentResolver.QUERY_ARG_LIMIT, safeLimit)
                putStringArray(ContentResolver.QUERY_ARG_SORT_COLUMNS, arrayOf(CallLog.Calls.DATE))
                putInt(ContentResolver.QUERY_ARG_SORT_DIRECTION, ContentResolver.QUERY_SORT_DIRECTION_DESCENDING)
            }
            ctx.contentResolver.query(CallLog.Calls.CONTENT_URI, proj, q, null)
        } else {
            ctx.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                proj,
                null,
                null,
                "${CallLog.Calls.DATE} DESC"
            )
        }

        cursor?.use { c ->
            while (c.moveToNext() && out.size < safeLimit) {
                out.add(
                    mapOf(
                        "number" to (c.getString(0) ?: ""),
                        "name" to (c.getString(1) ?: ""),
                        "type" to c.getInt(2),
                        "date" to c.getLong(3),
                        "duration" to c.getLong(4)
                    )
                )
            }
        }
        return out
    }

    private fun lastDialed(): Map<String, Any?>? {
        if (!granted(Manifest.permission.READ_CALL_LOG)) throw SecurityException("READ_CALL_LOG not granted")
        return recentCalls(100).firstOrNull { it["type"] == CallLog.Calls.OUTGOING_TYPE }
    }

    // ---------- Calling ----------
    private fun digits(n: String) = n.filter { it.isDigit() }

    private fun isEmergency(number: String): Boolean {
        val d = digits(number)
        if (d in emergency) return true
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tm.isEmergencyNumber(number) else false
        } catch (e: Exception) {
            false
        }
    }

    /** returns "direct" | "dialer" | "blocked_emergency_dialer" */
    private fun placeCall(number: String, direct: Boolean): String {
        require(number.isNotBlank()) { "empty number" }
        val uri = Uri.fromParts("tel", number, null)
        val emerg = isEmergency(number)
        val canDirect = direct && !emerg && granted(Manifest.permission.CALL_PHONE)
        val intent = Intent(if (canDirect) Intent.ACTION_CALL else Intent.ACTION_DIAL, uri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
        return when {
            canDirect -> "direct"
            emerg -> "blocked_emergency_dialer"
            else -> "dialer"
        }
    }

    // ---------- Call state ----------
    private fun stateName(state: Int) = when (state) {
        TelephonyManager.CALL_STATE_RINGING -> "ringing"
        TelephonyManager.CALL_STATE_OFFHOOK -> "offhook"
        else -> "idle"
    }

    private fun emitState(state: Int) {
        val value = stateName(state)
        mainHandler.post { sink?.success(value) }
    }

    private fun startStateListening() {
        if (!granted(Manifest.permission.READ_PHONE_STATE)) {
            mainHandler.post { sink?.error("PERMISSION", "READ_PHONE_STATE not granted", null) }
            return
        }
        stopStateListening()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                    override fun onCallStateChanged(state: Int) {
                        emitState(state)
                    }
                }
                modernCallback = cb
                tm.registerTelephonyCallback(ctx.mainExecutor, cb)
            } else {
                @Suppress("DEPRECATION")
                val l = object : PhoneStateListener() {
                    @Deprecated("legacy")
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        emitState(state)
                    }
                }
                legacyListener = l
                @Suppress("DEPRECATION")
                tm.listen(l, PhoneStateListener.LISTEN_CALL_STATE)
            }
        } catch (e: SecurityException) {
            mainHandler.post { sink?.error("PERMISSION", e.message, null) }
        }
    }

    private fun stopStateListening() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                modernCallback?.let { tm.unregisterTelephonyCallback(it) }
                modernCallback = null
            } else {
                @Suppress("DEPRECATION")
                legacyListener?.let { tm.listen(it, PhoneStateListener.LISTEN_NONE) }
                legacyListener = null
            }
        } catch (_: Exception) {
            // ignore cleanup errors
        }
    }
}
