import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Delete,
  ExternalLink,
  Grid3x3,
  Phone,
  PhoneCall,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import type { LanguageCode, MemoryItem, PendingPhoneCallAction } from '../types';
import {
  buildDialerIntentUrl,
  buildDialerUrl,
  normalizeDialerNumber,
} from '../utils/dialer';
import {
  getExternalLinkRel,
  getExternalLinkTarget,
  isAndroidDevice,
  isInIframe,
} from '../utils/launcher';
import {
  getPreferredWhatsAppLaunchUrl,
  normalizeWhatsAppPhone,
  toAsciiDigits,
} from '../utils/whatsapp';

interface PhoneCallCardProps {
  language: LanguageCode;
  action: PendingPhoneCallAction;
  contacts?: MemoryItem[];
  onDismiss: () => void;
  onSaveContactAndDial: (name: string, phone: string) => Promise<void>;
  onBeforeExternalLaunch?: () => void;
}

const DIALPAD_KEYS: Array<{ digit: string; letters?: string }> = [
  { digit: '1' },
  { digit: '2', letters: 'ABC' },
  { digit: '3', letters: 'DEF' },
  { digit: '4', letters: 'GHI' },
  { digit: '5', letters: 'JKL' },
  { digit: '6', letters: 'MNO' },
  { digit: '7', letters: 'PQRS' },
  { digit: '8', letters: 'TUV' },
  { digit: '9', letters: 'WXYZ' },
  { digit: '*' },
  { digit: '0', letters: '+' },
  { digit: '#' },
];

