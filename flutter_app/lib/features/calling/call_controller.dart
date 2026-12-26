import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:permission_handler/permission_handler.dart';
import 'call_models.dart';
import 'call_service.dart';
import 'command_parser.dart';

/// UI থেকে ব্যবহারকারীর সিদ্ধান্ত নেওয়ার ইন্টারফেস
abstract class CallUiDelegate {
  Future<CallContact?> pickContact(List<CallContact> options);
  Future<String?> pickNumber(CallContact c);
  Future<String?> askNumber(String prompt);
  Future<bool> confirm(String name, String number, {bool emergency = false});
}

class CallController extends ChangeNotifier {
  final CallService service;
  final FlutterTts _tts = FlutterTts();
  CallController({CallService? service}) : service = service ?? CallService() {
    _initTts();
  }

  CallPhase phase = CallPhase.idle;
  String status = 'প্রস্তুত';
  List<CallLogEntry> recents = [];
  List<CallContact> favourites = [];
  bool permissionsPermanentlyDenied = false;

  StreamSubscription<String>? _sub;
  Timer? _noStartTimer;
  bool _sawOffhook = false;
  String _lastDialedNumber = '';

  Future<void> _initTts() async {
    try {
      final ok = await _tts.isLanguageAvailable('bn-BD');
      await _tts.setLanguage(ok == true ? 'bn-BD' : 'en-US');
      await _tts.setSpeechRate(0.45);
    } catch (_) {
      // Ignore if device TTS engine is not ready
    }
  }

  Future<void> say(String t) async {
    _set(null, t);
    try {
      await _tts.stop();
      await _tts.speak(t);
    } catch (_) {}
  }

  void _set(CallPhase? p, String s) {
    if (p != null) phase = p;
    status = s;
    notifyListeners();
  }

  // ---------- permissions ----------
  Future<bool> _ensureContacts() async {
    if (await service.hasContacts) return true;
    await say('পরিচিতি দেখার অনুমতি প্রয়োজন।');
    final s = await service.requestContacts();
    if (s.isPermanentlyDenied) {
      permissionsPermanentlyDenied = true;
      notifyListeners();
    }
    return s.isGranted;
  }

  Future<bool> _ensurePhone() async {
    if (await service.hasPhone) return true;
    await say('কল করার অনুমতি প্রয়োজন।');
    final s = await service.requestPhone();
    if (s.isPermanentlyDenied) {
      permissionsPermanentlyDenied = true;
      notifyListeners();
    }
    return s.isGranted;
  }

  // ---------- dashboard data ----------
  Future<void> refresh() async {
    try {
      if (await service.hasContacts) favourites = await service.favorites();
    } catch (_) {}
    try {
      if (await service.hasPhone) recents = await service.recentCalls();
    } catch (_) {}
    notifyListeners();
  }

  Future<List<CallContact>> search(String q) async {
    if (q.trim().isEmpty || !await _ensureContacts()) return [];
    return service.searchContacts(q.trim());
  }

  // ---------- main entry: voice or text command ----------
  Future<void> handleCommand(String text, CallUiDelegate ui) async {
    if (phase == CallPhase.dialing || phase == CallPhase.connected) {
      await say('একটি কল ইতিমধ্যে চলছে।');
      return;
    }
    _set(CallPhase.resolving, 'কমান্ড বোঝা হচ্ছে...');
    final intent = CallCommandParser.parse(text);
    String? name;
    String? number;

    switch (intent.kind) {
      case CallIntentKind.byNumber:
        number = intent.number;
        break;

      case CallIntentKind.lastDialed:
        if (!await _ensurePhone()) return _fail('কল করার অনুমতি পাওয়া যায়নি।');
        final last = await service.lastDialed();
        if (last == null || last.number.isEmpty) return _fail('আগের কোনো আউটগোয়িং কল পাওয়া যায়নি।');
        name = last.name.isEmpty ? null : last.name;
        number = last.number;
        await say('শেষ কলের নম্বরটি পেয়েছি।');
        break;

      case CallIntentKind.byName:
        if (!await _ensureContacts()) {
          return _fail('পরিচিতির অনুমতি ছাড়া নাম দিয়ে কল করা যাবে না। নম্বর বলতে পারেন।');
        }
        final found = <String, CallContact>{};
        for (final t in intent.searchTerms) {
          for (final c in await service.searchContacts(t)) {
            found[c.id] = c;
          }
        }
        CallContact? chosen;
        if (found.isEmpty) {
          await say('${intent.name} নামে কোনো পরিচিতি পাইনি। মোবাইল নম্বর দিন।');
          number = await ui.askNumber('"${intent.name}"-এর মোবাইল নম্বর লিখুন');
          name = intent.name;
        } else {
          if (found.length == 1) {
            chosen = found.values.first;
          } else {
            await say('একই নামে একাধিক পরিচিতি আছে। কাকে কল করব?');
            chosen = await ui.pickContact(found.values.toList());
          }
          if (chosen == null) return _fail('কল বাতিল করা হয়েছে।');
          name = chosen.name;
          number = chosen.numbers.length == 1 ? chosen.numbers.first : await ui.pickNumber(chosen);
          if (number != null) await say('আমি ${chosen.name}-এর নম্বর খুঁজে পেয়েছি।');
        }
        break;

      case CallIntentKind.unknown:
        return _fail('কাকে কল করব বুঝতে পারিনি। আবার বলুন।');
    }

    if (number == null || number.trim().isEmpty) return _fail('কল বাতিল করা হয়েছে।');
    await placeWithConfirmation(name, number, ui);
  }

