import 'package:flutter/services.dart';

class ArcherScreenElement {
  final String text;
  final bool clickable;
  final bool editable;
  final bool scrollable;
  final String className;

  const ArcherScreenElement({
    required this.text,
    required this.clickable,
    required this.editable,
    required this.scrollable,
    required this.className,
  });

  factory ArcherScreenElement.fromMap(Map<dynamic, dynamic> map) {
    return ArcherScreenElement(
      text: map['text']?.toString() ?? '',
      clickable: map['clickable'] == true,
      editable: map['editable'] == true,
      scrollable: map['scrollable'] == true,
      className: map['className']?.toString() ?? '',
    );
  }
}

class ArcherNotificationItem {
  final String packageName;
  final String appName;
  final String title;
  final String body;
  final int timestampMs;

  const ArcherNotificationItem({
    required this.packageName,
    required this.appName,
    required this.title,
    required this.body,
    required this.timestampMs,
  });

  factory ArcherNotificationItem.fromMap(Map<dynamic, dynamic> map) {
    return ArcherNotificationItem(
      packageName: map['packageName']?.toString() ?? '',
      appName: map['appName']?.toString() ?? '',
      title: map['title']?.toString() ?? '',
      body: map['body']?.toString() ?? '',
      timestampMs: (map['timestamp'] as num?)?.toInt() ?? 0,
    );
  }
}

class ArcherStatusSnapshot {
  final bool accessibilityEnabled;
  final bool notificationListenerEnabled;

  const ArcherStatusSnapshot({
    required this.accessibilityEnabled,
    required this.notificationListenerEnabled,
  });
}

class ArcherReminderResult {
  final bool ok;
  final bool exact;
  final int id;
  final String? error;

  const ArcherReminderResult({
    required this.ok,
    required this.exact,
    required this.id,
    this.error,
  });
}

/// Native Android bridge for Archer AI autonomous phone agent features.
class ArcherAgentService {
  static const MethodChannel _channel = MethodChannel('personal_ai_agent/device_control');

  static Future<ArcherStatusSnapshot> getStatus() async {
    return ArcherStatusSnapshot(
      accessibilityEnabled: await isAccessibilityEnabled(),
      notificationListenerEnabled: await isNotificationListenerEnabled(),
    );
  }

  // ---------- Flashlight ----------
  static Future<bool?> setFlashlight(bool enabled) async {
    try {
      final raw = await _channel.invokeMapMethod<String, dynamic>(
        'setFlashlight',
        {'enabled': enabled},
      );
      if (raw == null || raw['ok'] != true) return null;
      return raw['enabled'] == true;
    } catch (_) {
      return null;
    }
  }

  // ---------- System Settings Panels ----------
  static Future<bool> openSystemSettings(String target) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'openSystemSettings',
        {'target': target},
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- External URL / Web Search ----------
  static Future<bool> openExternalUrl(String url) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'openExternalUrl',
        {'url': url},
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- WhatsApp Direct Launch / Call ----------
  static Future<bool> openWhatsAppCall({String phoneNumber = ''}) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'openWhatsAppCall',
        {'phoneNumber': phoneNumber},
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- Automated WhatsApp Message (Accessibility) ----------
  static Future<Map<String, dynamic>> sendWhatsAppMessageAutomated({
    required String contactName,
    required String message,
    bool autoSend = true,
  }) async {
    try {
      final raw = await _channel.invokeMapMethod<String, dynamic>(
        'sendWhatsAppMessageAutomated',
        {
          'contactName': contactName,
          'message': message,
          'autoSend': autoSend,
        },
      );
      return raw ?? {'ok': false, 'status': 'unknown'};
    } catch (e) {
      return {'ok': false, 'status': e.toString()};
    }
  }

  // ---------- Google Maps Distance & Route ----------
  static Future<bool> openMapsRoute({
    required String origin,
    required String destination,
    String mode = 'driving',
  }) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'openMapsRoute',
        {
          'origin': origin,
          'destination': destination,
          'mode': mode,
        },
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- Exact Alarm Reminders ----------
  static Future<ArcherReminderResult> scheduleExactReminder({
    required int id,
    required String title,
    required String body,
    required DateTime triggerAt,
  }) async {
    try {
      final raw = await _channel.invokeMapMethod<String, dynamic>(
        'scheduleExactReminder',
        {
          'id': id,
          'title': title,
          'body': body,
          'triggerAtMs': triggerAt.millisecondsSinceEpoch,
        },
      );
      return ArcherReminderResult(
        ok: raw?['ok'] == true,
        exact: raw?['exact'] == true,
        id: (raw?['id'] as num?)?.toInt() ?? id,
        error: raw?['error']?.toString(),
      );
    } catch (e) {
      return ArcherReminderResult(ok: false, exact: false, id: id, error: e.toString());
    }
  }

  static Future<bool> cancelExactReminder(int id) async {
    try {
      final res = await _channel.invokeMethod<bool>('cancelExactReminder', {'id': id});
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- Accessibility Screen Control ----------
  static Future<bool> isAccessibilityEnabled() async {
    try {
      final res = await _channel.invokeMethod<bool>('isAccessibilityEnabled');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> openAccessibilitySettings() async {
    try {
      final res = await _channel.invokeMethod<bool>('openAccessibilitySettings');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> performGlobalAction(String action) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'performGlobalAction',
        {'action': action},
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<List<ArcherScreenElement>> getScreenElements({int maxItems = 35}) async {
    try {
      final raw = await _channel.invokeMethod<List<dynamic>>(
        'getScreenElements',
        {'maxItems': maxItems},
      );
      if (raw == null) return const [];
      return raw
          .whereType<Map<dynamic, dynamic>>()
          .map(ArcherScreenElement.fromMap)
          .where((e) => e.text.isNotEmpty)
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static Future<bool> tapScreenText(String text) async {
    try {
      final res = await _channel.invokeMethod<bool>('tapScreenText', {'text': text});
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> scrollScreen(String direction) async {
    try {
      final res = await _channel.invokeMethod<bool>('scrollScreen', {'direction': direction});
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> inputScreenText(String text, {String targetHint = ''}) async {
    try {
      final res = await _channel.invokeMethod<bool>(
        'inputScreenText',
        {'text': text, 'targetHint': targetHint},
      );
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  // ---------- Notification Reader ----------
  static Future<bool> isNotificationListenerEnabled() async {
    try {
      final res = await _channel.invokeMethod<bool>('isNotificationListenerEnabled');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> openNotificationListenerSettings() async {
    try {
      final res = await _channel.invokeMethod<bool>('openNotificationListenerSettings');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<List<ArcherNotificationItem>> getRecentNotifications({int limit = 10}) async {
    try {
      final raw = await _channel.invokeMethod<List<dynamic>>(
        'getRecentNotifications',
        {'limit': limit},
      );
      if (raw == null) return const [];
      return raw
          .whereType<Map<dynamic, dynamic>>()
          .map(ArcherNotificationItem.fromMap)
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static Future<bool> clearRecentNotifications() async {
    try {
      final res = await _channel.invokeMethod<bool>('clearRecentNotifications');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }
}