export function PhoneCallCard({
  language,
  action,
  contacts = [],
  onDismiss,
  onSaveContactAndDial,
  onBeforeExternalLaunch,
}: PhoneCallCardProps) {
  const initialPhone = action.phoneNumber || '';
  const initialName =
    action.contactName &&
    toAsciiDigits(action.contactName).replace(/[^0-9+*#]/g, '') !==
      toAsciiDigits(initialPhone).replace(/[^0-9+*#]/g, '')
      ? action.contactName
      : '';

  const [nameInput, setNameInput] = useState(initialName);
  const [phoneInput, setPhoneInput] = useState(initialPhone);
  const [showDialpad, setShowDialpad] = useState(!initialPhone);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isBn = language === 'bn';
  const isAndroid = isAndroidDevice();
  const embedded = isInIframe();
  const savedContacts = contacts
    .filter((c) => c.category === 'contact' && c.content.trim())
    .slice(0, 8);

  const typedNorm = normalizeDialerNumber(phoneInput);
  const hasTypedNumber = typedNorm.isValid;
  const activeDialString = hasTypedNumber ? typedNorm.dialString : '';
  const dialUrl = buildDialerUrl(activeDialString || undefined);
  const dialIntentUrl = buildDialerIntentUrl(activeDialString || undefined);
  const waNorm = normalizeWhatsAppPhone(activeDialString);
  const waHref = waNorm.isValid ? getPreferredWhatsAppLaunchUrl(waNorm.digits, isAndroid) : '';

  const appendKey = (key: string) => {
    setLocalError(null);
    setPhoneInput((prev) => {
      if (prev.length >= 20) return prev;
      return `${prev}${key}`;
    });
  };

  const handleBackspace = () => {
    setLocalError(null);
    setPhoneInput((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setLocalError(null);
    setPhoneInput('');
  };

  const handleSaveAndDial = async (e: FormEvent) => {
    e.preventDefault();
    const norm = normalizeDialerNumber(phoneInput);
    if (!norm.isValid) {
      setLocalError(
        isBn
          ? 'সঠিক মোবাইল নম্বর দিন (যেমন: 01712345678 বা +8801712345678)।'
          : 'Enter a valid phone number (e.g., 01712345678 or +8801712345678).',
      );
      return;
    }
    setLocalError(null);
    setSaving(true);
    try {
      await onSaveContactAndDial(
        nameInput.trim() || norm.displayPhone,
        norm.displayPhone,
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const headerTitle = initialName
    ? isBn
      ? `${initialName}-কে কল করুন`
      : `Call ${initialName}`
    : hasTypedNumber
      ? typedNorm.displayPhone
      : isBn
        ? 'মোবাইল ফোন ডায়ালার ও কল'
        : 'Mobile Phone Dialer & Call';

  return (
    <div className="rounded-2xl border border-blue-300 dark:border-blue-800/70 bg-blue-50/90 dark:bg-[#0D1A33] p-4 space-y-3.5 shadow-sm">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <PhoneCall className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate tabular-nums">
              {headerTitle}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {hasTypedNumber
                ? isBn
                  ? `ডায়াল অ্যাপে ${typedNorm.displayPhone} নম্বর ডায়াল করতে প্রস্তুত`
                  : `Ready to dial ${typedNorm.displayPhone} in your Phone app`
                : isBn
                  ? 'নম্বর টাইপ বা ডায়াল প্যাডে চেপে সরাসরি কল করুন'
                  : 'Type or tap digits below to dial via your Phone app'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowDialpad((prev) => !prev)}
            aria-label={isBn ? 'ডায়াল প্যাড' : 'Dialpad'}
            aria-pressed={showDialpad}
            className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              showDialpad
                ? 'border-blue-500 bg-blue-600 text-white'
                : 'border-blue-200 dark:border-blue-800/70 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5 shrink-0" />
            <span>{isBn ? 'প্যাড' : 'Pad'}</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Phone Number Display */}
      <div className="flex items-center gap-2 rounded-xl border border-blue-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] px-3 py-1.5">
        <input
          type="tel"
          inputMode="tel"
          maxLength={24}
          value={phoneInput}
          onChange={(e) => {
            setPhoneInput(e.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder={isBn ? 'মোবাইল নম্বর লিখুন (017XXXXXXXX)' : 'Enter number (017XXXXXXXX)'}
          className="flex-1 min-w-0 min-h-[44px] bg-transparent text-lg sm:text-xl font-bold tracking-wider tabular-nums text-slate-900 dark:text-slate-50 placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none"
        />
        {phoneInput.length > 0 && (
          <button
            type="button"
            onClick={handleBackspace}
            aria-label={isBn ? 'মুছুন' : 'Backspace'}
            className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#17203A] flex items-center justify-center shrink-0"
          >
            <Delete className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Interactive Numeric Dialpad */}
      {showDialpad && (
        <div className="max-w-xs mx-auto space-y-2 pt-0.5">
          <div className="grid grid-cols-3 gap-2">
            {DIALPAD_KEYS.map((item) => (
              <button
                key={item.digit}
                type="button"
                onClick={() => appendKey(item.digit)}
                className="min-h-[52px] rounded-xl border border-blue-200/80 dark:border-[#1E2947] bg-white dark:bg-[#11182B] hover:bg-blue-100/70 dark:hover:bg-[#17203A] active:scale-[0.97] text-slate-900 dark:text-slate-50 flex flex-col items-center justify-center leading-tight transition-all shadow-xs"
              >
                <span className="text-lg font-bold tabular-nums">{item.digit}</span>
                {item.letters && (
                  <span className="text-[10px] font-medium tracking-widest text-slate-500 dark:text-slate-400">
                    {item.letters}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => appendKey('+')}
              className="min-h-[40px] rounded-xl border border-blue-200/80 dark:border-[#1E2947] bg-white dark:bg-[#11182B] hover:bg-blue-100/70 dark:hover:bg-[#17203A] text-sm font-bold text-slate-700 dark:text-slate-200"
            >
              + {isBn ? 'কান্ট্রি কোড' : 'Plus'}
            </button>
            <button
              type="button"
              disabled={!phoneInput}
              onClick={handleClear}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] hover:bg-slate-100 dark:hover:bg-[#17203A] text-xs font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-40"
            >
              {isBn ? 'সব মুছুন' : 'Clear'}
            </button>
          </div>
        </div>
      )}

      {/* Primary Synchronous Dialer Actions */}
      <div className="flex flex-wrap gap-2">
        <a
          href={dialUrl}
          target={getExternalLinkTarget(dialUrl)}
          rel={getExternalLinkRel(dialUrl)}
          onClick={() => onBeforeExternalLaunch?.()}
          className="flex-1 sm:flex-none min-h-[46px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          <PhoneCall className="w-4 h-4 shrink-0" />
          <span>
            {hasTypedNumber
              ? isBn
                ? `${typedNorm.displayPhone}-এ সরাসরি কল`
                : `Call ${typedNorm.displayPhone}`
              : isBn
                ? 'ডায়ালার অ্যাপ খুলুন'
                : 'Open Phone Dialer'}
          </span>
        </a>

        {isAndroid && (
          <a
            href={dialIntentUrl}
            target={getExternalLinkTarget(dialIntentUrl)}
            rel={getExternalLinkRel(dialIntentUrl)}
            onClick={() => onBeforeExternalLaunch?.()}
            className="min-h-[46px] px-4 py-2 rounded-xl border border-blue-500/50 bg-white dark:bg-[#11182B] hover:bg-blue-50 dark:hover:bg-[#17203A] text-blue-700 dark:text-blue-300 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>{isBn ? 'সরাসরি ডায়াল অ্যাপ' : 'Android Dialer'}</span>
          </a>
        )}

        {waHref && (
          <a
            href={waHref}
            target={getExternalLinkTarget(waHref)}
            rel={getExternalLinkRel(waHref)}
            onClick={() => onBeforeExternalLaunch?.()}
            className="min-h-[46px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Phone className="w-4 h-4 shrink-0" />
            <span>{isBn ? 'WhatsApp কল' : 'WhatsApp'}</span>
          </a>
        )}

        {hasTypedNumber && (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(typedNorm.displayPhone).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              });
            }}
            className="min-h-[46px] px-3.5 py-2 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-500 shrink-0" />
            ) : (
              <Copy className="w-4 h-4 shrink-0" />
            )}
            <span>{copied ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'কপি' : 'Copy'}</span>
          </button>
        )}
      </div>

      {/* Save Contact & Dial Form */}
      <form
        onSubmit={(e) => void handleSaveAndDial(e)}
        className="flex flex-col sm:flex-row gap-2 pt-1 border-t border-blue-200/70 dark:border-[#1E2947]"
      >
        <input
          type="text"
          maxLength={120}
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          placeholder={isBn ? 'সেভ করতে নাম লিখুন (যেমন: আব্বু / রহিম)' : 'Contact name (optional)'}
          className="flex-1 min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#1E2947] bg-white dark:bg-[#11182B] text-slate-900 dark:text-slate-100 text-sm"
        />
        <button
          type="submit"
          disabled={saving || !hasTypedNumber}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-blue-500/40 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4 shrink-0" />
          <span>
            {saving
              ? isBn
                ? 'সেভ হচ্ছে...'
                : 'Saving...'
              : isBn
                ? 'সেভ করে ডায়াল করুন'
                : 'Save & Dial'}
          </span>
        </button>
      </form>

      {/* 1-tap Saved Contacts */}
      {savedContacts.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {isBn ? 'সংরক্ষিত কন্টাক্ট থেকে সরাসরি ডায়াল করুন:' : 'Quick dial saved contacts:'}
          </p>
          <div className="flex flex-wrap gap-2">
            {savedContacts.map((c) => {
              const cNorm = normalizeDialerNumber(c.content);
              if (!cNorm.isValid) return null;
              const chipHref = buildDialerUrl(cNorm.dialString);
              return (
                <a
                  key={c.id}
                  href={chipHref}
                  target={getExternalLinkTarget(chipHref)}
                  rel={getExternalLinkRel(chipHref)}
                  onClick={() => onBeforeExternalLaunch?.()}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-white dark:bg-[#11182B] hover:border-blue-500 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{c.title}</span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    · {cNorm.displayPhone}
                  </span>
                </a>
              );
            })}
          </div>
        </div>
      )}

      {embedded && typeof window !== 'undefined' && (
        <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/35 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-amber-900 dark:text-amber-200">
            {isBn
              ? 'প্রিভিউ ফ্রেমে কল বাটন ব্লক হলে নিচের বাটনে ট্যাপ করে ফুল স্ক্রিনে (Chrome/Browser) অ্যাপটি খুলুন।'
              : 'If the preview frame blocks calling, open the app full-screen in your browser.'}
          </p>
          <a
            href={window.location.href}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>{isBn ? 'ফুল স্ক্রিনে খুলুন' : 'Open Full Screen'}</span>
          </a>
        </div>
      )}

      {isAndroid && !embedded && (
        <div className="rounded-xl border border-blue-300/80 dark:border-blue-700/60 bg-blue-100/70 dark:bg-blue-950/40 px-3 py-2.5 space-y-1">
          <p className="text-[11px] font-semibold text-blue-950 dark:text-blue-200">
            {isBn
              ? 'উপরে "Continue to Phone?" দেখালে Continue চাপুন'
              : 'Tap "Continue" when Chrome asks "Continue to Phone?"'}
          </p>
          <p className="text-[11px] text-blue-900/80 dark:text-blue-300/90">
            {isBn
              ? 'এটি Chrome ব্রাউজারের নিজস্ব নিরাপত্তা পপআপ—কোনো ওয়েবসাইট এটি বন্ধ করতে পারে না। Continue চাপলেই আপনার Phone অ্যাপ নম্বরসহ খুলে যাবে। পপআপ ছাড়া সরাসরি কল শুধু Android APK ভার্সনে হবে।'
              : 'That popup is built into Android Chrome for safety—no website can bypass it. Tap Continue to open the Phone app pre-filled. Direct popup-free calling works in the native Android APK.'}
          </p>
        </div>
      )}

      <p className="text-[11px] text-slate-600 dark:text-slate-400">
        {isBn
          ? 'Android অ্যাপ ভার্সনে Phone (CALL_PHONE) পারমিশন Allow থাকলে নম্বর না চেপেই সরাসরি কল যাবে। ওয়েব ব্রাউজারে নিরাপত্তার কারণে ডায়ালার অ্যাপ নম্বরসহ খুলে যাবে—সবুজ কল বাটনে ট্যাপ করলেই কল হবে।'
          : 'In the Android app with Phone (CALL_PHONE) permission granted, calls dial automatically. In web browsers, the Phone app opens pre-filled so you can tap Call.'}
      </p>

      {localError && (
        <p className="text-xs text-rose-600 dark:text-rose-400">{localError}</p>
      )}
    </div>
  );
}
