import type { LanguageCode } from '../types';

export type VoiceProfileId = 'zephyr_warm' | 'kore_clear' | 'zephyr_cheerful' | 'puck_friendly';

export interface VoiceProfileOption {
  id: VoiceProfileId;
  voiceName: 'Zephyr' | 'Kore' | 'Puck';
  labelBn: string;
  labelEn: string;
  descBn: string;
  descEn: string;
  stylePrompt: string;
  liveToneInstruction: string;
}

export const VOICE_PROFILES: VoiceProfileOption[] = [
  {
    id: 'zephyr_warm',
    voiceName: 'Zephyr',
    labelBn: 'আন্তরিক ও স্বাভাবিক (ডিফল্ট)',
    labelEn: 'Warm & Natural (Default)',
    descBn: 'একদম সাধারণ মানুষের মতো নরম, উষ্ণ ও স্বাভাবিক কথোপকথনের সুর',
    descEn: 'Soft, warm, everyday human conversational tone with natural rhythm',
    stylePrompt:
      'Speak like a real, warm, caring young woman having a natural everyday conversation. Use gentle intonation, natural micro-pauses at punctuation, soft breathing rhythm, and authentic human warmth without sounding robotic or scripted.',
    liveToneInstruction:
      'Voice & delivery: Sound like a warm, caring, real human friend speaking naturally in everyday spoken Bengali (never stiff textbook language or robotic cadence). Use gentle pauses, friendly warmth, and natural conversational rhythm.',
  },
  {
    id: 'zephyr_cheerful',
    voiceName: 'Zephyr',
    labelBn: 'প্রাণবন্ত ও হাসিখুশি',
    labelEn: 'Bright & Cheerful',
    descBn: 'উৎফুল্ল, বন্ধুত্বপূর্ণ ও হাসিমুখে কথা বলার মতো জীবন্ত কণ্ঠ',
    descEn: 'Lively, smiling, upbeat human voice full of friendly energy',
    stylePrompt:
      'Speak with genuine warmth, a gentle smile in the voice, lively natural pacing, and friendly human expressiveness like a close friend excited to help.',
    liveToneInstruction:
      'Voice & delivery: Sound upbeat, smiling, lively, and warmly expressive like a cheerful real human friend. Keep pacing natural with lively conversational intonation.',
  },
  {
    id: 'kore_clear',
    voiceName: 'Kore',
    labelBn: 'স্পষ্ট ও শান্ত',
    labelEn: 'Calm & Clear',
    descBn: 'পরিষ্কার উচ্চারণ, শান্ত ও মার্জিত মানুষের মতো কণ্ঠস্বর',
    descEn: 'Calm, articulate, soothing human voice ideal for news and reading',
    stylePrompt:
      'Speak calmly, clearly, and warmly like a composed, friendly human companion. Maintain natural pacing, clear pronunciation, gentle pauses between thoughts, and zero robotic flatness.',
    liveToneInstruction:
      'Voice & delivery: Sound calm, composed, articulate, and warmly reassuring like a thoughtful human companion. Pause briefly between ideas so everything feels natural and easy to listen to.',
  },
  {
    id: 'puck_friendly',
    voiceName: 'Puck',
    labelBn: 'স্বাভাবিক পুরুষ কণ্ঠ',
    labelEn: 'Natural Male Voice',
    descBn: 'বন্ধুসুলভ, আরামদায়ক ও বাস্তবসম্মত পুরুষ কণ্ঠ',
    descEn: 'Relaxed, warm, approachable natural male conversational voice',
    stylePrompt:
      'Speak like a relaxed, friendly, natural man having an easygoing conversation with a friend. Use natural rhythm, authentic warmth, and gentle pauses.',
    liveToneInstruction:
      'Voice & delivery: Sound relaxed, approachable, warm, and natural like a helpful friend talking casually. Keep phrasing conversational and human.',
  },
];

export const DEFAULT_VOICE_PROFILE_ID: VoiceProfileId = 'zephyr_warm';
const VOICE_PROFILE_STORAGE_KEY = 'jeni_voice_profile_id';

export function getVoiceProfileById(id?: string | null): VoiceProfileOption {
  const found = VOICE_PROFILES.find((v) => v.id === id);
  return found || VOICE_PROFILES[0];
}

export function getStoredVoiceProfileId(): VoiceProfileId {
  if (typeof window === 'undefined') return DEFAULT_VOICE_PROFILE_ID;
  try {
    const raw = window.localStorage.getItem(VOICE_PROFILE_STORAGE_KEY);
    if (raw && VOICE_PROFILES.some((v) => v.id === raw)) {
      return raw as VoiceProfileId;
    }
  } catch {
    // ignore storage access issues
  }
  return DEFAULT_VOICE_PROFILE_ID;
}

export function setStoredVoiceProfileId(id: VoiceProfileId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_PROFILE_STORAGE_KEY, id);
  } catch {
    // ignore storage access issues
  }
}

export function getVoicePreviewSentence(language: LanguageCode, assistantName: string): string {
  const name = (assistantName || 'Archer AI').trim();
  if (language === 'bn') {
    return `হ্যালো! আমি ${name}। কেমন আছেন আপনি? আজকে আমি আপনাকে কীভাবে সাহায্য করতে পারি, বলুন?`;
  }
  return `Hi there! I'm ${name}. How is your day going? Just let me know how I can help you.`;
}
