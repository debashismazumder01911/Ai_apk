class PhoneEntry {
  final String number;
  final String label;

  const PhoneEntry({
    required this.number,
    required this.label,
  });

  factory PhoneEntry.fromMap(Map<dynamic, dynamic> map) {
    return PhoneEntry(
      number: map['number']?.toString() ?? '',
      label: map['label']?.toString() ?? 'Mobile',
    );
  }
}

class DeviceContact {
  final String id;
  final String name;
  final List<PhoneEntry> phones;
  final bool isFavourite;

  const DeviceContact({
    required this.id,
    required this.name,
    required this.phones,
    this.isFavourite = false,
  });

  DeviceContact copyWith({bool? isFavourite}) {
    return DeviceContact(
      id: id,
      name: name,
      phones: phones,
      isFavourite: isFavourite ?? this.isFavourite,
    );
  }

  factory DeviceContact.fromMap(Map<dynamic, dynamic> map) {
    final rawPhones = map['phones'] as List<dynamic>? ?? const [];
    return DeviceContact(
      id: map['id']?.toString() ?? '',
      name: map['name']?.toString() ?? '',
      isFavourite: map['isFavourite'] == true,
      phones: rawPhones
          .whereType<Map<dynamic, dynamic>>()
          .map(PhoneEntry.fromMap)
          .where((p) => p.number.isNotEmpty)
          .toList(),
    );
  }
}

enum CallLogType { incoming, outgoing, missed, rejected, blocked, unknown }

class CallLogEntry {
  final String name;
  final String number;
  final CallLogType type;
  final DateTime timestamp;
  final int durationSeconds;
  final bool isLocalFallback;

  const CallLogEntry({
    required this.name,
    required this.number,
    required this.type,
    required this.timestamp,
    required this.durationSeconds,
    this.isLocalFallback = false,
  });

  factory CallLogEntry.fromMap(Map<dynamic, dynamic> map, {bool isLocalFallback = false}) {
    final typeStr = map['type']?.toString() ?? 'unknown';
    final dateMillis = (map['dateMillis'] is num) ? (map['dateMillis'] as num).toInt() : 0;
    final dur = (map['durationSeconds'] is num) ? (map['durationSeconds'] as num).toInt() : 0;
    return CallLogEntry(
      name: map['name']?.toString() ?? '',
      number: map['number']?.toString() ?? '',
      type: _parseType(typeStr),
      timestamp: dateMillis > 0
          ? DateTime.fromMillisecondsSinceEpoch(dateMillis)
          : DateTime.now(),
      durationSeconds: dur,
      isLocalFallback: isLocalFallback,
    );
  }

  Map<String, dynamic> toMap() => {
        'name': name,
        'number': number,
        'type': type.name,
        'dateMillis': timestamp.millisecondsSinceEpoch,
        'durationSeconds': durationSeconds,
      };

  static CallLogType _parseType(String raw) {
    switch (raw) {
      case 'incoming':
        return CallLogType.incoming;
      case 'outgoing':
        return CallLogType.outgoing;
      case 'missed':
        return CallLogType.missed;
      case 'rejected':
        return CallLogType.rejected;
      case 'blocked':
        return CallLogType.blocked;
      default:
        return CallLogType.unknown;
    }
  }
}

class CallPermissionStatus {
  final bool callPhone;
  final bool readContacts;
  final bool readPhoneState;
  final bool readCallLog;
  final bool recordAudio;

  const CallPermissionStatus({
    this.callPhone = false,
    this.readContacts = false,
    this.readPhoneState = false,
    this.readCallLog = false,
    this.recordAudio = false,
  });

  bool get canPlaceDirectCall => callPhone;
  bool get canReadContacts => readContacts;
  bool get canTrackCallState => readPhoneState;
  bool get canReadCallLog => readCallLog;
  bool get allCoreGranted => callPhone && readContacts && readPhoneState;

  factory CallPermissionStatus.fromMap(Map<dynamic, dynamic> map) {
    return CallPermissionStatus(
      callPhone: map['callPhone'] == true,
      readContacts: map['readContacts'] == true,
      readPhoneState: map['readPhoneState'] == true,
      readCallLog: map['readCallLog'] == true,
      recordAudio: map['recordAudio'] == true,
    );
  }
}