  /// সব পথ (কমান্ড, রিসেন্ট, ফেভারিট, সার্চ) শেষে এখানেই আসে - কনফার্মেশন ছাড়া কল হয় না।
  Future<void> placeWithConfirmation(String? name, String rawNumber, CallUiDelegate ui) async {
    final number = CallService.validate(rawNumber);
    if (number == null) return _fail('নম্বরটি সঠিক মনে হচ্ছে না: $rawNumber');

    final emergency = await service.isEmergency(number);
    _set(CallPhase.confirming, 'নিশ্চিতকরণের অপেক্ষায়...');
    await say(emergency
        ? 'এটি জরুরি নম্বর। অ্যাপ থেকে স্বয়ংক্রিয় কল করা যাবে না, শুধু ডায়ালার খুলব।'
        : 'আপনি কি ${name ?? 'এই নম্বরে'} $number নম্বরে কল করতে চান?');
    final ok = await ui.confirm(name ?? number, number, emergency: emergency);
    if (!ok) return _fail('কল বাতিল করা হয়েছে।');

    final hasPerm = await _ensurePhone();
    await _startTracking();
    try {
      await say('আপনার কলটি শুরু করছি।');
      _lastDialedNumber = number;
      final mode = await service.placeCall(number, direct: hasPerm);
      _set(
        CallPhase.dialing,
        mode == 'direct' ? 'ডায়াল হচ্ছে...' : 'ডায়ালার খোলা হয়েছে, কল বাটন চাপুন',
      );
      _noStartTimer?.cancel();
      _noStartTimer = Timer(Duration(seconds: mode == 'direct' ? 12 : 60), () {
        if (!_sawOffhook && phase == CallPhase.dialing) {
          _stopTracking();
          _fail('কলটি সম্পন্ন করা সম্ভব হয়নি।');
        }
      });
    } catch (_) {
      _stopTracking();
      _fail('কলটি সম্পন্ন করা সম্ভব হয়নি।');
    }
  }

  // ---------- call state tracking ----------
  Future<void> _startTracking() async {
    _sawOffhook = false;
    await _sub?.cancel();
    if (!await service.hasPhone) return; // READ_PHONE_STATE ছাড়া স্ট্যাটাস ট্র্যাক হবে না
    _sub = service.callState.listen(_onState, onError: (_) {});
  }

  void _stopTracking() {
    _noStartTimer?.cancel();
    _sub?.cancel();
    _sub = null;
  }

  Future<void> _onState(String s) async {
    if (s == 'offhook') {
      _sawOffhook = true;
      _noStartTimer?.cancel();
      _set(CallPhase.connected, 'কল চলছে');
    } else if (s == 'idle' && _sawOffhook) {
      _stopTracking();
      _set(CallPhase.ended, 'কল শেষ হয়েছে');
      await Future.delayed(const Duration(milliseconds: 1500));
      try {
        final e = await service.latestLogEntry();
        if (e != null && e.type == 2 && e.duration == 0 && _tail(e.number) == _tail(_lastDialedNumber)) {
          // Android তৃতীয় পক্ষের অ্যাপকে "busy" সিগন্যাল দেয় না; লগে duration=0 থাকলে অনুমান করা হয়।
          await say('কলটি রিসিভ হয়নি অথবা নম্বরটি ব্যস্ত ছিল।');
        } else {
          await say('কল শেষ হয়েছে।');
        }
      } catch (_) {
        await say('কল শেষ হয়েছে।');
      }
      refresh();
    }
  }

  String _tail(String n) {
    final d = n.replaceAll(RegExp(r'\D'), '');
    return d.length > 9 ? d.substring(d.length - 9) : d;
  }

  void _fail(String msg) {
    _set(CallPhase.failed, msg);
    say(msg);
  }

  void reset() {
    _stopTracking();
    _set(CallPhase.idle, 'প্রস্তুত');
  }

  @override
  void dispose() {
    _stopTracking();
    _tts.stop();
    super.dispose();
  }
}
