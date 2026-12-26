import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/theme/app_theme.dart';
import '../../logic/app_state_provider.dart';
import '../../features/archer/archer_live_orb_page.dart';
import '../../features/calling/calling_dashboard_page.dart';
import '../../features/calling/command_parser.dart';

class AiChatScreen extends StatefulWidget {
  const AiChatScreen({super.key});

  @override
  State<AiChatScreen> createState() => _AiChatScreenState();
}

class _AiChatScreenState extends State<AiChatScreen> {
  final _msgCtrl = TextEditingController();

  @override
  void dispose() {
    _msgCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppStateProvider>();
    final strings = AppStrings(app.language);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Expanded(
                child: Text(strings.navChat, style: Theme.of(context).textTheme.headlineMedium),
              ),
              IconButton(
                tooltip: app.language == 'bn' ? 'Archer AI লাইভ' : 'Archer AI Live',
                onPressed: () {
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const ArcherLiveOrbPage(autoStartListening: true),
                    ),
                  );
                },
                icon: const Icon(Icons.auto_awesome_rounded, color: AppColors.primaryPurple),
              ),
              IconButton(
                tooltip: app.language == 'bn' ? 'স্মার্ট কলিং' : 'Smart Calling',
                onPressed: () {
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const CallingDashboardPage()),
                  );
                },
                icon: const Icon(Icons.phone_in_talk_rounded, color: AppColors.success),
              ),
            ],
          ),
        ),
        Expanded(
          child: app.messages.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      strings.assistantRole,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodyMedium,
                    ),
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  itemCount: app.messages.length,
                  itemBuilder: (context, index) {
                    final msg = app.messages[index];
                    final isUser = msg.role == 'user';
                    return Align(
                      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
                      child: Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: const EdgeInsets.all(14),
                        constraints: const BoxConstraints(maxWidth: 320),
                        decoration: BoxDecoration(
                          color: isUser
                              ? AppColors.primaryBlue
                              : Theme.of(context).colorScheme.surface,
                          borderRadius: BorderRadius.circular(18),
                          border: isUser
                              ? null
                              : Border.all(color: Theme.of(context).colorScheme.outline),
                        ),
                        child: Text(
                          msg.content,
                          style: TextStyle(
                            color: isUser ? Colors.white : Theme.of(context).colorScheme.onSurface,
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _msgCtrl,
                  decoration: InputDecoration(hintText: strings.commandPlaceholder),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: () async {
                  final text = _msgCtrl.text.trim();
                  if (text.isEmpty) return;
                  if (CallCommandParser.isExplicitCallCommand(text)) {
                    _msgCtrl.clear();
                    if (context.mounted) {
                      Navigator.of(context).push(
                        MaterialPageRoute<void>(builder: (_) => CallingDashboardPage(initialCommand: text)),
                      );
                    }
                    return;
                  }
                  _msgCtrl.clear();
                  final receipt = await app.sendCommand(text);
                  if (context.mounted && receipt != null) {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(receipt.notice)));
                  }
                },
                child: Text(strings.send),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
