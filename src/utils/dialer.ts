import type { MemoryItem } from '../types';
import { toAsciiDigits } from './whatsapp';

export interface NormalizedDialerPhone {
  dialString: string;
  displayPhone: string;
  isValid: boolean;
}

export function normalizeDialerNumber(raw: string): NormalizedDialerPhone {
  const ascii = toAsciiDigits(raw || '').trim();
  if (!ascii) {
    return { dialString: '', displayPhone: '', isValid: false };
  }

  // Support short emergency / service codes (e.g. 999, 109, 16263) or USSD (*121#)
  const ussdMatch = ascii.match(/([*#][0-9*#]{2,15}#)/);
  if (ussdMatch) {
    return {
      dialString: ussdMatch[1],
      displayPhone: ussdMatch[1],
      isValid: true,
    };
  }

  const phoneMatch = ascii.match(/(\+?\d[\d\s\-()]{2,20}\d|\b\d{3,5}\b)/);
  const candidate = phoneMatch ? phoneMatch[1] : ascii;
  const keepPlus = candidate.trim().startsWith('+');
  const digitsOnly = candidate.replace(/\D/g, '');

  if (digitsOnly.length < 3 || digitsOnly.length > 16) {
    return { dialString: '', displayPhone: raw.trim(), isValid: false };
  }

  const dialString = keepPlus ? `+${digitsOnly}` : digitsOnly;
  return {
    dialString,
    displayPhone: dialString,
    isValid: true,
  };
}

export function buildDialerUrl(phoneNumber?: string | null): string {
  const clean = toAsciiDigits(phoneNumber || '').replace(/[^0-9+*#]/g, '');
  if (!clean) return 'tel:';
  return `tel:${clean.replace(/#/g, '%23')}`;
}

export function buildDialerIntentUrl(phoneNumber?: string | null): string {
  const clean = toAsciiDigits(phoneNumber || '').replace(/[^0-9+*#]/g, '');
  if (!clean) {
    return 'intent:#Intent;action=android.intent.action.DIAL;end';
  }
  const encoded = clean.replace(/#/g, '%23');
  return `intent:${encoded}#Intent;scheme=tel;action=android.intent.action.DIAL;end`;
}

export interface ResolvedDialerContact {
  contactName: string;
  phoneNumber: string | null;
  displayPhone: string | null;
  matchedMemory?: MemoryItem;
}

export function resolveDialerContact(
  targetNameOrPhone: string,
  phoneHint: string | undefined,
  memories: MemoryItem[],
): ResolvedDialerContact {
  const cleanTarget = (targetNameOrPhone || '').trim();
  const targetWithoutPhoneNoise = toAsciiDigits(cleanTarget)
    .replace(/([*#][0-9*#]{2,15}#|\+?\d[\d\s\-()]{2,20}\d|\b\d{3,5}\b)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (phoneHint && phoneHint.trim()) {
    const hinted = normalizeDialerNumber(phoneHint);
    if (hinted.isValid) {
      const displayName =
        targetWithoutPhoneNoise && targetWithoutPhoneNoise.length <= 60
          ? cleanTarget
          : hinted.displayPhone;
      return {
        contactName: displayName,
        phoneNumber: hinted.dialString,
        displayPhone: hinted.displayPhone,
      };
    }
  }

  const direct = normalizeDialerNumber(cleanTarget);
  if (direct.isValid) {
    return {
      contactName: direct.displayPhone,
      phoneNumber: direct.dialString,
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
        const extracted = normalizeDialerNumber(mem.content);
        if (extracted.isValid) {
          return {
            contactName: mem.title,
            phoneNumber: extracted.dialString,
            displayPhone: extracted.displayPhone,
            matchedMemory: mem,
          };
        }
      }
    }
  }

  return {
    contactName: cleanTarget,
    phoneNumber: null,
    displayPhone: null,
  };
}
