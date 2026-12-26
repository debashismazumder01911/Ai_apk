import { useMemo, useState, type FormEvent } from 'react';
import {
  Briefcase,
  ExternalLink,
  Globe,
  MessageCircle,
  Phone,
  PhoneCall,
  Search,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import type { LanguageCode, MemoryItem, PendingWhatsAppAction } from '../types';
import { buildDialerIntentUrl, buildDialerUrl, normalizeDialerNumber } from '../utils/dialer';
import {
  getExternalLinkRel,
  getExternalLinkTarget,
  isAndroidDevice,
  isInIframe,
} from '../utils/launcher';
import {
  buildWhatsAppUrls,
  getPreferredWhatsAppLaunchUrl,
  normalizeWhatsAppPhone,
  toAsciiDigits,
  WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL,
  WHATSAPP_LAUNCHER_INTENT_URL,
} from '../utils/whatsapp';

interface WhatsAppCallCardProps {
  language: LanguageCode;
  action: PendingWhatsAppAction;
  contacts?: MemoryItem[];
  onDismiss: () => void;
  onSaveContactAndCall: (name: string, phone: string) => Promise<void>;
  onBeforeExternalLaunch?: () => void;
}

export function WhatsAppCallCard({
  language,
  action,
  contacts = [],
  onDismiss,
  onSaveContactAndCall,
  onBeforeExternalLaunch,
}: WhatsAppCallCardProps) {
  const initialPhone = action.phoneDigits || '';
  const initialName =
    action.contactName &&
    toAsciiDigits(action.contactName).replace(/\D/g, '') !==
      toAsciiDigits(initialPhone).replace(/\D/g, '')
      ? action.contactName
      : '';

  const [nameInput, setNameInput] = useState(initialName);
  const [phoneInput, setPhoneInput] = useState(action.displayPhone || '');
  const [contactSearch, setContactSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isBn = language === 'bn';
  const isAndroid = isAndroidDevice();

  const allContacts = useMemo(
    () => contacts.filter((c) => c.category === 'contact' && c.content.trim()),
    [contacts],
  );

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return allContacts.slice(0, 12);
    return allContacts
      .filter(
        (c) => c.title.toLowerCase().includes(q) || c.content.toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [allContacts, contactSearch]);

  const typedNorm = normalizeWhatsAppPhone(phoneInput);
  const effectiveDigits = action.phoneDigits || (typedNorm.isValid ? typedNorm.digits : '');
  const links = buildWhatsAppUrls(effectiveDigits);
  const primaryWaHref = getPreferredWhatsAppLaunchUrl(effectiveDigits || null, isAndroid);
  const embedded = isInIframe();
  const waWebDirectHref = links.waWebDirectUrl;

  const handleSaveAndCall = async (e: FormEvent) => {
    e.preventDefault();
    const norm = normalizeWhatsAppPhone(phoneInput);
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
      await onSaveContactAndCall(nameInput.trim() || norm.displayPhone, norm.displayPhone);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (action.needsPhone || !action.phoneDigits) {
    return (
      <div className="rounded-2xl border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/85 dark:bg-[#0B1F1A] p-4 space-y-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">
                {initialName
                  ? isBn
                    ? `${initialName}-কে WhatsApp কল করুন`
                    : `WhatsApp call ${initialName}`
                  : isBn
                    ? 'WhatsApp অ্যাপ / Web খুলুন ও কল করুন'
                    : 'Open WhatsApp App / Web & Call'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {isBn
                  ? 'সংরক্ষিত কন্টাক্ট বা নম্বর দিয়ে সরাসরি WhatsApp অ্যাপ অথবা web.whatsapp.com খুলুন।'
                  : 'Launch WhatsApp App or web.whatsapp.com directly with any saved contact or number.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Immediate 1-tap Launch Buttons (App + Web) */}
        <div className="flex flex-wrap gap-2">
          <a
            href={primaryWaHref}
            target={getExternalLinkTarget(primaryWaHref)}
            rel={getExternalLinkRel(primaryWaHref)}
            onClick={() => onBeforeExternalLaunch?.()}
            className="min-h-[46px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>
              {typedNorm.isValid
                ? isBn
                  ? `WhatsApp-এ ${typedNorm.displayPhone}`
                  : `WhatsApp ${typedNorm.displayPhone}`
                : isBn
                  ? 'WhatsApp অ্যাপ খুলুন'
                  : 'Open WhatsApp App'}
            </span>
          </a>

          <a
            href={waWebDirectHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onBeforeExternalLaunch?.()}
            className="min-h-[46px] px-4 py-2 rounded-xl border border-emerald-600/50 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Globe className="w-4 h-4 shrink-0" />
            <span>
              {typedNorm.isValid
                ? isBn
                  ? `Web-এ ${typedNorm.displayPhone}`
                  : `Web ${typedNorm.displayPhone}`
                : 'WhatsApp Web'}
            </span>
          </a>

          {isAndroid && (
            <a
              href={WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL}
              target={getExternalLinkTarget(WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL)}
              rel={getExternalLinkRel(WHATSAPP_BUSINESS_LAUNCHER_INTENT_URL)}
              onClick={() => onBeforeExternalLaunch?.()}
              className="min-h-[46px] px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Briefcase className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'WA Business' : 'WA Business'}</span>
            </a>
          )}

          {typedNorm.isValid && (() => {
            const dialHref = isAndroid
              ? buildDialerIntentUrl(typedNorm.displayPhone)
              : buildDialerUrl(typedNorm.displayPhone);
            return (
              <a
                href={dialHref}
                target={getExternalLinkTarget(dialHref)}
                rel={getExternalLinkRel(dialHref)}
                onClick={() => onBeforeExternalLaunch?.()}
                className="min-h-[46px] px-3.5 py-2 rounded-xl border border-blue-500/40 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Phone className="w-4 h-4 shrink-0" />
                <span>{isBn ? 'সিম ডায়ালার' : 'Dialer'}</span>
              </a>
            );
          })()}
        </div>

        <form onSubmit={(e) => void handleSaveAndCall(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="tel"
            inputMode="tel"
            required
            maxLength={24}
            value={phoneInput}
            onChange={(e) => {
              setPhoneInput(e.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder={isBn ? 'নম্বর লিখুন (017XXXXXXXX)' : 'Phone (+88017...)'}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#1E2947] bg-white dark:bg-[#11182B] text-slate-900 dark:text-slate-100 text-sm"
          />
          <input
            type="text"
            maxLength={120}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder={isBn ? 'নাম (ঐচ্ছিক: আব্বু / রহিম)' : 'Contact name (optional)'}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#1E2947] bg-white dark:bg-[#11182B] text-slate-900 dark:text-slate-100 text-sm"
          />
          <button
            type="submit"
            disabled={saving || !typedNorm.isValid}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-emerald-600/40 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>
              {saving
                ? isBn
                  ? 'সংরক্ষণ হচ্ছে...'
                  : 'Saving...'
                : isBn
                  ? 'সেভ ও WhatsApp কল'
                  : 'Save & Call'}
            </span>
          </button>
        </form>

        {allContacts.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {isBn
                  ? 'সংরক্ষিত / Google কন্টাক্ট থেকে সরাসরি খুলুন:'
                  : 'Open directly from Saved / Google Contacts:'}
              </p>
              {allContacts.length > 4 && (
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder={isBn ? 'কন্টাক্ট খুঁজুন...' : 'Search contacts...'}
                    className="w-full min-h-[36px] pl-8 pr-3 py-1 rounded-lg border border-emerald-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] text-xs"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[240px] overflow-y-auto pr-0.5">
              {filteredContacts.map((c) => {
                const waNorm = normalizeWhatsAppPhone(c.content);
                if (!waNorm.isValid) return null;
                const waUrls = buildWhatsAppUrls(waNorm.digits);
                const appHref = getPreferredWhatsAppLaunchUrl(waNorm.digits, isAndroid);
                return (
                  <div
                    key={c.id}
                    className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-[#11182B] p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                        {c.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                        {waNorm.displayPhone}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={appHref}
                        target={getExternalLinkTarget(appHref)}
                        rel={getExternalLinkRel(appHref)}
                        onClick={() => onBeforeExternalLaunch?.()}
                        title={isBn ? 'WhatsApp অ্যাপে খুলুন' : 'Open in WhatsApp App'}
                        className="min-h-[34px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <PhoneCall className="w-3 h-3 shrink-0" />
                        <span>{isBn ? 'কল' : 'Call'}</span>
                      </a>
                      <a
                        href={waUrls.waWebDirectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => onBeforeExternalLaunch?.()}
                        title="web.whatsapp.com"
                        aria-label={`WhatsApp Web ${c.title}`}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 inline-flex items-center justify-center"
                      >
                        <Globe className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isAndroid && (
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {isBn
              ? 'MIUI ফোনে WhatsApp সরাসরি না খুললে উপরের বাটনে ট্যাপ করুন অথবা Settings → Apps → Browser/Chrome → Other permissions থেকে "Open new windows" Allow করুন।'
              : 'On Xiaomi/MIUI, if WhatsApp does not launch automatically, tap the button above or allow "Open new windows" in App Info → Other permissions.'}
          </p>
        )}

        {localError && <p className="text-xs text-rose-600 dark:text-rose-400">{localError}</p>}
      </div>
    );
  }

  const dialNorm = normalizeDialerNumber(action.displayPhone || action.phoneDigits);

  return (
    <div className="rounded-2xl border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/85 dark:bg-[#0B1F1A] p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <PhoneCall className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">
              {initialName || action.displayPhone}
            </p>
            <p className="text-xs text-emerald-700 dark:text-emerald-300 tabular-nums">
              WhatsApp{' '}
              {action.callMode === 'video'
                ? isBn
                  ? 'ভিডিও কল'
                  : 'Video Call'
                : isBn
                  ? 'ভয়েস কল'
                  : 'Voice Call'}{' '}
              · {action.displayPhone}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <a
          href={primaryWaHref}
          target={getExternalLinkTarget(primaryWaHref)}
          rel={getExternalLinkRel(primaryWaHref)}
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[46px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>{isBn ? 'WhatsApp অ্যাপ খুলুন' : 'Open WhatsApp App'}</span>
        </a>
        <a
          href={waWebDirectHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[46px] px-4 py-2 rounded-xl border border-emerald-600/50 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Globe className="w-4 h-4 shrink-0" />
          <span>{isBn ? 'WhatsApp Web খুলুন' : 'Open WhatsApp Web'}</span>
        </a>
        <a
          href={links.waAppUrl}
          target={getExternalLinkTarget(links.waAppUrl)}
          rel={getExternalLinkRel(links.waAppUrl)}
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[46px] px-3.5 py-2 rounded-xl border border-emerald-600/40 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <ExternalLink className="w-4 h-4 shrink-0" />
          <span>{isBn ? 'সরাসরি অ্যাপ লিংক' : 'Direct App'}</span>
        </a>
        {isAndroid && (
          <a
            href={WHATSAPP_LAUNCHER_INTENT_URL}
            target={getExternalLinkTarget(WHATSAPP_LAUNCHER_INTENT_URL)}
            rel={getExternalLinkRel(WHATSAPP_LAUNCHER_INTENT_URL)}
            onClick={() => onBeforeExternalLaunch?.()}
            className="min-h-[46px] px-3.5 py-2 rounded-xl border border-emerald-500/35 bg-white dark:bg-[#11182B] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>{isBn ? 'হোম আইকন' : 'App Icon'}</span>
          </a>
        )}
        {dialNorm.isValid && (() => {
          const dialHref = isAndroid
            ? buildDialerIntentUrl(dialNorm.dialString)
            : buildDialerUrl(dialNorm.dialString);
          return (
            <a
              href={dialHref}
              target={getExternalLinkTarget(dialHref)}
              rel={getExternalLinkRel(dialHref)}
              onClick={() => onBeforeExternalLaunch?.()}
              className="min-h-[46px] px-3.5 py-2 rounded-xl border border-blue-500/40 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Phone className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'সিম ডায়ালার' : 'Dialer'}</span>
            </a>
          );
        })()}
      </div>

      {embedded && typeof window !== 'undefined' && (
        <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-amber-900 dark:text-amber-200">
            {isBn
              ? 'প্রিভিউ ফ্রেমে কল বাটন ব্লক হলে ফুল স্ক্রিনে (Chrome/Browser) অ্যাপটি খুলুন।'
              : 'If the preview frame blocks calling, open the app full-screen in your browser.'}
          </p>
          <a
            href={window.location.href}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[32px] px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>{isBn ? 'ফুল স্ক্রিনে খুলুন' : 'Open Full Screen'}</span>
          </a>
        </div>
      )}

      <p className="text-[11px] text-slate-600 dark:text-slate-400">
        {isBn
          ? 'কল শুরু করতে "WhatsApp অ্যাপ খুলুন" অথবা সরাসরি web.whatsapp.com-এ যেতে "WhatsApp Web খুলুন" বাটনে ট্যাপ করুন।'
          : 'Tap "Open WhatsApp App" to launch the app, or "Open WhatsApp Web" to jump straight to web.whatsapp.com.'}
      </p>
    </div>
  );
}
