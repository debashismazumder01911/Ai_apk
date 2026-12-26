package com.personalai.agent

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.content.ContextCompat
import com.personalai.agent.archer.ArcherAccessibilityService
import com.personalai.agent.archer.ArcherNotificationListener
import com.personalai.agent.archer.ArcherReminderReceiver
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val channelName = "personal_ai_agent/device_control"
    private var callingModule: CallingModule? = null
    private var isTorchOn: Boolean = false

    private val knownPackages = mapOf(
        "whatsapp" to "com.whatsapp",
        "হোয়াটসঅ্যাপ" to "com.whatsapp",
        "whatsapp business" to "com.whatsapp.w4b",
        "হোয়াটসঅ্যাপ বিজনেস" to "com.whatsapp.w4b",
        "miui launcher" to "com.miui.home",
        "miui home" to "com.miui.home",
        "youtube" to "com.google.android.youtube",
        "ইউটিউব" to "com.google.android.youtube",
        "facebook" to "com.facebook.katana",
        "ফেসবুক" to "com.facebook.katana",
        "instagram" to "com.instagram.android",
        "ইনস্টাগ্রাম" to "com.instagram.android",
        "messenger" to "com.facebook.orca",
        "মেসেঞ্জার" to "com.facebook.orca",
        "telegram" to "org.telegram.messenger",
        "টেলিগ্রাম" to "org.telegram.messenger",
        "imo" to "com.imo.android.imoim",
        "ইমো" to "com.imo.android.imoim",
        "tiktok" to "com.zhiliaoapp.musically",
        "টিকটক" to "com.zhiliaoapp.musically",
        "spotify" to "com.spotify.music",
        "স্পটিফাই" to "com.spotify.music",
        "gmail" to "com.google.android.gm",
        "জিমেইল" to "com.google.android.gm",
        "maps" to "com.google.android.apps.maps",
        "ম্যাপস" to "com.google.android.apps.maps",
        "play store" to "com.android.vending",
        "প্লে স্টোর" to "com.android.vending",
        "প্লেস্টোর" to "com.android.vending",
        "playstore" to "com.android.vending",
        "টীকটক" to "com.zhiliaoapp.musically",
        "chrome" to "com.android.chrome",
        "ক্রোম" to "com.android.chrome",
        "bkash" to "com.bKash.customerapp",
        "বিকাশ" to "com.bKash.customerapp",
        "nagad" to "com.konasl.nagad",
        "নগদ" to "com.konasl.nagad",
        "camera" to "com.android.camera",
        "ক্যামেরা" to "com.android.camera",
        "calculator" to "com.google.android.calculator",
        "ক্যালকুলেটর" to "com.google.android.calculator",
        "clock" to "com.google.android.deskclock",
        "ঘড়ি" to "com.google.android.deskclock",
        "dialer" to "com.google.android.dialer",
        "ডায়ালার" to "com.google.android.dialer",
        "phone" to "com.google.android.dialer",
        "ফোন" to "com.google.android.dialer"
    )

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        callingModule = CallingModule(applicationContext).also {
            it.register(flutterEngine.dartExecutor.binaryMessenger)
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "goToMobileHomeScreen" -> {
                    val intent = Intent(Intent.ACTION_MAIN).apply {
                        addCategory(Intent.CATEGORY_HOME)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    startActivity(intent)
                    result.success(true)
                }

                "openMobileApp" -> {
                    val appName = call.argument<String>("appName")?.trim().orEmpty()
                    val explicitPkg = call.argument<String>("packageName")?.trim().orEmpty()
                    val launched = launchInstalledApp(appName, explicitPkg)
                    result.success(launched)
                }

                "listInstalledApps" -> {
                    val pm = applicationContext.packageManager
                    val mainIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                    val resolved = pm.queryIntentActivities(mainIntent, 0)
                    val apps = resolved.mapNotNull { info ->
                        val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                        val label = info.loadLabel(pm)?.toString() ?: pkg
                        mapOf("name" to label, "packageName" to pkg)
                    }.distinctBy { it["packageName"] }
                    result.success(apps)
                }

                "openAppPermissionsSettings" -> {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    startActivity(intent)
                    result.success(true)
                }

                "adjustMediaVolume" -> {
                    val action = call.argument<String>("action")?.trim().orEmpty()
                    val level = call.argument<Int>("level")
                    val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                    when (action) {
                        "volume_up" -> audioManager.adjustStreamVolume(
                            AudioManager.STREAM_MUSIC,
                            AudioManager.ADJUST_RAISE,
                            AudioManager.FLAG_SHOW_UI
                        )
                        "volume_down" -> audioManager.adjustStreamVolume(
                            AudioManager.STREAM_MUSIC,
                            AudioManager.ADJUST_LOWER,
                            AudioManager.FLAG_SHOW_UI
                        )
                        "mute" -> audioManager.adjustStreamVolume(
                            AudioManager.STREAM_MUSIC,
                            AudioManager.ADJUST_MUTE,
                            AudioManager.FLAG_SHOW_UI
                        )
                        "unmute" -> audioManager.adjustStreamVolume(
                            AudioManager.STREAM_MUSIC,
                            AudioManager.ADJUST_UNMUTE,
                            AudioManager.FLAG_SHOW_UI
                        )
                        "set_volume" -> if (level != null) {
                            val clampedPct = level.coerceIn(0, 100)
                            val targetIndex = ((clampedPct / 100.0) * maxVol).toInt().coerceIn(0, maxVol)
                            audioManager.setStreamVolume(
                                AudioManager.STREAM_MUSIC,
                                targetIndex,
                                AudioManager.FLAG_SHOW_UI
                            )
                        }
                    }
                    val currentVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                    val currentPct = if (maxVol > 0) ((currentVol * 100.0) / maxVol).toInt() else 0
                    result.success(currentPct)
                }

                "controlMediaPlayback" -> {
                    val command = call.argument<String>("command")?.trim().orEmpty()
                    val keyCode = when (command) {
                        "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
                        "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
                        "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
                        "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
                        else -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                    }
                    val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    audioManager.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
                    audioManager.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
                    result.success(true)
                }

                "openPhoneDialer" -> {
                    val rawNumber = call.argument<String>("phoneNumber")?.trim().orEmpty()
                    val directCall = call.argument<Boolean>("directCall") ?: false
                    val asciiNumber = buildString(rawNumber.length) {
                        for (ch in rawNumber) {
                            if (ch in '\u09E6'..'\u09EF') {
                                append((ch.code - 0x09E6 + '0'.code).toChar())
                            } else {
                                append(ch)
                            }
                        }
                    }
                    val clean = asciiNumber.replace(Regex("[^0-9+*#]"), "")
                    val uri = if (clean.isNotEmpty()) {
                        Uri.fromParts("tel", clean, null)
                    } else {
                        Uri.parse("tel:")
                    }
                    val hasCallPerm = ContextCompat.checkSelfPermission(
                        this,
                        Manifest.permission.CALL_PHONE
                    ) == PackageManager.PERMISSION_GRANTED
                    val wantDirectCall = directCall && clean.isNotEmpty() && hasCallPerm
                    try {
                        val intent = Intent(
                            if (wantDirectCall) Intent.ACTION_CALL else Intent.ACTION_DIAL,
                            uri
                        ).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK
                        }
                        startActivity(intent)
                        result.success(true)
                    } catch (e: SecurityException) {
                        val fallbackIntent = Intent(Intent.ACTION_DIAL, uri).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK
                        }
                        startActivity(fallbackIntent)
                        result.success(true)
                    }
                }

                "openWhatsAppCall" -> {
                    val rawNumber = call.argument<String>("phoneNumber")?.trim().orEmpty()
                    val asciiNumber = buildString(rawNumber.length) {
                        for (ch in rawNumber) {
                            if (ch in '\u09E6'..'\u09EF') {
                                append((ch.code - 0x09E6 + '0'.code).toChar())
                            } else {
                                append(ch)
                            }
                        }
                    }
                    var digits = asciiNumber.replace(Regex("[^0-9]"), "")
                    if (digits.startsWith("00") && digits.length > 10) {
                        digits = digits.substring(2)
                    }
                    if (digits.startsWith("0") && digits.length == 11) {
                        digits = "88$digits"
                    }

                    val pm = applicationContext.packageManager
                    val waPackages = listOf("com.whatsapp", "com.whatsapp.w4b")
                    val installedWaPkg = waPackages.firstOrNull { pkg ->
                        pm.getLaunchIntentForPackage(pkg) != null
                    }

                    if (installedWaPkg == null) {
                        result.success(false)
                        return@setMethodCallHandler
                    }

                    if (digits.length >= 8) {
                        val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse("whatsapp://send?phone=$digits")).apply {
                            setPackage(installedWaPkg)
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                        }
                        if (waIntent.resolveActivity(pm) != null) {
                            startActivity(waIntent)
                            result.success(true)
                            return@setMethodCallHandler
                        }
                    }

                    // Launch the exact same MAIN/LAUNCHER icon activity MIUI Launcher opens
                    val launcherIntent = pm.getLaunchIntentForPackage(installedWaPkg)
                    if (launcherIntent != null) {
                        launcherIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                        startActivity(launcherIntent)
                        result.success(true)
                    } else {
                        result.success(false)
                    }
                }

                "setFlashlight" -> {
                    val enabled = call.argument<Boolean>("enabled") ?: !isTorchOn
                    val ok = toggleFlashlight(enabled)
                    result.success(mapOf("ok" to ok, "enabled" to isTorchOn))
                }

                "openSystemSettings" -> {
                    val target = call.argument<String>("target")?.trim()?.lowercase().orEmpty()
                    result.success(openSystemSettingsPanel(target))
                }

                "openExternalUrl" -> {
                    val url = call.argument<String>("url")?.trim().orEmpty()
                    result.success(openExternalUrlInternal(url))
                }

                "scheduleExactReminder" -> {
                    val id = call.argument<Int>("id") ?: (System.currentTimeMillis() and 0x7FFFFFFF).toInt()
                    val title = call.argument<String>("title")?.trim().orEmpty()
                    val body = call.argument<String>("body")?.trim().orEmpty()
                    val triggerAtMs = call.argument<Number>("triggerAtMs")?.toLong() ?: 0L
                    result.success(scheduleExactReminderInternal(id, title, body, triggerAtMs))
                }

                "cancelExactReminder" -> {
                    val id = call.argument<Int>("id") ?: 0
                    result.success(cancelExactReminderInternal(id))
                }

                "isAccessibilityEnabled" -> {
                    result.success(ArcherAccessibilityService.isEnabled())
                }

                "openAccessibilitySettings" -> {
                    try {
                        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        result.success(true)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }

                "performGlobalAction" -> {
                    val action = call.argument<String>("action")?.trim().orEmpty()
                    val svc = ArcherAccessibilityService.instance
                    if (svc == null) {
                        if (action.lowercase() == "home") {
                            val home = Intent(Intent.ACTION_MAIN).apply {
                                addCategory(Intent.CATEGORY_HOME)
                                flags = Intent.FLAG_ACTIVITY_NEW_TASK
                            }
                            startActivity(home)
                            result.success(true)
                        } else {
                            result.success(false)
                        }
                    } else {
                        result.success(svc.performSystemAction(action))
                    }
                }

                "getScreenElements" -> {
                    val maxItems = call.argument<Int>("maxItems") ?: 35
                    val svc = ArcherAccessibilityService.instance
                    result.success(svc?.getScreenElements(maxItems) ?: emptyList<Map<String, Any>>())
                }

                "tapScreenText" -> {
                    val text = call.argument<String>("text")?.trim().orEmpty()
                    val svc = ArcherAccessibilityService.instance
                    result.success(svc?.tapByText(text) ?: false)
                }

                "scrollScreen" -> {
                    val direction = call.argument<String>("direction")?.trim().orEmpty()
                    val svc = ArcherAccessibilityService.instance
                    result.success(svc?.scrollScreen(direction) ?: false)
                }

                "inputScreenText" -> {
                    val text = call.argument<String>("text").orEmpty()
                    val targetHint = call.argument<String>("targetHint").orEmpty()
                    val svc = ArcherAccessibilityService.instance
                    result.success(svc?.inputText(text, targetHint) ?: false)
                }

                "isNotificationListenerEnabled" -> {
                    result.success(isNotificationListenerEnabledInternal())
                }

                "openNotificationListenerSettings" -> {
                    try {
                        startActivity(
                            Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                        result.success(true)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }

                "getRecentNotifications" -> {
                    val limit = call.argument<Int>("limit") ?: 10
                    result.success(ArcherNotificationListener.getRecent(limit))
                }

                "openMapsRoute" -> {
                    val origin = call.argument<String>("origin")?.trim().orEmpty()
                    val destination = call.argument<String>("destination")?.trim().orEmpty()
                    val mode = call.argument<String>("mode")?.trim()?.lowercase().orEmpty().ifEmpty { "driving" }
                    result.success(openGoogleMapsRoute(origin, destination, mode))
                }

                "sendWhatsAppMessageAutomated" -> {
                    val contactName = call.argument<String>("contactName")?.trim().orEmpty()
                    val message = call.argument<String>("message")?.trim().orEmpty()
                    val autoSend = call.argument<Boolean>("autoSend") ?: true
                    val svc = ArcherAccessibilityService.instance
                    if (svc == null) {
                        result.success(mapOf("ok" to false, "status" to "accessibility_disabled"))
                    } else {
                        svc.sendWhatsAppMessageAutomated(contactName, message, autoSend) { ok, status ->
                            runOnUiThread {
                                result.success(mapOf("ok" to ok, "status" to status))
                            }
                        }
                    }
                }

                "clearRecentNotifications" -> {
                    ArcherNotificationListener.clearAll()
                    result.success(true)
                }

                else -> result.notImplemented()
            }
        }
    }

    private fun launchInstalledApp(appName: String, explicitPackage: String): Boolean {
        val pm = applicationContext.packageManager
        val normalized = appName.lowercase()

        if (normalized == "settings" || normalized == "সেটিংস") {
            startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return true
        }

        val candidatePkg = when {
            explicitPackage.isNotEmpty() -> explicitPackage
            knownPackages.containsKey(normalized) -> knownPackages[normalized]
            else -> knownPackages.entries.firstOrNull { normalized.contains(it.key) }?.value
        }

        if (!candidatePkg.isNullOrEmpty()) {
            val launchIntent = pm.getLaunchIntentForPackage(candidatePkg)
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                startActivity(launchIntent)
                return true
            }
            if (candidatePkg == "com.whatsapp") {
                val bizIntent = pm.getLaunchIntentForPackage("com.whatsapp.w4b")
                if (bizIntent != null) {
                    bizIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                    startActivity(bizIntent)
                    return true
                }
            }
            val miuiFallbacks = mapOf(
                "com.google.android.calculator" to listOf("com.miui.calculator"),
                "com.google.android.apps.photos" to listOf("com.miui.gallery"),
                "com.mi.android.globalFileexplorer" to listOf("com.android.fileexplorer", "com.google.android.apps.nbu.files"),
                "com.google.android.deskclock" to listOf("com.android.deskclock")
            )
            miuiFallbacks[candidatePkg]?.forEach { fallbackPkg ->
                val fbIntent = pm.getLaunchIntentForPackage(fallbackPkg)
                if (fbIntent != null) {
                    fbIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                    startActivity(fbIntent)
                    return true
                }
            }
        }

        if (normalized.isNotEmpty()) {
            val mainIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val activities = pm.queryIntentActivities(mainIntent, 0)
            val matched = activities.firstOrNull { info ->
                val label = info.loadLabel(pm)?.toString()?.lowercase().orEmpty()
                val pkg = info.activityInfo?.packageName?.lowercase().orEmpty()
                label == normalized || label.contains(normalized) || pkg.contains(normalized)
            }
            val pkgName = matched?.activityInfo?.packageName
            if (!pkgName.isNullOrEmpty()) {
                val launchIntent = pm.getLaunchIntentForPackage(pkgName)
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(launchIntent)
                    return true
                }
            }
        }

        return false
    }

    private fun toggleFlashlight(enabled: Boolean): Boolean {
        return try {
            val cm = getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val cameraId = cm.cameraIdList.firstOrNull { id ->
                val chars = cm.getCameraCharacteristics(id)
                val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
                val isBack = chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
                hasFlash && isBack
            } ?: cm.cameraIdList.firstOrNull { id ->
                cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            } ?: return false
            cm.setTorchMode(cameraId, enabled)
            isTorchOn = enabled
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun openSystemSettingsPanel(target: String): Boolean {
        return try {
            val intent = when (target) {
                "wifi" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Intent(Settings.Panel.ACTION_WIFI)
                } else {
                    Intent(Settings.ACTION_WIFI_SETTINGS)
                }
                "internet", "data", "mobile_data" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY)
                } else {
                    Intent(Settings.ACTION_WIRELESS_SETTINGS)
                }
                "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
                "volume", "sound" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    Intent(Settings.Panel.ACTION_VOLUME)
                } else {
                    Intent(Settings.ACTION_SOUND_SETTINGS)
                }
                "display", "brightness" -> Intent(Settings.ACTION_DISPLAY_SETTINGS)
                "battery" -> Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS)
                "dnd", "zen" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                "alarm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                        data = Uri.fromParts("package", packageName, null)
                    }
                } else {
                    Intent(Settings.ACTION_SETTINGS)
                }
                else -> Intent(Settings.ACTION_SETTINGS)
            }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private fun openExternalUrlInternal(rawUrl: String): Boolean {
        if (rawUrl.isEmpty()) return false
        return try {
            val uri = Uri.parse(rawUrl)
            val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun scheduleExactReminderInternal(id: Int, title: String, body: String, triggerAtMs: Long): Map<String, Any> {
        if (triggerAtMs <= System.currentTimeMillis()) {
            return mapOf("ok" to false, "exact" to false, "error" to "time_in_past")
        }
        return try {
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, ArcherReminderReceiver::class.java).apply {
                putExtra(ArcherReminderReceiver.EXTRA_ID, id)
                putExtra(ArcherReminderReceiver.EXTRA_TITLE, title)
                putExtra(ArcherReminderReceiver.EXTRA_BODY, body)
            }
            val pi = PendingIntent.getBroadcast(
                this,
                id,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.canScheduleExactAlarms()
            } else {
                true
            }
            if (canExact) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            }
            mapOf("ok" to true, "exact" to canExact, "id" to id)
        } catch (e: SecurityException) {
            mapOf("ok" to false, "exact" to false, "error" to (e.message ?: "permission_denied"))
        } catch (e: Exception) {
            mapOf("ok" to false, "exact" to false, "error" to (e.message ?: "schedule_failed"))
        }
    }

    private fun cancelExactReminderInternal(id: Int): Boolean {
        return try {
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(this, ArcherReminderReceiver::class.java)
            val pi = PendingIntent.getBroadcast(
                this,
                id,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (pi != null) {
                am.cancel(pi)
                pi.cancel()
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun openGoogleMapsRoute(origin: String, destination: String, mode: String): Boolean {
        if (destination.isEmpty()) return false
        val encDest = Uri.encode(destination)
        val encOrig = Uri.encode(origin)
        val url = if (origin.isNotEmpty()) {
            "https://www.google.com/maps/dir/?api=1&origin=$encOrig&destination=$encDest&travelmode=$mode"
        } else {
            "https://www.google.com/maps/dir/?api=1&destination=$encDest&travelmode=$mode"
        }
        return try {
            val mapsIntent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                setPackage("com.google.android.apps.maps")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            if (mapsIntent.resolveActivity(packageManager) != null) {
                startActivity(mapsIntent)
                true
            } else {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            }
        } catch (_: Exception) {
            openExternalUrlInternal(url)
        }
    }

    private fun isNotificationListenerEnabledInternal(): Boolean {
        if (ArcherNotificationListener.isConnected) return true
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners").orEmpty()
        return flat.contains(packageName)
    }

    override fun onDestroy() {
        callingModule?.dispose()
        callingModule = null
        super.onDestroy()
    }
}