enum CallRuntimeState {
  idle,
  resolving,
  confirming,
  dialing,
  ringing,
  inCall,
  ended,
  busy,
  failed,
}

class CallStateEvent {
  final CallRuntimeState state;
  final String number;
  final int durationSeconds;
  final DateTime timestamp;

  const CallStateEvent({
    required this.state,
    required this.number,
    required this.durationSeconds,
    required this.timestamp,
  });

  factory CallStateEvent.fromMap(Map<dynamic, dynamic> map) {
    final rawState = map['state']?.toString() ?? 'idle';
    final ts = (map['timestamp'] is num) ? (map['timestamp'] as num).toInt() : 0;
    final dur = (map['durationSeconds'] is num) ? (map['durationSeconds'] as num).toInt() : 0;
    return CallStateEvent(
      state: _mapState(rawState),
      number: map['number']?.toString() ?? '',
      durationSeconds: dur,
      timestamp: ts > 0 ? DateTime.fromMillisecondsSinceEpoch(ts) : DateTime.now(),
    );
  }

  static CallRuntimeState _mapState(String raw) {
    switch (raw) {
      case 'dialing':
        return CallRuntimeState.dialing;
      case 'ringing':
        return CallRuntimeState.ringing;
      case 'offhook':
        return CallRuntimeState.inCall;
      case 'ended':
        return CallRuntimeState.ended;
      case 'busy':
        return CallRuntimeState.busy;
      case 'failed':
        return CallRuntimeState.failed;
      default:
        return CallRuntimeState.idle;
    }
  }
}

class CallCommandIntent {
  final bool isCallCommand;
  final bool useLastCalled;
  final bool useDialerOnly;
  final String targetName;
  final String phoneNumber;

  const CallCommandIntent({
    required this.isCallCommand,
    this.useLastCalled = false,
    this.useDialerOnly = false,
    this.targetName = '',
    this.phoneNumber = '',
  });
}

enum CallPlacementStatus {
  placedDirect,
  openedDialer,
  permissionRequired,
  emergencyBlocked,
  invalidNumber,
  failed,
}

class CallPlacementResult {
  final CallPlacementStatus status;
  final String number;
  final bool emergencyBlocked;

  const CallPlacementResult({
    required this.status,
    required this.number,
    this.emergencyBlocked = false,
  });

  factory CallPlacementResult.fromMap(Map<dynamic, dynamic> map) {
    final raw = map['status']?.toString() ?? 'failed';
    final status = switch (raw) {
      'placed_direct' => CallPlacementStatus.placedDirect,
      'opened_dialer' => CallPlacementStatus.openedDialer,
      'permission_required' => CallPlacementStatus.permissionRequired,
      'emergency_blocked' => CallPlacementStatus.emergencyBlocked,
      'invalid_number' => CallPlacementStatus.invalidNumber,
      _ => CallPlacementStatus.failed,
    };
    return CallPlacementResult(
      status: status,
      number: map['number']?.toString() ?? '',
      emergencyBlocked: map['emergencyBlocked'] == true,
    );
  }
}

class PendingCallConfirmation {
  final String contactName;
  final String phoneNumber;
  final String phoneLabel;
  final bool isEmergency;
  final bool useDialerOnly;
  final List<DeviceContact> ambiguousContacts;
  final DeviceContact? selectedContactForNumbers;

  const PendingCallConfirmation({
    this.contactName = '',
    this.phoneNumber = '',
    this.phoneLabel = '',
    this.isEmergency = false,
    this.useDialerOnly = false,
    this.ambiguousContacts = const [],
    this.selectedContactForNumbers,
  });

  bool get needsContactChoice => ambiguousContacts.length > 1;
  bool get needsNumberChoice =>
      selectedContactForNumbers != null &&
      selectedContactForNumbers!.phones.length > 1 &&
      phoneNumber.isEmpty;
  bool get isReadyToConfirm => phoneNumber.isNotEmpty && !needsContactChoice && !needsNumberChoice;
}
