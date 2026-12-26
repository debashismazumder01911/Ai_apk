import 'package:permission_handler/permission_handler.dart';

class PermissionsService {
  static Future<Map<Permission, PermissionStatus>> requestAllAssistantPermissions() async {
    return [
      Permission.microphone,
      Permission.camera,
      Permission.contacts,
      Permission.phone,
      Permission.locationWhenInUse,
      Permission.notification,
      Permission.photos,
      Permission.audio,
    ].request();
  }

  static Future<bool> hasCorePermissions() async {
    final mic = await Permission.microphone.isGranted;
    final contacts = await Permission.contacts.isGranted;
    final camera = await Permission.camera.isGranted;
    return mic && contacts && camera;
  }

  static Future<bool> ensurePhoneCallPermission() async {
    final status = await Permission.phone.status;
    if (status.isGranted) return true;
    final requested = await Permission.phone.request();
    return requested.isGranted;
  }

  static Future<bool> ensureContactsPermission() async {
    final status = await Permission.contacts.status;
    if (status.isGranted) return true;
    final requested = await Permission.contacts.request();
    return requested.isGranted;
  }

  static Future<bool> ensureMicrophonePermission() async {
    final status = await Permission.microphone.status;
    if (status.isGranted) return true;
    final requested = await Permission.microphone.request();
    return requested.isGranted;
  }

  static Future<Map<Permission, PermissionStatus>> requestCallingPermissions() async {
    return [
      Permission.phone,
      Permission.contacts,
      Permission.microphone,
    ].request();
  }

  static Future<bool> openSystemAppSettings() async {
    return openAppSettings();
  }
}
