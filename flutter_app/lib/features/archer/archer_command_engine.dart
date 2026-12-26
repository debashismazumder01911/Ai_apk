import '../../data/models/app_models.dart';
import '../../services/device_control_service.dart';
import '../../services/whatsapp_service.dart';
import '../calling/command_parser.dart';
import 'archer_agent_service.dart';

class ArcherBriefingContext {
  final String userName;
  final List<TaskItemModel> tasks;
  final List<ReminderItemModel> reminders;
  final List<CalendarEventModel> calendarEvents;
  final List<MemoryItemModel> memories;
  final bool autoSendWhatsApp;

  const ArcherBriefingContext({
    this.userName = '',
    this.tasks = const [],
    this.reminders = const [],
    this.calendarEvents = const [],
    this.memories = const [],
    this.autoSendWhatsApp = true,
  });
}

class ArcherStepResult {
  final String actionLabel;
  final String spokenReply;
  final bool success;
  final bool openCallingDashboard;
  final String? callingCommand;
  final bool saveToFirestoreFallback;
  final bool needsAccessibilityPrompt;
  final bool needsNotificationPrompt;

  const ArcherStepResult({
    required this.actionLabel,
    required this.spokenReply,
    required this.success,
    this.openCallingDashboard = false,
    this.callingCommand,
    this.saveToFirestoreFallback = false,
    this.needsAccessibilityPrompt = false,
    this.needsNotificationPrompt = false,
  });
}

class ArcherExecutionReport {
  final List<ArcherStepResult> steps;
  final String combinedReply;
  final bool openCallingDashboard;
  final String? callingCommand;
  final bool saveToFirestoreFallback;
  final bool needsAccessibilityPrompt;
  final bool needsNotificationPrompt;

  const ArcherExecutionReport({
    required this.steps,
    required this.combinedReply,
    required this.openCallingDashboard,
    this.callingCommand,
    required this.saveToFirestoreFallback,
    required this.needsAccessibilityPrompt,
    required this.needsNotificationPrompt,
  });
}

/// Autonomous bilingual (Bengali + English) command router matching Archer AI video workflows:
/// warm greetings, screenshots, Google Maps routes, automated WhatsApp messaging,
/// rapid app switching, screen automation, notifications, torch/media/volume,
/// exact-time reminders, and live daily/evening briefings.
class ArcherCommandEngine {
  static String _toAsciiDigits(String input) {
    final sb = StringBuffer();
    for (final rune in input.runes) {
      if (rune >= 0x09E6 && rune <= 0x09EF) {
        sb.writeCharCode((rune - 0x09E6) + 0x30);
      } else {
        sb.writeCharCode(rune);
      }
    }
    return sb.toString();
  }

  static String _stripConversationalFillers(String raw) {
    return raw
        .replaceAll(
          RegExp(
            r'^(?:ওকে|অকে|আচ্ছা|হ্যাঁ|এবার|এখন|দয়া করে|দয়া করে|আমাকে|একটু|তুমি আমাকে|তুমি|প্লিজ|আরেকটা কাজ করো|একটা কাজ করো|ok|okay|hey|please|now|can you|could you)\s+',
            caseSensitive: false,
          ),
          '',
        )
        .replaceAll(RegExp(r'[।,!?]+$'), '')
        .trim();
  }

  static String _cleanAppName(String raw) {
    var name = _stripConversationalFillers(raw);
    name = name
        .replaceAll(
          RegExp(
            r'\s+(?:ওপেন করে দাও|খুলে দাও|চালু করে দাও|ওপেন করো|খোলো|খুলো|চালু করো|করে দাও|করে দিন|খুলে দিন|ওপেন করুন|open|launch|start)$',
            caseSensitive: false,
          ),
          '',
        )
        .replaceAll(RegExp(r'(টা|টি)$'), '')
        .replaceAll(RegExp(r'^(?:একটা|একটি|my|the|app)\s+', caseSensitive: false), '')
        .trim();
    return name;
  }

  static List<String> _splitSteps(String raw) {
    final parts = raw
        .split(RegExp(r'\s*(?:তারপর|এবং তারপর|এরপর|and then|, then|;\s*)\s*', caseSensitive: false))
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList();
    return parts.isEmpty ? [raw.trim()] : parts;
  }

  static Future<ArcherExecutionReport> execute({
    required String rawCommand,
    required String language,
    ArcherBriefingContext context = const ArcherBriefingContext(),
  }) async {
    final isBn = language == 'bn';
    final segments = _splitSteps(rawCommand);
    final results = <ArcherStepResult>[];

    for (var i = 0; i < segments.length; i++) {
      final step = await _executeSingle(segments[i], isBn, context);
      results.add(step);
      if (step.openCallingDashboard) break;
      if (i < segments.length - 1) {
        await Future<void>.delayed(const Duration(milliseconds: 650));
      }
    }

    final combinedReply = results.map((r) => r.spokenReply).where((s) => s.isNotEmpty).join(' ');
    return ArcherExecutionReport(
      steps: results,
      combinedReply: combinedReply,
      openCallingDashboard: results.any((r) => r.openCallingDashboard),
      callingCommand: results
          .firstWhere(
            (r) => r.callingCommand != null,
            orElse: () => const ArcherStepResult(actionLabel: '', spokenReply: '', success: false),
          )
          .callingCommand,
      saveToFirestoreFallback: results.length == 1 && results.first.saveToFirestoreFallback,
      needsAccessibilityPrompt: results.any((r) => r.needsAccessibilityPrompt),
      needsNotificationPrompt: results.any((r) => r.needsNotificationPrompt),
    );
  }

