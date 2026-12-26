import '../features/archer/archer_agent_service.dart';

/// Android Notification & Background Scheduling service contract.
/// Prepared for Phase 2 integration with `flutter_local_notifications` and `workmanager`.
abstract class NotificationService {
  Future<void> initialize();
  Future<void> scheduleReminderNotification({
    required String reminderId,
    required String title,
    required DateTime scheduledAt,
  });
  Future<void> cancelReminderNotification(String reminderId);
}

class Phase1NotificationService implements NotificationService {
  @override
  Future<void> initialize() async {}

  @override
  Future<void> scheduleReminderNotification({
    required String reminderId,
    required String title,
    required DateTime scheduledAt,
  }) async {}

  @override
  Future<void> cancelReminderNotification(String reminderId) async {}
}

/// Real Android AlarmManager-backed exact-time reminder notification scheduler.
class AndroidAlarmNotificationService implements NotificationService {
  int _toIntId(String reminderId) => reminderId.hashCode & 0x7FFFFFFF;

  @override
  Future<void> initialize() async {}

  @override
  Future<void> scheduleReminderNotification({
    required String reminderId,
    required String title,
    required DateTime scheduledAt,
  }) async {
    await ArcherAgentService.scheduleExactReminder(
      id: _toIntId(reminderId),
      title: 'Personal AI Agent',
      body: title,
      triggerAt: scheduledAt,
    );
  }

  @override
  Future<void> cancelReminderNotification(String reminderId) async {
    await ArcherAgentService.cancelExactReminder(_toIntId(reminderId));
  }
}
