class CallContact {
  final String id, name;
  final bool starred;
  final List<String> numbers;
  CallContact(this.id, this.name, this.starred, this.numbers);
  factory CallContact.fromMap(Map m) => CallContact(
        m['id'].toString(),
        (m['name'] ?? '').toString(),
        m['starred'] == true,
        List<String>.from(m['numbers'] ?? const []),
      );
}

class CallLogEntry {
  final String number, name;
  final int type; // 1 incoming, 2 outgoing, 3 missed, 5 rejected
  final DateTime date;
  final int duration;
  CallLogEntry(this.number, this.name, this.type, this.date, this.duration);
  factory CallLogEntry.fromMap(Map m) => CallLogEntry(
        (m['number'] ?? '').toString(),
        (m['name'] ?? '').toString(),
        (m['type'] as num?)?.toInt() ?? 0,
        DateTime.fromMillisecondsSinceEpoch((m['date'] as num?)?.toInt() ?? 0),
        (m['duration'] as num?)?.toInt() ?? 0,
      );
  String get title => name.isNotEmpty ? name : number;
}

enum CallPhase { idle, resolving, confirming, dialing, connected, ended, failed }