  static Future<ArcherStepResult> _executeSingle(
    String raw,
    bool isBn,
    ArcherBriefingContext ctx,
  ) async {
    final text = raw.trim();
    final cleaned = _stripConversationalFillers(text);
    final ascii = _toAsciiDigits(text);
    final lower = ascii.toLowerCase();

    // 1. Warm Conversational Greeting ("হ্যালো আর্চার কী অবস্থা", "hello jeni")
    if (RegExp(
          r'^(হ্যালো|হাই|hello|hi|hey|সালাম|কেমন আছ|কী অবস্থা|কি অবস্থা)',
          caseSensitive: false,
        ).hasMatch(text) &&
        !RegExp(
          r'(মেসেজ|কল|ওপেন|খোলো|স্ক্রিনশট|দূরত্ব|ব্রিফিং|টর্চ|সেটিংস)',
          caseSensitive: false,
        ).hasMatch(lower)) {
      final name = ctx.userName.trim().isNotEmpty ? ctx.userName.trim() : (isBn ? 'বন্ধু' : 'friend');
      return ArcherStepResult(
        actionLabel: 'greeting',
        success: true,
        spokenReply: isBn
            ? 'এই তো $name, তোমার কথাই ভাবছিলাম। বলো, কী কাজ করে দেব?'
            : 'Hey $name, I am right here and ready. What should I do for you?',
      );
    }

    // 2. Daily / Evening / Morning Briefing ("সন্ধ্যার ব্রিফিংটা বলো", "evening briefing")
    if (RegExp(r'(ব্রিফিং|briefing|আজকের সারাংশ|today summary|আমার কাজ কি|আমার কাজ কী)', caseSensitive: false)
        .hasMatch(lower)) {
      return _buildBriefingResult(ctx, isBn, lower);
    }

    // 3. Automated WhatsApp Messaging ("হোয়াটসঅ্যাপে গিয়ে সামিরকে মেসেজ দাও যে ...")
    final waMsgStep = await _tryWhatsAppMessage(text, ascii, lower, isBn, ctx);
    if (waMsgStep != null) return waMsgStep;

    // 4. WhatsApp Call
    if (RegExp(r'(whatsapp|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|ওয়াটসঅ্যাপ)', caseSensitive: false).hasMatch(lower) &&
        RegExp(r'(call|কল|ফোন)', caseSensitive: false).hasMatch(lower)) {
      final numMatch = RegExp(r'\+?\d[\d\s\-]{7,15}\d').firstMatch(ascii);
      final phone = numMatch?.group(0)?.replaceAll(RegExp(r'[^\d+]'), '') ?? '';
      var ok = await ArcherAgentService.openWhatsAppCall(phoneNumber: phone);
      if (!ok && phone.isNotEmpty) {
        ok = await WhatsAppService.openWhatsApp(WhatsAppService.normalizePhone(phone));
      }
      return ArcherStepResult(
        actionLabel: 'whatsapp_call',
        success: ok,
        spokenReply: ok
            ? (isBn ? 'হোয়াটসঅ্যাপ খোলা হচ্ছে।' : 'Opening WhatsApp.')
            : (isBn ? 'হোয়াটসঅ্যাপ খুঁজে পাওয়া যায়নি।' : 'WhatsApp was not found on this device.'),
      );
    }

    // 5. Google Maps Distance & Route Measurement ("সিলেট থেকে কক্সবাজারের দূরত্ব মেপে দেখাও")
    final mapsStep = await _tryMapsRoute(text, lower, isBn);
    if (mapsStep != null) return mapsStep;

    // 6. Smart Phone Calling (routes safely to CallingDashboardPage with confirmation)
    if (CallCommandParser.isExplicitCallCommand(text)) {
      return ArcherStepResult(
        actionLabel: 'smart_call',
        success: true,
        openCallingDashboard: true,
        callingCommand: text,
        spokenReply: isBn ? 'স্মার্ট কলিং সিস্টেম খোলা হচ্ছে।' : 'Opening smart calling assistant.',
      );
    }

    // 7. Timed Exact Reminders ("৫ মিনিট পর ...", "in 2 minutes remind me ...")
    final reminderStep = await _tryExactReminder(text, lower, isBn);
    if (reminderStep != null) return reminderStep;

    // 8. Take Screenshot (supports "ওকে একটা স্ক্রিনশট নেও তো", "স্ক্রিনশট নাও", etc.)
    if (RegExp(r'(স্ক্রিনশট|screenshot|capture screen|স্ক্রিন ক্যাপচার)', caseSensitive: false).hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('screenshot');
      return ArcherStepResult(
        actionLabel: 'screenshot',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'এই তো, তোমার স্ক্রিনের একটা সুন্দর স্ক্রিনশট নিয়ে নিলাম।' : 'Done! I captured a screenshot of your screen.')
            : (isBn ? 'স্ক্রিনশট নিতে Accessibility সার্ভিস চালু করুন।' : 'Please enable Accessibility service to take screenshots.'),
      );
    }

