import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

class DeviceControlService {
  static const MethodChannel _channel = MethodChannel('personal_ai_agent/device_control');

  /// Sends Android's native ACTION_MAIN + CATEGORY_HOME intent to return to the phone's home screen.
  static Future<bool> goToMobileHomeScreen() async {
    try {
      final result = await _channel.invokeMethod<bool>('goToMobileHomeScreen');
      return result ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  /// Launches any installed Android app by name or package ID, with Play Store fallback if uninstalled.
  static Future<bool> openMobileApp({
    required String appName,
    String packageName = '',
    String fallbackUrl = '',
  }) async {
    try {
      final launched = await _channel.invokeMethod<bool>('openMobileApp', {
        'appName': appName,
        'packageName': packageName,
      });
      if (launched == true) return true;
    } on PlatformException {
      // fall through to URL fallback
    } on MissingPluginException {
      // fall through to URL fallback
    }

    final url = fallbackUrl.isNotEmpty
        ? fallbackUrl
        : 'https://play.google.com/store/search?q=${Uri.encodeComponent(appName)}&c=apps';
    final uri = Uri.parse(url);
    if (await canLaunchUrl(uri)) {
      return launchUrl(uri, mode: LaunchMode.externalApplication);
    }
    return false;
  }

  static Future<List<Map<String, String>>> listInstalledApps() async {
    try {
      final raw = await _channel.invokeMethod<List<dynamic>>('listInstalledApps');
      if (raw == null) return const [];
      return raw
          .whereType<Map<dynamic, dynamic>>()
          .map((item) => {
                'name': item['name']?.toString() ?? '',
                'packageName': item['packageName']?.toString() ?? '',
              })
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static Future<bool> openAppPermissionsSettings() async {
    try {
      final result = await _channel.invokeMethod<bool>('openAppPermissionsSettings');
      return result ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<int?> adjustMediaVolume({required String action, int? level}) async {
    try {
      return await _channel.invokeMethod<int>('adjustMediaVolume', {
        'action': action,
        if (level != null) 'level': level,
      });
    } catch (_) {
      return null;
    }
  }

  static Future<bool> controlMediaPlayback(String command) async {
    try {
      final result = await _channel.invokeMethod<bool>('controlMediaPlayback', {
        'command': command,
      });
      return result ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> openPhoneDialer({
    String phoneNumber = '',
    bool directCall = true,
  }) async {
    final clean = phoneNumber.replaceAll(RegExp(r'[^0-9+*#]'), '');
    try {
      final result = await _channel.invokeMethod<bool>('openPhoneDialer', {
        'phoneNumber': clean,
        'directCall': directCall && clean.isNotEmpty,
      });
      if (result == true) return true;
    } catch (_) {
      // fall through to tel: scheme
    }
    final encoded = clean.replaceAll('#', '%23');
    final uri = Uri.parse(encoded.isNotEmpty ? 'tel:$encoded' : 'tel:');
    if (await canLaunchUrl(uri)) {
      return launchUrl(uri, mode: LaunchMode.externalApplication);
    }
    return false;
  }
}
