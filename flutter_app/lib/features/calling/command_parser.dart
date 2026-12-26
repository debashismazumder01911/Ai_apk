enum CallIntentKind { byName, byNumber, lastDialed, unknown }

class CallIntent {
  final CallIntentKind kind;
  final String? name;
  final String? number;
  final List<String> searchTerms;
  CallIntent(this.kind, {this.name, this.number, this.searchTerms = const []});
}

/// বাংলা ও ইংরেজি কল কমান্ড বিশ্লেষণ। নেটওয়ার্ক বা সার্ভার লাগে না।
class CallCommandParser {
  static const _bn = '০১২৩৪৫৬৭৮৯';

  static String normalizeDigits(String s) {
    final b = StringBuffer();
    for (final r in s.runes) {
      final ch = String.fromCharCode(r);
      final i = _bn.indexOf(ch);
      b.write(i >= 0 ? '$i' : ch);
    }
    return b.toString();
  }

  /// সম্পর্কের শব্দ -> কন্টাক্টে যে নামগুলোতে থাকতে পারে
  static const Map<String, List<String>> relations = {
    'বাবা': ['বাবা', 'আব্বু', 'আব্বা', 'abbu', 'abba', 'baba', 'dad', 'father'],
    'আব্বু': ['বাবা', 'আব্বু', 'আব্বা', 'abbu', 'abba', 'baba', 'dad', 'father'],
    'মা': ['মা', 'আম্মু', 'আম্মা', 'ammu', 'amma', 'maa', 'mom', 'mother'],
    'আম্মু': ['মা', 'আম্মু', 'আম্মা', 'ammu', 'amma', 'maa', 'mom', 'mother'],
    'dad': ['বাবা', 'আব্বু', 'abbu', 'baba', 'dad', 'father'],
    'father': ['বাবা', 'আব্বু', 'abbu', 'baba', 'dad', 'father'],
    'mom': ['মা', 'আম্মু', 'ammu', 'maa', 'mom', 'mother'],
    'mother': ['মা', 'আম্মু', 'ammu', 'maa', 'mom', 'mother'],
    'ভাই': ['ভাই', 'bhai', 'brother'],
    'বোন': ['বোন', 'apu', 'আপু', 'sister'],
    'আপু': ['আপু', 'বোন', 'apu', 'sister'],
    'স্ত্রী': ['স্ত্রী', 'wife', 'বউ'],
    'wife': ['স্ত্রী', 'wife', 'বউ'],
  };

  static final _lastRe = RegExp(
      r'(শেষ\s*(যে)?\s*(নম্বর|নাম্বার|কল)|সর্বশেষ|last\s*(called|dialed|number|call)|redial)',
      caseSensitive: false);
  static final _numRe = RegExp(r'\+?\d[\d\s\-]{4,}\d');

  static final List<String> _noise = ([
    'কল করো', 'কল করুন', 'কল দাও', 'কল দিন', 'ফোন করো', 'ফোন করুন', 'ফোন দাও', 'ফোন দিন',
    'কথা বলতে চাই', 'কথা বলব', 'কথা বলবো', 'নম্বরে', 'নাম্বারে', 'নম্বর', 'নাম্বার',
    'আমার', 'একটু', 'প্লিজ', 'দয়া করে', 'কল', 'ফোন',
    'please', 'call', 'phone', 'dial', 'ring', 'to', 'my', 'the', 'number', 'on',
  ]..sort((a, b) => b.length.compareTo(a.length)));

  static CallIntent parse(String raw) {
    final text = normalizeDigits(raw.trim());
    if (text.isEmpty) return CallIntent(CallIntentKind.unknown);

    if (_lastRe.hasMatch(text)) return CallIntent(CallIntentKind.lastDialed);

    final m = _numRe.firstMatch(text);
    if (m != null) {
      final n = m.group(0)!.replaceAll(RegExp(r'[\s\-]'), '');
      return CallIntent(CallIntentKind.byNumber, number: n);
    }

    var t = text.toLowerCase();
    for (final w in _noise) {
      t = t.replaceAll(RegExp(w.length > 3 && RegExp(r'^[a-z ]+$').hasMatch(w) ? '\\b$w\\b' : w), ' ');
    }
    t = t.replaceAll(RegExp(r'[।.,!?]'), ' ').trim();
    // বাংলা বিভক্তি: রহিমকে -> রহিম
    t = t
        .split(RegExp(r'\s+'))
        .map((w) {
          if (w.length > 3 && w.endsWith('কে')) return w.substring(0, w.length - 2);
          return w;
        })
        .where((w) => w.isNotEmpty)
        .join(' ');
    if (t.isEmpty) return CallIntent(CallIntentKind.unknown);

    final terms = <String>{t, ...(relations[t] ?? const [])}.toList();
    return CallIntent(CallIntentKind.byName, name: t, searchTerms: terms);
  }

  static final _callVerbRe = RegExp(
    r'(কল|ফোন|ডায়াল|ডায়াল|কথা বল|\bcall\b|\bphone\b|\bdial\b|\bring\b)',
    caseSensitive: false,
  );

  /// Returns true only when text explicitly requests a regular phone call,
  /// preventing general chat commands from hijacking Home/AI Chat screens.
  static bool isExplicitCallCommand(String raw) {
    final text = normalizeDigits(raw.trim());
    if (text.isEmpty) return false;
    final lower = text.toLowerCase();
    if (lower.contains('whatsapp') ||
        lower.contains('হোয়াটসঅ্যাপ') ||
        lower.contains('হোয়াটসঅ্যাপ')) {
      return false;
    }
    if (_lastRe.hasMatch(text)) return true;
    final purePhone = RegExp(r'^[\+\d][\d\s\-]{4,}\d$').hasMatch(text);
    if (purePhone) return true;
    return _callVerbRe.hasMatch(text);
  }
}