    // 9. Return to Home Screen ("এবার হোম স্ক্রিনে যাও", "go home")
    if (RegExp(r'(হোম স্ক্রিন|হোমে যাও|হোমে ফেরো|হোম এ যাও|home screen|go home)', caseSensitive: false)
        .hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('home');
      return ArcherStepResult(
        actionLabel: 'global_home',
        success: ok,
        spokenReply: isBn ? 'এই তো, হোম স্ক্রিনে চলে এসেছি।' : 'Returned to the home screen.',
      );
    }

    // 10. Flashlight / Torch
    if (RegExp(r'(টর্চ|ফ্ল্যাশলাইট|ফ্লাশলাইট|ফ্ল্যাশ|flashlight|torch)', caseSensitive: false).hasMatch(lower)) {
      final turnOff = RegExp(r'(বন্ধ|অফ|নিভাও|off|close|disable)', caseSensitive: false).hasMatch(lower);
      final desired = !turnOff;
      final res = await ArcherAgentService.setFlashlight(desired);
      if (res == null) {
        return ArcherStepResult(
          actionLabel: 'flashlight',
          success: false,
          spokenReply: isBn ? 'এই ডিভাইসে টর্চ নিয়ন্ত্রণ করা যায়নি।' : 'Could not toggle the flashlight on this device.',
        );
      }
      return ArcherStepResult(
        actionLabel: res ? 'flashlight_on' : 'flashlight_off',
        success: true,
        spokenReply: res
            ? (isBn ? 'টর্চলাইট চালু করা হয়েছে।' : 'Flashlight turned on.')
            : (isBn ? 'টর্চলাইট বন্ধ করা হয়েছে।' : 'Flashlight turned off.'),
      );
    }

    // 11. Notification Reader
    if (RegExp(r'(নোটিফিকেশন|notification|মেসেজ এসেছে|কি মেসেজ|কী মেসেজ|read messages)', caseSensitive: false)
            .hasMatch(lower) &&
        !RegExp(r'(নামাও|প্যানেল|shade|drawer|pull)', caseSensitive: false).hasMatch(lower)) {
      final enabled = await ArcherAgentService.isNotificationListenerEnabled();
      if (!enabled) {
        return ArcherStepResult(
          actionLabel: 'read_notifications',
          success: false,
          needsNotificationPrompt: true,
          spokenReply: isBn
              ? 'নোটিফিকেশন পড়তে হলে আগে Notification Reader অনুমতি চালু করুন।'
              : 'Please enable Notification Reader access so I can read your notifications.',
        );
      }
      final items = await ArcherAgentService.getRecentNotifications(limit: 5);
      if (items.isEmpty) {
        return ArcherStepResult(
          actionLabel: 'read_notifications',
          success: true,
          spokenReply: isBn ? 'এখনো কোনো নতুন নোটিফিকেশন আসেনি।' : 'You have no new notifications right now.',
        );
      }
      final summary = items
          .take(3)
          .map((n) => isBn ? '${n.appName} থেকে ${n.title}: ${n.body}' : 'From ${n.appName}, ${n.title}: ${n.body}')
          .join('. ');
      return ArcherStepResult(
        actionLabel: 'read_notifications',
        success: true,
        spokenReply: summary,
      );
    }

    // 12. Media Volume Control
    if (RegExp(r'(ভলিউম|সাউন্ড|আওয়াজ|আওয়াজ|volume|mute|unmute|মিউট)', caseSensitive: false).hasMatch(lower)) {
      final levelMatch = RegExp(r'(\d{1,3})').firstMatch(lower);
      if (RegExp(r'(আনমিউট|unmute)', caseSensitive: false).hasMatch(lower)) {
        final vol = await DeviceControlService.adjustMediaVolume(action: 'unmute');
        return ArcherStepResult(
          actionLabel: 'volume_unmute',
          success: vol != null,
          spokenReply: isBn ? 'ফোন আনমিউট করা হয়েছে।' : 'Media volume unmuted.',
        );
      }
      if (RegExp(r'(মিউট|mute|চুপ)', caseSensitive: false).hasMatch(lower)) {
        final vol = await DeviceControlService.adjustMediaVolume(action: 'mute');
        return ArcherStepResult(
          actionLabel: 'volume_mute',
          success: vol != null,
          spokenReply: isBn ? 'ফোন মিউট করা হয়েছে।' : 'Media volume muted.',
        );
      }
      if (levelMatch != null) {
        final level = int.parse(levelMatch.group(1)!).clamp(0, 100);
        final vol = await DeviceControlService.adjustMediaVolume(action: 'set_volume', level: level);
        return ArcherStepResult(
          actionLabel: 'volume_set',
          success: vol != null,
          spokenReply: isBn ? 'ভলিউম ${vol ?? level} শতাংশ করা হয়েছে।' : 'Volume set to ${vol ?? level} percent.',
        );
      }
      final isDown = RegExp(r'(কমাও|কম|নিচে|down|low|decrease)', caseSensitive: false).hasMatch(lower);
      final vol = await DeviceControlService.adjustMediaVolume(action: isDown ? 'volume_down' : 'volume_up');
      return ArcherStepResult(
        actionLabel: isDown ? 'volume_down' : 'volume_up',
        success: vol != null,
        spokenReply: isDown
            ? (isBn ? 'ভলিউম কমানো হয়েছে।' : 'Volume decreased.')
            : (isBn ? 'ভলিউম বাড়ানো হয়েছে।' : 'Volume increased.'),
      );
    }

