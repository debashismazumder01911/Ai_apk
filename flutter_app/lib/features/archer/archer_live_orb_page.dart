import 'dart:async';
import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';
import '../../core/theme/app_theme.dart';
import '../../logic/app_state_provider.dart';
import '../../services/voice_service.dart';
import '../calling/calling_dashboard_page.dart';
import 'archer_agent_service.dart';
import 'archer_command_engine.dart';

enum _OrbState { idle, listening, thinking, speaking, executing }
enum _AvatarPersona { orb, female, male }

class _AgentLogEntry {
  final String command;
  final String reply;
  final bool success;
  final List<String> actions;
  final DateTime at;

  const _AgentLogEntry({
    required this.command,
    required this.reply,
    required this.success,
    required this.actions,
    required this.at,
  });
}

/// Archer AI / J.A.R.V.I.S.-style Live Voice HUD Console matching the reference demo:
/// - Orb / Female / Male avatar & voice persona switcher
/// - Live bilingual Transcript (YOU <-> জেনি / Archer)
/// - Prominent STOP AI interrupt button (barge-in)
/// - Connected HUD quick nodes (MEMORY / CHAT / TASKS / SETTINGS)
/// - TODAY TASKS live summary & one-tap Briefing, Screenshot, Maps Route, WhatsApp Msg
class ArcherLiveOrbPage extends StatefulWidget {
  final bool autoStartListening;
  final String? initialCommand;

  const ArcherLiveOrbPage({
    super.key,
    this.autoStartListening = false,
    this.initialCommand,
  });

  @override
  State<ArcherLiveOrbPage> createState() => _ArcherLiveOrbPageState();
}

