import type { MemoryItem } from '../types';

const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function toAsciiDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

export interface NormalizedPhone {
  digits: string;
  displayPhone: string;
  isValid: boolean;
}

export function normalizeWhatsAppPhone(raw: string): NormalizedPhone {
  const ascii = toAsciiDigits(raw || '');
  // Extract first phone-like sequence (supports +, spaces, hyphens, parentheses)
  const match = ascii.match(/(\+?\d[\d\s\-()]{6,20}\d)/);
  const candidate = match ? match[1] : ascii;
  const cleaned = candidate.replace(/[^\d+]/g, '');

  let digits = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  digits = digits.replace(/\D/g, '');

  // Handle international prefix 00
  if (digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
  }

  // Handle Bangladesh local mobile numbers like 01712345678 -> 8801712345678
  if (digits.startsWith('01') && digits.length === 11) {
    digits = `88${digits}`;
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = `88${digits}`;
  }

  const isValid = digits.length >= 8 && digits.length <= 15;
  return {
    digits,
    displayPhone: isValid ? `+${digits}` : raw.trim(),
    isValid,
  };
}

export interface WhatsAppLinks {
  waAppUrl: string;
  waCallUrl: string;
  waWebUrl: string;
  waWebDirectUrl: string;
  waSendIntentUrl: string;
  waLauncherIntentUrl: string;
  waBusinessLauncherIntentUrl: string;
}

export const WHATSAPP_WEB_HOME_URL = 'https://web.whatsapp.com/';

export const WHATSAPP_LAUNCHER_INTENT_URL =
  'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.whatsapp;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.whatsapp;end';

export const WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL =
  'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.whatsapp.w4b;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.whatsapp.w4b;end';

export function buildWhatsAppUrls(digits: string): WhatsAppLinks {
  const cleanDigits = toAsciiDigits(digits || '').replace(/\D/g, '');
  const waWebUrl = cleanDigits ? `https://wa.me/${cleanDigits}` : WHATSAPP_WEB_HOME_URL;
  const waWebDirectUrl = cleanDigits
    ? `https://web.whatsapp.com/send?phone=${cleanDigits}`
    : WHATSAPP_WEB_HOME_URL;
  const waSendIntentUrl = cleanDigits
    ? `intent://send?phone=${cleanDigits}#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=${encodeURIComponent(waWebUrl)};end`
    : WHATSAPP_LAUNCHER_INTENT_URL;
  return {
    waAppUrl: cleanDigits ? `whatsapp://send?phone=${cleanDigits}` : 'whatsapp://',
    waCallUrl: cleanDigits ? `whatsapp://call?number=${cleanDigits}` : 'whatsapp://',
    waWebUrl,
    waWebDirectUrl,
    waSendIntentUrl,
    waLauncherIntentUrl: WHATSAPP_LAUNCHER_INTENT_URL,
    waBusinessLauncherIntentUrl: WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL,
  };
}

export function getPreferredWhatsAppLaunchUrl(
  digits?: string | null,
  isAndroid = false,
  preferWeb = false,
): string {
  const links = buildWhatsAppUrls(digits || '');
  if (preferWeb) {
    return links.waWebDirectUrl;
  }
  if (isAndroid) {
    return digits ? links.waSendIntentUrl : links.waLauncherIntentUrl;
  }
  return links.waWebDirectUrl;
}

export interface ResolvedWhatsAppContact {
  contactName: string;
  phoneDigits: string | null;
  displayPhone: string | null;
  matchedMemory?: MemoryItem;
}

export function resolveWhatsAppContact(
  targetNameOrPhone: string,
  phoneHint: string | undefined,
  memories: MemoryItem[],
): ResolvedWhatsAppContact {
  const cleanTarget = (targetNameOrPhone || '').trim();
  const targetWithoutPhoneNoise = toAsciiDigits(cleanTarget)
    .replace(/(\+?\d[\d\s\-()]{6,20}\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (phoneHint && phoneHint.trim()) {
    const hinted = normalizeWhatsAppPhone(phoneHint);
    if (hinted.isValid) {
      const displayName =
        targetWithoutPhoneNoise && targetWithoutPhoneNoise.length <= 60
          ? cleanTarget
          : hinted.displayPhone;
      return {
        contactName: displayName,
        phoneDigits: hinted.digits,
        displayPhone: hinted.displayPhone,
      };
    }
  }

  const direct = normalizeWhatsAppPhone(cleanTarget);
  if (direct.isValid) {
    return {
      contactName: direct.displayPhone,
      phoneDigits: direct.digits,
      displayPhone: direct.displayPhone,
    };
  }

  const needle = cleanTarget.toLowerCase();
  if (needle) {
    const orderedMemories = [
      ...memories.filter((m) => m.category === 'contact'),
      ...memories.filter((m) => m.category !== 'contact'),
    ];

    for (const mem of orderedMemories) {
      const titleLower = mem.title.toLowerCase();
      const contentLower = mem.content.toLowerCase();
      if (
        titleLower === needle ||
        titleLower.includes(needle) ||
        needle.includes(titleLower) ||
        contentLower.includes(needle)
      ) {
        const extracted = normalizeWhatsAppPhone(mem.content);
        if (extracted.isValid) {
          return {
            contactName: mem.title,
            phoneDigits: extracted.digits,
            displayPhone: extracted.displayPhone,
            matchedMemory: mem,
          };
        }
      }
    }
  }

  return {
    contactName: cleanTarget,
    phoneDigits: null,
    displayPhone: null,
  };
}