    // 13. Music / Media Playback Control
    if (RegExp(r'(গান|মিউজিক|music|song|player|প্লেয়ার|প্লেয়ার|অডিও)', caseSensitive: false).hasMatch(lower)) {
      if (RegExp(r'(পরের|next|skip)', caseSensitive: false).hasMatch(lower)) {
        final ok = await DeviceControlService.controlMediaPlayback('next');
        return ArcherStepResult(
          actionLabel: 'media_next',
          success: ok,
          spokenReply: isBn ? 'পরের গান চালু করছি।' : 'Skipping to the next track.',
        );
      }
      if (RegExp(r'(আগের|previous|prev)', caseSensitive: false).hasMatch(lower)) {
        final ok = await DeviceControlService.controlMediaPlayback('previous');
        return ArcherStepResult(
          actionLabel: 'media_previous',
          success: ok,
          spokenReply: isBn ? 'আগের গান চালু করছি।' : 'Playing the previous track.',
        );
      }
      if (RegExp(r'(বন্ধ|থামাও|পজ|pause|stop|off)', caseSensitive: false).hasMatch(lower)) {
        final ok = await DeviceControlService.controlMediaPlayback('pause');
        return ArcherStepResult(
          actionLabel: 'media_pause',
          success: ok,
          spokenReply: isBn ? 'মিউজিক থামানো হয়েছে।' : 'Music paused.',
        );
      }
      final ok = await DeviceControlService.controlMediaPlayback('play');
      return ArcherStepResult(
        actionLabel: 'media_play',
        success: ok,
        spokenReply: isBn ? 'মিউজিক চালু করা হয়েছে।' : 'Resuming music.',
      );
    }

