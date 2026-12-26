import 'dart:async';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'call_models.dart';

class CallService {
  static const _m = MethodChannel('ai_agent/calling');
  static const _e = EventChannel('ai_agent/call_state');

  Stream<String> get callState => _e.receiveBroadcastStream().cast<String>();

  // ---- permissions ----
  Future<bool> get hasContacts async => Permission.contacts.isGranted;
  Future<bool> get hasPhone async => Permission.phone.isGranted;

  Future<PermissionStatus> requestContacts() => Permission.contacts.request();
  Future<PermissionStatus> requestPhone() => Permission.phone.request(); // CALL_PHONE, READ_CALL_LOG, READ_PHONE_STATE
  Future<bool> openSettings() => openAppSettings();

  // ---- contacts ----
  Future<List<CallContact>> searchContacts(String q) async {
    final r = await _m.invokeListMethod<Map>('searchContacts', {'query': q}) ?? [];
    return r.map(CallContact.fromMap).toList();
  }

  Future<List<CallContact>> favorites() async {
    final r = await _m.invokeListMethod<Map>('favorites') ?? [];
    return r.map(CallContact.fromMap).toList();
  }

  // ---- history ----
  Future<List<CallLogEntry>> recentCalls({int limit = 30}) async {
    final r = await _m.invokeListMethod<Map>('recentCalls', {'limit': limit}) ?? [];
    return r.map(CallLogEntry.fromMap).toList();
  }

  Future<CallLogEntry?> lastDialed() async {
    final r = await _m.invokeMethod<Map>('lastDialed');
    return r == null ? null : CallLogEntry.fromMap(r);
  }

  Future<CallLogEntry?> latestLogEntry() async {
    final r = await _m.invokeMethod<Map>('lastCallInfo');
    return r == null ? null : CallLogEntry.fromMap(r);
  }

  // ---- calling ----
  Future<bool> isEmergency(String n) async =>
      (await _m.invokeMethod<bool>('isEmergency', {'number': n})) ?? false;

  /// returns: direct | dialer | blocked_emergency_dialer
  Future<String> placeCall(String number, {bool direct = true}) async =>
      (await _m.invokeMethod<String>('placeCall', {'number': number, 'direct': direct})) ?? 'dialer';

  /// ভুল নম্বর প্রতিরোধ: বাংলাদেশি মোবাইল (+8801XXXXXXXXX / 01XXXXXXXXX) অথবা আন্তর্জাতিক (+ সহ ৮-১৫ ডিজিট)।
  static String? validate(String raw) {
    final n = raw.replaceAll(RegExp(r'[\s\-()]'), '');
    final bd = RegExp(r'^(\+?880|0)1[3-9]\d{8}$');
    final intl = RegExp(r'^\+\d{8,15}$');
    final shortCode = RegExp(r'^\d{3,5}$'); // 999, 16216 ইত্যাদি
    if (bd.hasMatch(n)) {
      return n.startsWith('+') ? n : (n.startsWith('880') ? '+$n' : n);
    }
    if (intl.hasMatch(n) || shortCode.hasMatch(n)) return n;
    return null;
  }
}
