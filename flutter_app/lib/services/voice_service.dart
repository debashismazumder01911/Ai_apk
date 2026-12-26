import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';

/// Voice Recognition (STT) & Text-to-Speech (TTS) service contract.
/// Prepared for Phase 2 integration with `speech_to_text` and `flutter_tts`
/// supporting both `bn-BD` (Bengali) and `en-US` (English) locales.
abstract class VoiceService {
  Future<bool> isAvailable();
  Future<void> startListening({required String localeId, required void Function(String text) onResult});
  Future<void> stopListening();
  Future<void> speak({required String text, required String localeId});
}

class Phase1VoiceService implements VoiceService {
  @override
  Future<bool> isAvailable() async => false;

  @override
  Future<void> startListening({
    required String localeId,
    required void Function(String text) onResult,
  }) async {
    throw UnsupportedError('Voice recognition plugin connects in Phase 2.');
  }

  @override
  Future<void> stopListening() async {}

  @override
  Future<void> speak({required String text, required String localeId}) async {
    throw UnsupportedError('Text-to-speech plugin connects in Phase 2.');
  }
}

/// Real Android native Speech-to-Text (`bn-BD` / `en-US`) and Text-to-Speech service.
class NativeAndroidVoiceService implements VoiceService {
  final SpeechToText _stt = SpeechToText();
  final FlutterTts _tts = FlutterTts();
  bool _sttInitialized = false;
  bool _ttsConfigured = false;

  bool get isListening => _stt.isListening;

  Future<void> _ensureTtsConfigured(String localeId) async {
    if (!_ttsConfigured) {
      await _tts.setSpeechRate(0.46);
      await _tts.setPitch(1.02);
      await _tts.setVolume(1.0);
      await _tts.awaitSpeakCompletion(false);
      _ttsConfigured = true;
    }
    try {
      await _tts.setLanguage(localeId);
    } catch (_) {
      // Fallback gracefully if bn-BD voice pack is missing on the device
      try {
        await _tts.setLanguage(localeId.startsWith('bn') ? 'bn-IN' : 'en-US');
      } catch (_) {
        // Use device default TTS locale
      }
    }
  }

  @override
  Future<bool> isAvailable() async {
    try {
      if (!_sttInitialized) {
        _sttInitialized = await _stt.initialize();
      }
      return _sttInitialized;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> startListening({
    required String localeId,
    required void Function(String text) onResult,
    void Function(String status)? onStatus,
  }) async {
    final ready = await isAvailable();
    if (!ready) {
      throw StateError('Speech recognition is unavailable on this device.');
    }
    await stopSpeaking();
    await _stt.listen(
      localeId: localeId,
      listenOptions: SpeechListenOptions(
        partialResults: true,
        cancelOnError: true,
        listenMode: ListenMode.confirmation,
      ),
      onResult: (result) {
        onResult(result.recognizedWords);
        if (result.finalResult && onStatus != null) {
          onStatus('done');
        }
      },
    );
  }

  @override
  Future<void> stopListening() async {
    try {
      if (_stt.isListening) {
        await _stt.stop();
      }
    } catch (_) {
      // ignore stop errors
    }
  }

  @override
  Future<void> speak({
    required String text,
    required String localeId,
    double pitch = 1.02,
  }) async {
    final clean = text.trim();
    if (clean.isEmpty) return;
    try {
      await _ensureTtsConfigured(localeId);
      await _tts.setPitch(pitch.clamp(0.7, 1.35));
      await _tts.stop();
      await _tts.speak(clean);
    } catch (_) {
      // Do not break calling flow if TTS engine is unavailable.
    }
  }

  Future<void> stopSpeaking() async {
    try {
      await _tts.stop();
    } catch (_) {
      // ignore
    }
  }
}