    // 14. Global Screen Actions (Back / Recents / Lock / Quick Settings / Shade)
    if (RegExp(r'(ব্যাক করো|ব্যাক|পিছনে যাও|go back|\bback\b)', caseSensitive: false).hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('back');
      return ArcherStepResult(
        actionLabel: 'global_back',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'ব্যাক করা হয়েছে।' : 'Went back.')
            : (isBn ? 'ব্যাক করার জন্য Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service for back navigation.'),
      );
    }

    if (RegExp(r'(রিসেন্ট|recent apps|recents|অ্যাপ সুইচার)', caseSensitive: false).hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('recents');
      return ArcherStepResult(
        actionLabel: 'global_recents',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'রিসেন্ট অ্যাপ তালিকা খোলা হয়েছে।' : 'Opened recent apps.')
            : (isBn ? 'এর জন্য Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service to open recent apps.'),
      );
    }

    if (RegExp(r'(ফোন লক|স্ক্রিন লক|lock screen|lock phone)', caseSensitive: false).hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('lock_screen');
      return ArcherStepResult(
        actionLabel: 'lock_screen',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'ফোন লক করা হচ্ছে।' : 'Locking the screen.')
            : (isBn ? 'ফোন লক করতে Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service to lock the screen.'),
      );
    }

    if (RegExp(r'(কুইক সেটিংস|quick settings)', caseSensitive: false).hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('quick_settings');
      return ArcherStepResult(
        actionLabel: 'quick_settings',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'কুইক সেটিংস খোলা হয়েছে।' : 'Opened quick settings.')
            : (isBn ? 'এর জন্য Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service for quick settings.'),
      );
    }

    if (RegExp(r'(নোটিফিকেশন নামাও|notification shade|open notifications|নোটিফিকেশন প্যানেল)', caseSensitive: false)
        .hasMatch(lower)) {
      final ok = await ArcherAgentService.performGlobalAction('notifications');
      return ArcherStepResult(
        actionLabel: 'notification_shade',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isBn ? 'নোটিফিকেশন প্যানেল খোলা হয়েছে।' : 'Opened notification shade.')
            : (isBn ? 'এর জন্য Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service to pull down notifications.'),
      );
    }

    // 15. Screen Reading / Scrolling / Tap / Type
    if (RegExp(r'(স্ক্রিন পড়|স্ক্রিন পড়|স্ক্রিনে কি|স্ক্রিনে কী|read screen|what is on screen)', caseSensitive: false)
        .hasMatch(lower)) {
      final enabled = await ArcherAgentService.isAccessibilityEnabled();
      if (!enabled) {
        return ArcherStepResult(
          actionLabel: 'read_screen',
          success: false,
          needsAccessibilityPrompt: true,
          spokenReply: isBn
              ? 'স্ক্রিন পড়ার জন্য Accessibility সার্ভিস চালু করুন।'
              : 'Please enable Accessibility service to read the screen.',
        );
      }
      final elements = await ArcherAgentService.getScreenElements(maxItems: 12);
      if (elements.isEmpty) {
        return ArcherStepResult(
          actionLabel: 'read_screen',
          success: true,
          spokenReply: isBn ? 'এই স্ক্রিনে পড়ার মতো কোনো লেখা পাওয়া যায়নি।' : 'No readable text found on this screen.',
        );
      }
      final summary = elements.take(8).map((e) => e.text).join(', ');
      return ArcherStepResult(
        actionLabel: 'read_screen',
        success: true,
        spokenReply: isBn ? 'স্ক্রিনে দেখা যাচ্ছে: $summary' : 'On screen: $summary',
      );
    }

    if (RegExp(r'(স্ক্রল|scroll)', caseSensitive: false).hasMatch(lower)) {
      final isUp = RegExp(r'(উপরে|উপর|up|top|above)', caseSensitive: false).hasMatch(lower);
      final ok = await ArcherAgentService.scrollScreen(isUp ? 'up' : 'down');
      return ArcherStepResult(
        actionLabel: isUp ? 'scroll_up' : 'scroll_down',
        success: ok,
        needsAccessibilityPrompt: !ok,
        spokenReply: ok
            ? (isUp
                ? (isBn ? 'উপরে স্ক্রল করা হয়েছে।' : 'Scrolled up.')
                : (isBn ? 'নিচে স্ক্রল করা হয়েছে।' : 'Scrolled down.'))
            : (isBn ? 'স্ক্রল করার জন্য Accessibility সার্ভিস চালু করুন।' : 'Enable Accessibility service to scroll.'),
      );
    }

    final tapMatch = RegExp(
      r'''^(?:tap|click|press)\s+(?:on\s+)?["']?(.+?)["']?$|["']?(.+?)["']?\s+(?:বাটনে\s+)?(?:ট্যাপ|ক্লিক)\s*(?:করো|করে দাও)?$''',
      caseSensitive: false,
    ).firstMatch(cleaned);
    if (tapMatch != null) {
      final target = (tapMatch.group(1) ?? tapMatch.group(2) ?? '').trim();
      if (target.isNotEmpty) {
        final ok = await ArcherAgentService.tapScreenText(target);
        return ArcherStepResult(
          actionLabel: 'tap:$target',
          success: ok,
          needsAccessibilityPrompt: !ok && !(await ArcherAgentService.isAccessibilityEnabled()),
          spokenReply: ok
              ? (isBn ? '"$target" ট্যাপ করা হয়েছে।' : 'Tapped "$target".')
              : (isBn ? 'স্ক্রিনে "$target" খুঁজে পাওয়া যায়নি।' : 'Could not find "$target" on screen.'),
        );
      }
    }

    final typeMatch = RegExp(
      r'''^(?:type|write|enter)\s+(.+)$|^(.+?)\s+(?:লেখো|লিখো|টাইপ\s*করো)$''',
      caseSensitive: false,
    ).firstMatch(cleaned);
    if (typeMatch != null) {
      final payload = (typeMatch.group(1) ?? typeMatch.group(2) ?? '').trim();
      if (payload.isNotEmpty) {
        final ok = await ArcherAgentService.inputScreenText(payload);
        return ArcherStepResult(
          actionLabel: 'type_text',
          success: ok,
          needsAccessibilityPrompt: !ok && !(await ArcherAgentService.isAccessibilityEnabled()),
          spokenReply: ok
              ? (isBn ? 'লেখাটি ইনপুট বক্সে বসানো হয়েছে।' : 'Typed the text into the active field.')
              : (isBn
                  ? 'টাইপ করার জন্য একটি ইনপুট বক্সে ক্লিক করে রাখুন ও Accessibility চালু করুন।'
                  : 'Focus an input field and enable Accessibility service to type.'),
        );
      }
    }

    // 16. System Settings Panels (Wi-Fi, Bluetooth, Data, Display, Battery, DND, Settings)
    final settingsTargets = <String, List<String>>{
      'wifi': ['wifi', 'wi-fi', 'ওয়াইফাই', 'ওয়াইফাই'],
      'internet': ['mobile data', 'internet', 'ডেটা', 'ইন্টারনেট'],
      'bluetooth': ['bluetooth', 'ব্লুটুথ'],
      'display': ['brightness', 'display', 'ব্রাইটনেস', 'ডিসপ্লে'],
      'battery': ['battery', 'ব্যাটারি'],
      'dnd': ['dnd', 'do not disturb', 'বিরক্ত করবেন না'],
      'settings': ['settings', 'সেটিংস'],
    };
    for (final entry in settingsTargets.entries) {
      if (entry.value.any((k) => lower.contains(k))) {
        final ok = await ArcherAgentService.openSystemSettings(entry.key);
        return ArcherStepResult(
          actionLabel: 'settings_${entry.key}',
          success: ok,
          spokenReply: ok
              ? (isBn ? 'এই তো, ${entry.key} সেটিংস ওপেন করে দিয়েছি।' : 'Opened ${entry.key} settings.')
              : (isBn ? 'সেটিংস খোলা যায়নি।' : 'Could not open settings.'),
        );
      }
    }

    // 17. Web Search
    final searchMatch = RegExp(
      r'^(?:search|google|সার্চ করো|গুগলে সার্চ করো)\s+(.+)$|^(.+?)\s+(?:সার্চ করো|গুগলে খোঁজো|খোঁজো)$',
      caseSensitive: false,
    ).firstMatch(cleaned);
    if (searchMatch != null) {
      final query = (searchMatch.group(1) ?? searchMatch.group(2) ?? '').trim();
      if (query.isNotEmpty) {
        final ok = await ArcherAgentService.openExternalUrl(
          'https://www.google.com/search?q=${Uri.encodeComponent(query)}',
        );
        return ArcherStepResult(
          actionLabel: 'web_search',
          success: ok,
          spokenReply: isBn ? 'গুগলে "$query" খোঁজা হচ্ছে।' : 'Searching Google for "$query".',
        );
      }
    }

    // 18. Rapid App Launching (handles natural Bengali phrases from the video!)
    if (RegExp(
      r'(ওপেন করে দাও|খুলে দাও|চালু করে দাও|ওপেন করো|খোলো|খুলো|চালু করো|ওপেন করুন|\bopen\b|\blaunch\b|\bstart\b)',
      caseSensitive: false,
    ).hasMatch(lower)) {
      final appName = _cleanAppName(text);
      if (appName.isNotEmpty) {
        final ok = await DeviceControlService.openMobileApp(appName: appName);
        return ArcherStepResult(
          actionLabel: 'open_app:$appName',
          success: ok,
          spokenReply: ok
              ? (isBn ? 'এই তো, $appName ওপেন করে দিয়েছি।' : 'Opening $appName for you.')
              : (isBn ? '$appName চালু করা যায়নি।' : 'Could not open $appName.'),
        );
      }
    }

    // Fallback: store in Firestore conversation history / helpful examples
    return ArcherStepResult(
      actionLabel: 'chat_fallback',
      success: true,
      saveToFirestoreFallback: true,
      spokenReply: isBn
          ? 'কমান্ডটি সংরক্ষণ করেছি। চেষ্টা করো: "একটা স্ক্রিনশট নেও", "সিলেট থেকে কক্সবাজারের দূরত্ব দেখাও", "হোয়াটসঅ্যাপে সামিরকে মেসেজ দাও যে ...", "ফেসবুক ওপেন করো", অথবা "সন্ধ্যার ব্রিফিং বলো"।'
          : 'Saved your command. Try: "take a screenshot", "distance from Sylhet to Cox\'s Bazar", "send WhatsApp message to Samir saying ...", "open Facebook", or "evening briefing".',
    );
  }

  static ArcherStepResult _buildBriefingResult(
    ArcherBriefingContext ctx,
    bool isBn,
    String lower,
  ) {
    final name = ctx.userName.trim().isNotEmpty ? ctx.userName.trim() : '';
    final pendingTasks = ctx.tasks.where((t) => t.status != 'completed').toList();
    final upcomingReminders = ctx.reminders.where((r) => !r.isCompleted).toList();
    final upcomingEvents = ctx.calendarEvents.toList();

    final isEvening = lower.contains('সন্ধ্যা') || lower.contains('evening') || DateTime.now().hour >= 17;
    final greeting = isBn
        ? (isEvening
            ? 'শুভ সন্ধ্যা${name.isNotEmpty ? ' $name' : ''}।'
            : 'শুভ দিন${name.isNotEmpty ? ' $name' : ''}।')
        : (isEvening
            ? 'Good evening${name.isNotEmpty ? ' $name' : ''}.'
            : 'Hello${name.isNotEmpty ? ' $name' : ''}.');

    final taskPart = pendingTasks.isEmpty
        ? (isBn ? 'আজকের জন্য তোমার কোনো বাকি কাজ নেই।' : 'You have no pending tasks right now.')
        : (isBn
            ? 'আজকে তোমার ${pendingTasks.length}টি কাজ বাকি আছে, যার মধ্যে প্রধান হলো "${pendingTasks.first.title}"।'
            : 'You have ${pendingTasks.length} pending tasks, starting with "${pendingTasks.first.title}".');

    final eventPart = upcomingEvents.isEmpty
        ? (isBn ? 'ভালো খবর হলো, আজ কোনো মিটিং বা ইভেন্ট নেই।' : 'Good news, you have no upcoming meetings on your calendar.')
        : (isBn
            ? 'তোমার ক্যালেন্ডারে ${upcomingEvents.length}টি ইভেন্ট আছে, পরবর্তী হলো "${upcomingEvents.first.title}"।'
            : 'You have ${upcomingEvents.length} calendar events, next up is "${upcomingEvents.first.title}".');

    final reminderPart = upcomingReminders.isEmpty
        ? ''
        : (isBn
            ? ' এ ছাড়া ${upcomingReminders.length}টি রিমাইন্ডার সক্রিয় আছে।'
            : ' Also, ${upcomingReminders.length} reminders are active.');

    return ArcherStepResult(
      actionLabel: 'daily_briefing',
      success: true,
      spokenReply: '$greeting $taskPart $eventPart$reminderPart',
    );
  }

  static Future<ArcherStepResult?> _tryWhatsAppMessage(
    String raw,
    String ascii,
    String lower,
    bool isBn,
    ArcherBriefingContext ctx,
  ) async {
    final hasWa = RegExp(r'(whatsapp|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|ওয়াটসঅ্যাপ)', caseSensitive: false).hasMatch(lower);
    final hasMsgVerb = RegExp(r'(মেসেজ|বার্তা|message|text|পাঠাও|send)', caseSensitive: false).hasMatch(lower);
    if (!hasWa || !hasMsgVerb) return null;

    // Pattern 1 (Bengali): "হোয়াটসঅ্যাপে গিয়ে সামিরকে একটা মেসেজ দাও যে ..."
    final bnMatch = RegExp(
      r'([^\s]+?)(?:কে|রে)\s+(?:একটা\s+|একটি\s+)?(?:মেসেজ|বার্তা|message)\s+(?:দাও|পাঠাও|দিন|করো|পাঠিয়ে দাও|পাঠিয়ে দাও)\s*(?:যে|:|-)\s*(.+)$',
      caseSensitive: false,
    ).firstMatch(raw);

    // Pattern 2 (English): "send a whatsapp message to Samir saying Call me later"
    final enMatch = RegExp(
      r'(?:to)\s+(.+?)\s+(?:saying|that|:)\s+(.+)$',
      caseSensitive: false,
    ).firstMatch(raw);

    final contact = (bnMatch?.group(1) ?? enMatch?.group(1) ?? '').trim();
    final message = (bnMatch?.group(2) ?? enMatch?.group(2) ?? '').trim();

    if (contact.isEmpty || message.isEmpty) {
      return null;
    }

    // If user spoke a phone number directly, use official deep-link with prefilled text
    final digits = _toAsciiDigits(contact).replaceAll(RegExp(r'[^\d]'), '');
    if (digits.length >= 10) {
      final waPhone = WhatsAppService.normalizePhone(contact);
      final ok = await ArcherAgentService.openExternalUrl(
        'https://wa.me/$waPhone?text=${Uri.encodeComponent(message)}',
      );
      return ArcherStepResult(
        actionLabel: 'whatsapp_message_link',
        success: ok,
        spokenReply: ok
            ? (isBn ? 'হোয়াটসঅ্যাপে মেসেজটি তৈরি করে খুলে দিয়েছি।' : 'Opened WhatsApp with your message ready.')
            : (isBn ? 'হোয়াটসঅ্যাপ খোলা যায়নি।' : 'Could not open WhatsApp.'),
      );
    }

    // Otherwise run full Archer AI Accessibility automation (open WhatsApp -> search -> tap -> type -> send)
    final enabled = await ArcherAgentService.isAccessibilityEnabled();
    if (!enabled) {
      return ArcherStepResult(
        actionLabel: 'whatsapp_message_auto',
        success: false,
        needsAccessibilityPrompt: true,
        spokenReply: isBn
            ? 'হোয়াটসঅ্যাপে নিজে থেকে মেসেজ পাঠাতে হলে Accessibility সার্ভিস চালু করুন।'
            : 'Enable Accessibility service to send WhatsApp messages automatically.',
      );
    }

    final res = await ArcherAgentService.sendWhatsAppMessageAutomated(
      contactName: contact,
      message: message,
      autoSend: ctx.autoSendWhatsApp,
    );
    final ok = res['ok'] == true;
    final status = res['status']?.toString() ?? '';

    if (ok && status == 'sent') {
      return ArcherStepResult(
        actionLabel: 'whatsapp_message_sent',
        success: true,
        spokenReply: isBn
            ? '$contact-কে মেসেজটা সুন্দরমতো পাঠিয়ে দিয়েছি। এবার নিশ্চিন্ত থাকো।'
            : 'Sent your WhatsApp message to $contact.',
      );
    }
    if (ok && status == 'draft_ready') {
      return ArcherStepResult(
        actionLabel: 'whatsapp_message_draft',
        success: true,
        spokenReply: isBn
            ? '$contact-এর চ্যাটে মেসেজটা লিখে রেখেছি, এখন পাঠাতে পারেন।'
            : 'Typed your message to $contact so you can review and send.',
      );
    }

    return ArcherStepResult(
      actionLabel: 'whatsapp_message_auto',
      success: false,
      spokenReply: isBn
          ? 'হোয়াটসঅ্যাপে "$contact" চ্যাটটি খুঁজে মেসেজ পাঠানো যায়নি।'
          : 'Could not complete the WhatsApp message to $contact.',
    );
  }

  static Future<ArcherStepResult?> _tryMapsRoute(
    String raw,
    String lower,
    bool isBn,
  ) async {
    final hasMapsCue = RegExp(
      r'(দূরত্ব|দুরত্ব|কতটুকু|ম্যাপ|মেপে|distance|how far|route|directions|map)',
      caseSensitive: false,
    ).hasMatch(lower);
    if (!hasMapsCue) return null;

    // Pattern 1 (Bengali): "সিলেট থেকে কক্সবাজারের দূরত্ব কতটুকু মেপে দেখাও"
    final bnMatch = RegExp(
      r'(?:বলতো|বলো তো|বলো|জানাও)?\s*([^\s,]+(?:\s+[^\s,]+)?)\s+থেকে\s+([^\s,]+(?:\s+[^\s,]+)?)(?:ের|র)?\s*(?:দূরত্ব|দুরত্ব|রাস্তা|ম্যাপ|পথ|যাওয়ার)',
      caseSensitive: false,
    ).firstMatch(raw);

    // Pattern 2 (English): "distance from Sylhet to Cox's Bazar"
    final enMatch = RegExp(
      r'(?:from)\s+(.+?)\s+to\s+(.+?)(?:\s+distance|\s+route|\s+on\s+maps|\?|$)',
      caseSensitive: false,
    ).firstMatch(raw);

    var origin = (bnMatch?.group(1) ?? enMatch?.group(1) ?? '').trim();
    var dest = (bnMatch?.group(2) ?? enMatch?.group(2) ?? '').trim();
    // Trim common trailing Bengali possessive suffixes (কক্সবাজারের -> কক্সবাজার)
    origin = origin.replaceFirst(RegExp(r'^(আমাকে বলতো|আমাকে|তুমি|বলতো|বলো)\s+'), '').trim();
    dest = dest.replaceFirst(RegExp(r'(এর|ের|র)$'), '').trim();

    if (dest.isEmpty) return null;

    final ok = await ArcherAgentService.openMapsRoute(origin: origin, destination: dest);
    return ArcherStepResult(
      actionLabel: 'maps_route',
      success: ok,
      spokenReply: ok
          ? (isBn
              ? '$origin থেকে $dest-এর দূরত্ব ও রুট Google Maps-এ খুলে দেখাচ্ছি।'
              : 'Opening the route and distance from $origin to $dest in Google Maps.')
          : (isBn ? 'Google Maps খোলা যায়নি।' : 'Could not open Google Maps.'),
    );
  }

  static Future<ArcherStepResult?> _tryExactReminder(
    String raw,
    String lower,
    bool isBn,
  ) async {
    final hasReminderKeyword = RegExp(
      r'(রিমাইন্ডার|মনে করিয়ে|মনে করিয়ে|remind|alarm|অ্যালার্ম)',
      caseSensitive: false,
    ).hasMatch(lower);
    if (!hasReminderKeyword) return null;

    final durationMatch = RegExp(
      r'(\d{1,3})\s*(সেকেন্ড|sec|second|seconds|মিনিট|min|minute|minutes|ঘণ্টা|ঘন্টা|hr|hour|hours)',
      caseSensitive: false,
    ).firstMatch(lower);
    if (durationMatch == null) return null;

    final amount = int.tryParse(durationMatch.group(1) ?? '');
    if (amount == null || amount <= 0) return null;
    final unit = (durationMatch.group(2) ?? '').toLowerCase();

    final Duration delay;
    if (unit.contains('সেকেন্ড') || unit.startsWith('sec')) {
      delay = Duration(seconds: amount);
    } else if (unit.contains('ঘণ্টা') || unit.contains('ঘন্টা') || unit.startsWith('h')) {
      delay = Duration(hours: amount);
    } else {
      delay = Duration(minutes: amount);
    }

    final cleanedBody = raw
        .replaceAll(RegExp(r'\d+|[০-৯]+'), '')
        .replaceAll(
          RegExp(
            r'(সেকেন্ড|মিনিট|ঘণ্টা|ঘন্টা|পর|পরে|রিমাইন্ডার|মনে করিয়ে দাও|মনে করিয়ে দাও|মনে করাও|দাও|সেট করো|remind me in|remind me to|seconds?|minutes?|hours?|after|set reminder|alarm)',
            caseSensitive: false,
          ),
          '',
        )
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();

    final body = cleanedBody.isNotEmpty
        ? cleanedBody
        : (isBn ? 'আপনার নির্ধারিত কাজের সময় হয়েছে।' : 'It is time for your scheduled reminder.');
    final id = DateTime.now().millisecondsSinceEpoch & 0x7FFFFFFF;
    final targetTime = DateTime.now().add(delay);

    final res = await ArcherAgentService.scheduleExactReminder(
      id: id,
      title: isBn ? 'Archer AI রিমাইন্ডার' : 'Archer AI Reminder',
      body: body,
      triggerAt: targetTime,
    );

    if (!res.ok) {
      return ArcherStepResult(
        actionLabel: 'exact_reminder',
        success: false,
        spokenReply: isBn ? 'রিমাইন্ডার সেট করা যায়নি।' : 'Could not schedule the reminder.',
      );
    }

    final unitLabel = (unit.contains('সেকেন্ড') || unit.startsWith('sec'))
        ? (isBn ? 'সেকেন্ড' : 'seconds')
        : (unit.contains('ঘণ্টা') || unit.contains('ঘন্টা') || unit.startsWith('h'))
            ? (isBn ? 'ঘণ্টা' : 'hours')
            : (isBn ? 'মিনিট' : 'minutes');

    return ArcherStepResult(
      actionLabel: 'exact_reminder',
      success: true,
      spokenReply: isBn
          ? '$amount $unitLabel পরে "$body" মনে করিয়ে দেব।'
          : 'I will remind you about "$body" in $amount $unitLabel.',
    );
  }
}