class _ArcherLiveOrbPageState extends State<ArcherLiveOrbPage>
    with SingleTickerProviderStateMixin {
  final NativeAndroidVoiceService _voice = NativeAndroidVoiceService();
  final TextEditingController _inputCtrl = TextEditingController();
  final List<_AgentLogEntry> _logs = [];

  late final AnimationController _pulseCtrl;
  _OrbState _orbState = _OrbState.idle;
  _AvatarPersona _persona = _AvatarPersona.female;
  bool _continuousMode = true;
  bool _autoSendWhatsApp = true;
  bool _accessibilityOn = false;
  bool _notificationsOn = false;
  String _liveTranscript = '';
  String _statusReply = '';
  Timer? _autoRestartTimer;

  @override
  void initState() {
    super.initState();
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    )..repeat(reverse: true);
    _refreshStatus();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (widget.initialCommand != null && widget.initialCommand!.trim().isNotEmpty) {
        _runCommand(widget.initialCommand!.trim());
      } else if (widget.autoStartListening) {
        _startListening();
      }
    });
  }

  @override
  void dispose() {
    _autoRestartTimer?.cancel();
    _pulseCtrl.dispose();
    _voice.stopListening();
    _voice.stopSpeaking();
    _inputCtrl.dispose();
    super.dispose();
  }

  String _lang(BuildContext ctx) => ctx.read<AppStateProvider>().language;
  String _locale(BuildContext ctx) => _lang(ctx) == 'bn' ? 'bn-BD' : 'en-US';

  double _personaPitch() {
    switch (_persona) {
      case _AvatarPersona.male:
        return 0.84;
      case _AvatarPersona.female:
        return 1.06;
      case _AvatarPersona.orb:
        return 0.98;
    }
  }

  Future<void> _refreshStatus() async {
    final snap = await ArcherAgentService.getStatus();
    if (!mounted) return;
    setState(() {
      _accessibilityOn = snap.accessibilityEnabled;
      _notificationsOn = snap.notificationListenerEnabled;
    });
  }

  Future<void> _stopAll() async {
    _autoRestartTimer?.cancel();
    await _voice.stopListening();
    await _voice.stopSpeaking();
    if (mounted) {
      setState(() => _orbState = _OrbState.idle);
    }
  }

  Future<void> _handleOrbTap() async {
    if (_orbState == _OrbState.speaking) {
      await _voice.stopSpeaking();
      await _startListening();
      return;
    }
    if (_orbState == _OrbState.listening) {
      await _voice.stopListening();
      if (mounted) setState(() => _orbState = _OrbState.idle);
      return;
    }
    await _startListening();
  }

  Future<void> _startListening() async {
    _autoRestartTimer?.cancel();
    final isBn = _lang(context) == 'bn';
    final mic = await Permission.microphone.request();
    if (!mic.isGranted) {
      if (mounted) {
        setState(() {
          _orbState = _OrbState.idle;
          _statusReply = isBn
              ? 'কথা বলার জন্য মাইক্রোফোন অনুমতি দিন।'
              : 'Microphone permission is required for voice control.';
        });
      }
      return;
    }

    try {
      setState(() {
        _orbState = _OrbState.listening;
        _liveTranscript = '';
      });
      await _voice.startListening(
        localeId: _locale(context),
        onResult: (words) {
          if (!mounted) return;
          setState(() => _liveTranscript = words);
        },
        onStatus: (status) {
          if (!mounted || status != 'done') return;
          final captured = _liveTranscript.trim();
          if (captured.isNotEmpty) {
            _runCommand(captured);
          } else {
            setState(() => _orbState = _OrbState.idle);
          }
        },
      );
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _orbState = _OrbState.idle;
        _statusReply = isBn
            ? 'ভয়েস রিকগনিশন চালু করা যায়নি।'
            : 'Speech recognition is unavailable on this device.';
      });
    }
  }

  Future<void> _runCommand(String command) async {
    final clean = command.trim();
    if (clean.isEmpty) return;

    await _voice.stopListening();
    await _voice.stopSpeaking();
    final app = context.read<AppStateProvider>();
    final lang = app.language;
    final locale = lang == 'bn' ? 'bn-BD' : 'en-US';
    final userName = app.profile?.displayName ?? app.user?.displayName ?? '';

    setState(() {
      _orbState = _OrbState.executing;
      _liveTranscript = clean;
      _inputCtrl.clear();
    });

    final report = await ArcherCommandEngine.execute(
      rawCommand: clean,
      language: lang,
      context: ArcherBriefingContext(
        userName: userName,
        tasks: app.tasks,
        reminders: app.reminders,
        calendarEvents: app.calendarEvents,
        memories: app.memories,
        autoSendWhatsApp: _autoSendWhatsApp,
      ),
    );

    if (report.saveToFirestoreFallback) {
      await app.sendCommand(clean, inputMode: 'voice');
    }

    if (!mounted) return;
    setState(() {
      _statusReply = report.combinedReply;
      _logs.insert(
        0,
        _AgentLogEntry(
          command: clean,
          reply: report.combinedReply,
          success: report.steps.every((s) => s.success),
          actions: report.steps.map((s) => s.actionLabel).toList(),
          at: DateTime.now(),
        ),
      );
      _orbState = _OrbState.speaking;
    });

    await _voice.speak(
      text: report.combinedReply,
      localeId: locale,
      pitch: _personaPitch(),
    );
    await _refreshStatus();

    if (report.openCallingDashboard && mounted) {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => CallingDashboardPage(initialCommand: report.callingCommand),
        ),
      );
    }

    if (report.needsAccessibilityPrompt && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            lang == 'bn'
                ? 'স্ক্রিন ও হোয়াটসঅ্যাপ অটোমেশনের জন্য Accessibility সার্ভিস চালু করুন।'
                : 'Enable Accessibility Service for screen & WhatsApp automation.',
          ),
          action: SnackBarAction(
            label: lang == 'bn' ? 'চালু করুন' : 'Open',
            onPressed: ArcherAgentService.openAccessibilitySettings,
          ),
        ),
      );
    } else if (report.needsNotificationPrompt && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            lang == 'bn'
                ? 'নোটিফিকেশন পড়তে Notification Access চালু করুন।'
                : 'Enable Notification Access to read alerts.',
          ),
          action: SnackBarAction(
            label: lang == 'bn' ? 'চালু করুন' : 'Open',
            onPressed: ArcherAgentService.openNotificationListenerSettings,
          ),
        ),
      );
    }

    if (!mounted) return;
    final waitMs = (report.combinedReply.length * 55).clamp(1600, 5600);
    _autoRestartTimer?.cancel();
    _autoRestartTimer = Timer(Duration(milliseconds: waitMs), () {
      if (!mounted) return;
      if (_continuousMode && !report.openCallingDashboard) {
        _startListening();
      } else {
        setState(() => _orbState = _OrbState.idle);
      }
    });
  }

  void _openTabAndClose(int tabIndex) {
    context.read<AppStateProvider>().setTabIndex(tabIndex);
    Navigator.of(context).pop();
  }

  void _openPermissionsSheet() {
    final isBn = _lang(context) == 'bn';
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => StatefulBuilder(
        builder: (sheetCtx, setSheetState) => Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isBn ? 'Archer AI পারমিশন ও কন্ট্রোল' : 'Archer AI Permissions & Control',
                style: Theme.of(sheetCtx).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  _accessibilityOn ? Icons.check_circle_rounded : Icons.touch_app_rounded,
                  color: _accessibilityOn ? AppColors.success : AppColors.warning,
                ),
                title: Text(isBn ? 'স্ক্রিন ও WhatsApp অটোমেশন' : 'Screen & WhatsApp Automation'),
                subtitle: Text(
                  isBn
                      ? 'স্ক্রিনশট, WhatsApp মেসেজ, স্ক্রল, ট্যাপ ও টাইপ'
                      : 'Screenshot, auto WhatsApp messages, scroll & tap',
                ),
                trailing: TextButton(
                  onPressed: () {
                    Navigator.pop(sheetCtx);
                    ArcherAgentService.openAccessibilitySettings();
                  },
                  child: Text(_accessibilityOn ? (isBn ? 'চালু' : 'ON') : (isBn ? 'চালু করুন' : 'Enable')),
                ),
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  _notificationsOn ? Icons.check_circle_rounded : Icons.notifications_active_rounded,
                  color: _notificationsOn ? AppColors.success : AppColors.warning,
                ),
                title: Text(isBn ? 'নোটিফিকেশন রিডার' : 'Notification Reader'),
                subtitle: Text(
                  isBn
                      ? 'ইনকামিং WhatsApp ও SMS মেসেজ পড়ে শোনায়'
                      : 'Reads incoming WhatsApp & SMS alerts aloud',
                ),
                trailing: TextButton(
                  onPressed: () {
                    Navigator.pop(sheetCtx);
                    ArcherAgentService.openNotificationListenerSettings();
                  },
                  child: Text(_notificationsOn ? (isBn ? 'চালু' : 'ON') : (isBn ? 'চালু করুন' : 'Enable')),
                ),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _autoSendWhatsApp,
                title: Text(isBn ? 'WhatsApp মেসেজ অটো-সেন্ড' : 'Auto-send WhatsApp messages'),
                subtitle: Text(
                  isBn
                      ? 'চালু থাকলে মেসেজ লিখে নিজেই Send বাটনে চাপ দেবে'
                      : 'When enabled, taps Send automatically after typing',
                ),
                onChanged: (val) {
                  setState(() => _autoSendWhatsApp = val);
                  setSheetState(() {});
                },
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.alarm_rounded, color: AppColors.primaryBlue),
                title: Text(isBn ? 'সঠিক সময়ের রিমাইন্ডার (Exact Alarm)' : 'Exact-Time Reminders'),
                subtitle: Text(
                  isBn
                      ? 'অ্যাপ বন্ধ থাকলেও ঠিক সময়ে অ্যালার্ট দেবে'
                      : 'Triggers local reminders even when closed',
                ),
                trailing: TextButton(
                  onPressed: () {
                    Navigator.pop(sheetCtx);
                    ArcherAgentService.openSystemSettings('alarm');
                  },
                  child: Text(isBn ? 'সেটিংস' : 'Settings'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Color _orbColor() {
    switch (_orbState) {
      case _OrbState.listening:
        return AppColors.success;
      case _OrbState.executing:
        return AppColors.warning;
      case _OrbState.speaking:
        return AppColors.primaryPurple;
      case _OrbState.thinking:
        return AppColors.accentBlueDark;
      case _OrbState.idle:
        return AppColors.primaryBlue;
    }
  }

  IconData _personaIcon() {
    if (_orbState == _OrbState.listening) return Icons.graphic_eq_rounded;
    if (_orbState == _OrbState.executing) return Icons.bolt_rounded;
    switch (_persona) {
      case _AvatarPersona.female:
        return Icons.face_3_rounded;
      case _AvatarPersona.male:
        return Icons.face_6_rounded;
      case _AvatarPersona.orb:
        return Icons.auto_awesome_rounded;
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppStateProvider>();
    final isBn = app.language == 'bn';
    final assistantName = app.profile?.assistantName ?? 'Archer AI';
    final orbColor = _orbColor();
    final pendingTasks = app.tasks.where((t) => t.status != 'completed').toList();

    final quickActions = <(String, IconData, String)>[
      (isBn ? 'স্ক্রিনশট' : 'Screenshot', Icons.screenshot_rounded, isBn ? 'একটা স্ক্রিনশট নেও' : 'take a screenshot'),
      (isBn ? 'সন্ধ্যার ব্রিফিং' : 'Briefing', Icons.newspaper_rounded, isBn ? 'সন্ধ্যার ব্রিফিংটা বলো' : 'evening briefing'),
      (isBn ? 'ম্যাপস দূরত্ব' : 'Maps Route', Icons.map_rounded, isBn ? 'সিলেট থেকে কক্সবাজারের দূরত্ব মেপে দেখাও' : 'distance from Sylhet to Cox\'s Bazar'),
      (isBn ? 'স্ক্রিন পড়ো' : 'Read Screen', Icons.document_scanner_rounded, isBn ? 'স্ক্রিন পড়ো' : 'read screen'),
      (isBn ? 'নোটিফিকেশন' : 'Notifications', Icons.notifications_rounded, isBn ? 'নোটিফিকেশন পড়ো' : 'read notifications'),
      (isBn ? 'টর্চ অন' : 'Torch On', Icons.flashlight_on_rounded, isBn ? 'টর্চ অন করো' : 'turn on flashlight'),
      (isBn ? 'হোম স্ক্রিন' : 'Home', Icons.home_rounded, isBn ? 'এবার হোম স্ক্রিনে যাও' : 'go home'),
      (isBn ? 'স্মার্ট কল' : 'Smart Call', Icons.call_rounded, isBn ? 'কল করো' : 'call'),
    ];

    return Scaffold(
      appBar: AppBar(
        title: Text(isBn ? '$assistantName · Archer AI লাইভ' : '$assistantName · Archer AI Live'),
        actions: [
          IconButton(
            tooltip: isBn ? 'কন্টিনিউয়াস ভয়েস' : 'Continuous Voice',
            onPressed: () => setState(() => _continuousMode = !_continuousMode),
            icon: Icon(
              _continuousMode ? Icons.loop_rounded : Icons.pause_circle_outline_rounded,
              color: _continuousMode ? AppColors.success : null,
            ),
          ),
          IconButton(
            tooltip: isBn ? 'পারমিশন সেটআপ' : 'Permissions',
            onPressed: _openPermissionsSheet,
            icon: Icon(
              Icons.admin_panel_settings_rounded,
              color: (_accessibilityOn && _notificationsOn) ? AppColors.success : AppColors.warning,
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          // Live Transcript Box (matching video's top transcript panel)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                color: Theme.of(context).colorScheme.surface,
                border: Border.all(color: AppColors.primaryBlue.withValues(alpha: 0.28)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          assistantName.toUpperCase(),
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(
                                color: AppColors.primaryPurple,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _statusReply.isEmpty
                              ? (isBn ? 'বলো, আজ কী কাজ করে দেব?' : 'Ready for your next command.')
                              : _statusReply,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          isBn ? 'আপনি' : 'YOU',
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(
                                color: AppColors.success,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _liveTranscript.isEmpty
                              ? (isBn ? 'মাইকে বলুন...' : 'Tap orb to speak...')
                              : _liveTranscript,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.end,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),

          // HUD Row: Connected Quick Nodes + Reactive Avatar Switcher + STOP AI
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(24),
                gradient: LinearGradient(
                  colors: [
                    orbColor.withValues(alpha: 0.14),
                    Theme.of(context).colorScheme.surface,
                  ],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                border: Border.all(color: orbColor.withValues(alpha: 0.32)),
              ),
              child: Row(
                children: [
                  // Left connected HUD nodes: MEMORY / CHAT / TASKS / SETTINGS
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _HudNodeButton(
                        icon: Icons.psychology_rounded,
                        label: isBn ? 'মেমোরি' : 'MEMORY',
                        color: AppColors.primaryBlue,
                        onTap: () => _openTabAndClose(4),
                      ),
                      const SizedBox(height: 6),
                      _HudNodeButton(
                        icon: Icons.chat_rounded,
                        label: isBn ? 'চ্যাট' : 'CHAT',
                        color: AppColors.warning,
                        onTap: () => _openTabAndClose(1),
                      ),
                      const SizedBox(height: 6),
                      _HudNodeButton(
                        icon: Icons.task_alt_rounded,
                        label: isBn ? 'টাস্ক' : 'TASKS',
                        color: AppColors.success,
                        onTap: () => _openTabAndClose(2),
                      ),
                      const SizedBox(height: 6),
                      _HudNodeButton(
                        icon: Icons.settings_rounded,
                        label: isBn ? 'সেটিংস' : 'SETTING',
                        color: AppColors.primaryPurple,
                        onTap: () => _openTabAndClose(5),
                      ),
                    ],
                  ),
                  const SizedBox(width: 12),

                  // Right Avatar Switcher + Reactive Orb + STOP AI
                  Expanded(
                    child: Column(
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            _PersonaChip(
                              label: 'Orb',
                              selected: _persona == _AvatarPersona.orb,
                              onTap: () => setState(() => _persona = _AvatarPersona.orb),
                            ),
                            const SizedBox(width: 4),
                            _PersonaChip(
                              label: 'Female',
                              selected: _persona == _AvatarPersona.female,
                              onTap: () => setState(() => _persona = _AvatarPersona.female),
                            ),
                            const SizedBox(width: 4),
                            _PersonaChip(
                              label: 'Male',
                              selected: _persona == _AvatarPersona.male,
                              onTap: () => setState(() => _persona = _AvatarPersona.male),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        GestureDetector(
                          onTap: _handleOrbTap,
                          child: AnimatedBuilder(
                            animation: _pulseCtrl,
                            builder: (context, _) {
                              final active = _orbState != _OrbState.idle;
                              final scale = active
                                  ? (1.0 + _pulseCtrl.value * 0.11)
                                  : (1.0 + _pulseCtrl.value * 0.03);
                              return Transform.scale(
                                scale: scale,
                                child: Container(
                                  width: 102,
                                  height: 102,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    gradient: RadialGradient(
                                      colors: [
                                        Colors.white.withValues(alpha: 0.9),
                                        orbColor,
                                        orbColor.withValues(alpha: 0.42),
                                      ],
                                    ),
                                    boxShadow: [
                                      BoxShadow(
                                        color: orbColor.withValues(alpha: active ? 0.56 : 0.28),
                                        blurRadius: active ? 30 : 18,
                                        spreadRadius: active ? 6 : 2,
                                      ),
                                    ],
                                  ),
                                  child: Icon(_personaIcon(), color: Colors.white, size: 46),
                                ),
                              );
                            },
                          ),
                        ),
                        const SizedBox(height: 10),
                        FilledButton.icon(
                          onPressed: _stopAll,
                          style: FilledButton.styleFrom(
                            backgroundColor: AppColors.danger,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                            minimumSize: const Size(0, 34),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
                          ),
                          icon: const Icon(Icons.stop_circle_rounded, size: 16),
                          label: const Text('STOP AI', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),

          // Quick Archer Video Actions
          SizedBox(
            height: 40,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: quickActions.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (context, idx) {
                final (label, icon, cmd) = quickActions[idx];
                return ActionChip(
                  avatar: Icon(icon, size: 16, color: AppColors.primaryBlue),
                  label: Text(label),
                  onPressed: () => _runCommand(cmd),
                );
              },
            ),
          ),
          const SizedBox(height: 8),

          // Today Tasks Live Strip (matching video's bottom HUD)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(14),
                color: Theme.of(context).colorScheme.surface,
                border: Border.all(color: AppColors.warning.withValues(alpha: 0.3)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.local_fire_department_rounded, color: AppColors.warning, size: 18),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      pendingTasks.isEmpty
                          ? (isBn ? 'আজ কোনো বাকি কাজ নেই' : 'No pending tasks today')
                          : (isBn
                              ? '${pendingTasks.length}টি বাকি: ${pendingTasks.first.title}'
                              : '${pendingTasks.length} pending: ${pendingTasks.first.title}'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 6),

          // Autonomous Action History
          Expanded(
            child: _logs.isEmpty
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: Text(
                        isBn
                            ? 'চেষ্টা করো: "একটা স্ক্রিনশট নেও", "সিলেট থেকে কক্সবাজারের দূরত্ব মেপে দেখাও", "হোয়াটসঅ্যাপে সামিরকে মেসেজ দাও যে Call me later", "ফেসবুক ওপেন করো", "সন্ধ্যার ব্রিফিং বলো"'
                            : 'Try: "take a screenshot", "distance from Sylhet to Cox\'s Bazar", "send a whatsapp message to Samir saying Call me later", "open Facebook", "evening briefing"',
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                  )
                : ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
                    itemCount: _logs.length,
                    itemBuilder: (context, idx) {
                      final entry = _logs[idx];
                      return Card(
                        margin: const EdgeInsets.only(bottom: 8),
                        child: ListTile(
                          dense: true,
                          leading: Icon(
                            entry.success ? Icons.check_circle_rounded : Icons.error_outline_rounded,
                            color: entry.success ? AppColors.success : AppColors.warning,
                          ),
                          title: Text(entry.command),
                          subtitle: Text(entry.reply),
                        ),
                      );
                    },
                  ),
          ),

          // Bottom Command Composer
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _inputCtrl,
                      textInputAction: TextInputAction.send,
                      onSubmitted: _runCommand,
                      decoration: InputDecoration(
                        hintText: isBn
                            ? 'যে কোনো ভয়েস বা টেক্সট কমান্ড লিখুন...'
                            : 'Type single or chained command...',
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: () => _runCommand(_inputCtrl.text),
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.all(14),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    child: const Icon(Icons.send_rounded),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _HudNodeButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;

  const _HudNodeButton({
    required this.icon,
    required this.label,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: onTap,
      child: Container(
        width: 108,
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(10),
          color: color.withValues(alpha: 0.12),
          border: Border.all(color: color.withValues(alpha: 0.4)),
        ),
        child: Row(
          children: [
            Icon(icon, size: 15, color: color),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: color),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PersonaChip extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;

  const _PersonaChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return ChoiceChip(
      label: Text(label, style: const TextStyle(fontSize: 11)),
      selected: selected,
      onSelected: (_) => onTap(),
      visualDensity: VisualDensity.compact,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      padding: const EdgeInsets.symmetric(horizontal: 4),
    );
  }
}
