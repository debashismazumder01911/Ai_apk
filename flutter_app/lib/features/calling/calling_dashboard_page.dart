import 'package:flutter/material.dart';
import 'package:speech_to_text/speech_to_text.dart' as stt;
import 'call_controller.dart';
import 'call_models.dart';

/// বিদ্যমান অ্যাপের থিম (Theme.of(context)) ব্যবহার করে, তাই ডার্ক/লাইট দুটোতেই মানানসই।
class CallingDashboardPage extends StatefulWidget {
  final String? initialCommand;
  const CallingDashboardPage({super.key, this.initialCommand});
  @override
  State<CallingDashboardPage> createState() => _CallingDashboardPageState();
}

class _CallingDashboardPageState extends State<CallingDashboardPage> implements CallUiDelegate {
  final _ctrl = CallController();
  final _cmd = TextEditingController();
  final _search = TextEditingController();
  final _speech = stt.SpeechToText();
  bool _listening = false, _bangla = true;
  List<CallContact> _results = [];

  @override
  void initState() {
    super.initState();
    _ctrl.refresh();
    final seed = widget.initialCommand?.trim();
    if (seed != null && seed.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _run(seed);
      });
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    _cmd.dispose();
    _search.dispose();
    _speech.stop();
    super.dispose();
  }

  // ---------- CallUiDelegate ----------
  @override
  Future<CallContact?> pickContact(List<CallContact> options) => showModalBottomSheet<CallContact>(
        context: context,
        builder: (c) => ListView(shrinkWrap: true, children: [
          const ListTile(title: Text('কাকে কল করবেন?', style: TextStyle(fontWeight: FontWeight.bold))),
          for (final o in options)
            ListTile(
              leading: const Icon(Icons.person),
              title: Text(o.name),
              subtitle: Text(o.numbers.join(' • ')),
              onTap: () => Navigator.pop(c, o),
            ),
        ]),
      );

  @override
  Future<String?> pickNumber(CallContact c) => showModalBottomSheet<String>(
        context: context,
        builder: (x) => ListView(shrinkWrap: true, children: [
          ListTile(title: Text('${c.name}-এর কোন নম্বরে?', style: const TextStyle(fontWeight: FontWeight.bold))),
          for (final n in c.numbers)
            ListTile(leading: const Icon(Icons.phone), title: Text(n), onTap: () => Navigator.pop(x, n)),
        ]),
      );

  @override
  Future<String?> askNumber(String prompt) async {
    final t = TextEditingController();
    final res = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(prompt),
        content: TextField(
          controller: t,
          keyboardType: TextInputType.phone,
          autofocus: true,
          decoration: const InputDecoration(hintText: '01XXXXXXXXX'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('বাতিল')),
          FilledButton(onPressed: () => Navigator.pop(c, t.text.trim()), child: const Text('ঠিক আছে')),
        ],
      ),
    );
    t.dispose();
    return res;
  }

  @override
  Future<bool> confirm(String name, String number, {bool emergency = false}) async {
    final r = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        icon: Icon(emergency ? Icons.warning_amber_rounded : Icons.phone_in_talk, size: 36),
        title: const Text('কল নিশ্চিত করুন'),
        content: Text(emergency
            ? 'এটি জরুরি নম্বর ($number)। অ্যাপ নিজে কল করবে না; ডায়ালার খুলবে, আপনি নিজে কল বাটন চাপবেন।'
            : 'আপনি কি $name-কে $number নম্বরে কল করতে চান?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton.icon(
            onPressed: () => Navigator.pop(c, true),
            icon: const Icon(Icons.call),
            label: Text(emergency ? 'Open Dialer' : 'Confirm & Call'),
          ),
        ],
      ),
    );
    return r ?? false;
  }

  // ---------- actions ----------
  Future<void> _run(String text) async {
    if (text.trim().isEmpty) return;
    _cmd.clear();
    await _ctrl.handleCommand(text, this);
  }

  Future<void> _mic() async {
    if (_listening) {
      await _speech.stop();
      setState(() => _listening = false);
      return;
    }
    final ok = await _speech.initialize(onError: (_) => setState(() => _listening = false));
    if (!ok) {
      _ctrl.say('ভয়েস ইনপুটের অনুমতি বা সুবিধা পাওয়া যায়নি।');
      return;
    }
    setState(() => _listening = true);
    await _speech.listen(
      localeId: _bangla ? 'bn_BD' : 'en_US',
      listenOptions: stt.SpeechListenOptions(partialResults: true),
      onResult: (r) {
        _cmd.text = r.recognizedWords;
        if (r.finalResult) {
          setState(() => _listening = false);
          _run(r.recognizedWords);
        }
      },
    );
  }

  Future<void> _onSearch(String q) async {
    final r = await _ctrl.search(q);
    if (mounted) setState(() => _results = r);
  }

  Future<void> _callContact(CallContact c) async {
    final n = c.numbers.length == 1 ? c.numbers.first : await pickNumber(c);
    if (n != null) await _ctrl.placeWithConfirmation(c.name, n, this);
  }

  Color _statusColor(BuildContext ctx) {
    final cs = Theme.of(ctx).colorScheme;
    switch (_ctrl.phase) {
      case CallPhase.failed:
        return cs.error;
      case CallPhase.connected:
        return Colors.green;
      case CallPhase.dialing:
      case CallPhase.resolving:
      case CallPhase.confirming:
        return cs.primary;
      default:
        return cs.outline;
    }
  }

  IconData _typeIcon(int t) =>
      t == 1 ? Icons.call_received : t == 2 ? Icons.call_made : (t == 3 || t == 5) ? Icons.call_missed : Icons.call;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('কলিং ড্যাশবোর্ড')),
      body: ListenableBuilder(
        listenable: _ctrl,
        builder: (context, _) => RefreshIndicator(
          onRefresh: _ctrl.refresh,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            // Call status indicator
            Card(
              child: ListTile(
                leading: Icon(Icons.circle, color: _statusColor(context), size: 14),
                title: Text(_ctrl.status),
                trailing:
                    _ctrl.phase == CallPhase.idle ? null : IconButton(icon: const Icon(Icons.close), onPressed: _ctrl.reset),
              ),
            ),
            if (_ctrl.permissionsPermanentlyDenied)
              Card(
                color: Theme.of(context).colorScheme.errorContainer,
                child: ListTile(
                  title: const Text('অনুমতি বন্ধ করা আছে'),
                  subtitle: const Text('Settings থেকে Contacts ও Phone অনুমতি চালু করুন।'),
                  trailing: TextButton(onPressed: _ctrl.service.openSettings, child: const Text('Settings')),
                ),
              ),
            const SizedBox(height: 8),
            // Voice / text command
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _cmd,
                  onSubmitted: _run,
                  decoration: InputDecoration(
                    hintText: 'যেমন: রহিমকে কল করো / Call Dad',
                    border: const OutlineInputBorder(),
                    suffixIcon: IconButton(icon: const Icon(Icons.send), onPressed: () => _run(_cmd.text)),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(onPressed: _mic, icon: Icon(_listening ? Icons.stop : Icons.mic)),
            ]),
            Align(
              alignment: Alignment.centerLeft,
              child: SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: true, label: Text('বাংলা')),
                  ButtonSegment(value: false, label: Text('English')),
                ],
                selected: {_bangla},
                onSelectionChanged: (s) => setState(() => _bangla = s.first),
              ),
            ),
            const SizedBox(height: 16),
            // Favourites
            if (_ctrl.favourites.isNotEmpty) ...[
              Text('প্রিয় পরিচিতি', style: Theme.of(context).textTheme.titleMedium),
              SizedBox(
                height: 90,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  for (final f in _ctrl.favourites)
                    Padding(
                      padding: const EdgeInsets.only(right: 12, top: 8),
                      child: InkWell(
                        onTap: () => _callContact(f),
                        child: Column(children: [
                          CircleAvatar(radius: 26, child: Text(f.name.isEmpty ? '?' : f.name.characters.first)),
                          const SizedBox(height: 4),
                          SizedBox(
                            width: 64,
                            child: Text(f.name, maxLines: 1, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center),
                          ),
                        ]),
                      ),
                    ),
                ]),
              ),
              const SizedBox(height: 8),
            ],
            // Search contact
            TextField(
              controller: _search,
              onChanged: _onSearch,
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'কন্টাক্ট খুঁজুন',
                border: OutlineInputBorder(),
              ),
            ),
            for (final c in _results.take(10))
              ListTile(
                leading: const Icon(Icons.person),
                title: Text(c.name),
                subtitle: Text(c.numbers.join(' • ')),
                trailing: const Icon(Icons.call),
                onTap: () => _callContact(c),
              ),
            const SizedBox(height: 16),
            // Recent calls
            Text('সাম্প্রতিক কল', style: Theme.of(context).textTheme.titleMedium),
            if (_ctrl.recents.isEmpty)
              const Padding(
                padding: EdgeInsets.all(12),
                child: Text('কোনো কল হিস্ট্রি নেই (অথবা Phone অনুমতি দেওয়া হয়নি)।'),
              ),
            for (final r in _ctrl.recents)
              ListTile(
                leading: Icon(_typeIcon(r.type)),
                title: Text(r.title),
                subtitle: Text(
                  '${r.number} • ${r.date.day}/${r.date.month} ${r.date.hour.toString().padLeft(2, '0')}:${r.date.minute.toString().padLeft(2, '0')}',
                ),
                onTap: () => _ctrl.placeWithConfirmation(r.name.isEmpty ? null : r.name, r.number, this),
              ),
          ]),
        ),
      ),
    );
  }
}
