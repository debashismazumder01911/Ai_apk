import { useMemo, useState, type FormEvent } from 'react';
import {
  Brain,
  Check,
  Globe,
  MessageCircle,
  Phone,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { getTranslations } from '../i18n/translations';
import type { GoogleContact } from '../services/googleContactsService';
import type { LanguageCode, MemoryItem, NoteItem } from '../types';
import { buildDialerIntentUrl, buildDialerUrl, normalizeDialerNumber } from '../utils/dialer';
import {
  getExternalLinkRel,
  getExternalLinkTarget,
  isAndroidDevice,
} from '../utils/launcher';
import {
  buildWhatsAppUrls,
  getPreferredWhatsAppLaunchUrl,
  normalizeWhatsAppPhone,
} from '../utils/whatsapp';

interface MemoryViewProps {
  language: LanguageCode;
  memories: MemoryItem[];
  notes: NoteItem[];
  googleContacts: GoogleContact[];
  googleContactsConnected: boolean;
  googleContactsLoading: boolean;
  googleContactsError: string | null;
  onConnectGoogleContacts: () => Promise<void>;
  onRefreshGoogleContacts: () => Promise<void>;
  onCreateMemory: (params: {
    title: string;
    content: string;
    category: MemoryItem['category'];
    importance: MemoryItem['importance'];
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onCreateNote: (params: { title: string; body: string; tags: string[] }) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
}

function GoogleLogoIcon() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-4 h-4 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function MemoryView({
  language,
  memories,
  notes,
  googleContacts,
  googleContactsConnected,
  googleContactsLoading,
  googleContactsError,
  onConnectGoogleContacts,
  onRefreshGoogleContacts,
  onCreateMemory,
  onDeleteMemory,
  onCreateNote,
  onDeleteNote,
}: MemoryViewProps) {
  const t = getTranslations(language);
  const isBn = language === 'bn';
  const isAndroid = isAndroidDevice();

  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memCategory, setMemCategory] = useState<MemoryItem['category']>('preference');
  const [memImportance, setMemImportance] = useState<MemoryItem['importance']>('medium');

  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [googleSearch, setGoogleSearch] = useState('');
  const [savingContactId, setSavingContactId] = useState<string | null>(null);

  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteTags, setNoteTags] = useState('personal');

  const contacts = memories.filter((m) => m.category === 'contact');

  const savedPhoneDigitsSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of contacts) {
      const digits = c.content.replace(/\D/g, '');
      if (digits.length >= 6) set.add(digits.slice(-10));
    }
    return set;
  }, [contacts]);

  const filteredGoogleContacts = useMemo(() => {
    const q = googleSearch.trim().toLowerCase();
    if (!q) return googleContacts;
    return googleContacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q),
    );
  }, [googleContacts, googleSearch]);

  const handleAddContact = async (e: FormEvent) => {
    e.preventDefault();
    const norm = normalizeWhatsAppPhone(contactPhone);
    if (!contactName.trim() || !norm.isValid) {
      setContactError(
        isBn
          ? 'নাম এবং সঠিক মোবাইল নম্বর দিন (যেমন: 01712345678)।'
          : 'Enter a contact name and valid phone number (e.g., 01712345678).',
      );
      return;
    }
    setContactError(null);
    await onCreateMemory({
      title: contactName.trim(),
      content: norm.displayPhone,
      category: 'contact',
      importance: 'high',
    });
    setContactName('');
    setContactPhone('');
  };

  const handlePinGoogleContact = async (contact: GoogleContact) => {
    setSavingContactId(contact.id);
    try {
      await onCreateMemory({
        title: contact.name,
        content: contact.phone,
        category: 'contact',
        importance: 'high',
      });
    } finally {
      setSavingContactId(null);
    }
  };

  const handleAddMemory = async (e: FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim()) return;
    await onCreateMemory({
      title: memTitle,
      content: memContent,
      category: memCategory,
      importance: memImportance,
    });
    setMemTitle('');
    setMemContent('');
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    await onCreateNote({
      title: noteTitle,
      body: noteBody,
      tags: noteTags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setNoteTitle('');
    setNoteBody('');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <section className="space-y-5">
        {/* Google Contacts Sync Card */}
        <div className="rounded-3xl border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-[#11182B] p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                <Users className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>{isBn ? 'Google Contacts (নাম বলে কল)' : 'Google Contacts'}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {isBn
                  ? 'Google Contacts যুক্ত করলে যেকোনো নাম বললেই Archer AI সেই নম্বরে ডায়ালার বা WhatsApp কল চালু করতে পারবে।'
                  : 'Sync your Google Contacts so Archer AI can find any name and call via Dialer or WhatsApp.'}
              </p>
            </div>
            {googleContactsConnected && (
              <button
                type="button"
                disabled={googleContactsLoading}
                onClick={() => void onRefreshGoogleContacts()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-[#17203A] text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-100 dark:hover:bg-[#1E2947] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${googleContactsLoading ? 'animate-spin' : ''}`}
                />
                <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
              </button>
            )}
          </div>

          {!googleContactsConnected && !googleContactsLoading && (
            <button
              type="button"
              onClick={() => void onConnectGoogleContacts()}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2.5 shadow-xs transition-colors"
            >
              <GoogleLogoIcon />
              <span>
                {isBn ? 'Google Contacts যুক্ত করুন' : 'Connect Google Contacts'}
              </span>
            </button>
          )}

          {googleContactsError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-rose-700 dark:text-rose-300">{googleContactsError}</p>
              <button
                type="button"
                onClick={() => void onConnectGoogleContacts()}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white dark:bg-[#11182B] border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <GoogleLogoIcon />
                <span>{isBn ? 'পুনরায় যুক্ত করুন' : 'Reconnect'}</span>
              </button>
            </div>
          )}

          {googleContactsLoading && (
            <div className="space-y-2.5 py-2" aria-live="polite">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-12 rounded-xl bg-slate-100 dark:bg-[#17203A] animate-pulse"
                />
              ))}
            </div>
          )}

          {googleContactsConnected && !googleContactsLoading && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                  {isBn
                    ? `মোট ${googleContacts.length}টি Google কন্টাক্ট যুক্ত হয়েছে`
                    : `${googleContacts.length} Google contacts synced`}
                </span>
              </div>

              {googleContacts.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                  {isBn
                    ? 'আপনার Google Contacts-এ ফোন নম্বরসহ কোনো কন্টাক্ট পাওয়া যায়নি।'
                    : 'No contacts with phone numbers were found in your Google account.'}
                </p>
              ) : (
                <>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={googleSearch}
                      onChange={(e) => setGoogleSearch(e.target.value)}
                      placeholder={
                        isBn
                          ? 'নাম বা নম্বর দিয়ে কন্টাক্ট খুঁজুন...'
                          : 'Search contacts by name or phone...'
                      }
                      className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
                    />
                  </div>

                  {filteredGoogleContacts.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                      {isBn ? 'খোঁজা নামের কোনো কন্টাক্ট পাওয়া যায়নি।' : 'No matching contacts.'}
                    </p>
                  ) : (
                    <ul className="max-h-[340px] overflow-y-auto divide-y divide-slate-100 dark:divide-[#1E2947] pr-1">
                      {filteredGoogleContacts.slice(0, 40).map((gc) => {
                        const dialNorm = normalizeDialerNumber(gc.phone);
                        const dialHref = dialNorm.isValid
                          ? isAndroid
                            ? buildDialerIntentUrl(dialNorm.dialString)
                            : buildDialerUrl(dialNorm.dialString)
                          : null;
                        const waNorm = normalizeWhatsAppPhone(gc.phone);
                        const waHref = waNorm.isValid
                          ? getPreferredWhatsAppLaunchUrl(waNorm.digits, isAndroid)
                          : null;
                        const tailDigits = gc.phone.replace(/\D/g, '').slice(-10);
                        const alreadyPinned =
                          tailDigits.length >= 6 && savedPhoneDigitsSet.has(tailDigits);

                        return (
                          <li
                            key={gc.id}
                            className="py-2.5 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {gc.name}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                                {gc.phone}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {dialHref && (
                                <a
                                  href={dialHref}
                                  target={getExternalLinkTarget(dialHref)}
                                  rel={getExternalLinkRel(dialHref)}
                                  aria-label={isBn ? 'ডায়ালার কল' : 'Dial'}
                                  className="min-h-[36px] min-w-[36px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                                >
                                  <Phone className="w-3.5 h-3.5 shrink-0" />
                                </a>
                              )}
                              {waHref && (
                                <>
                                  <a
                                    href={waHref}
                                    target={getExternalLinkTarget(waHref)}
                                    rel={getExternalLinkRel(waHref)}
                                    aria-label="WhatsApp"
                                    className="min-h-[36px] min-w-[36px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  </a>
                                  <a
                                    href={buildWhatsAppUrls(waNorm.digits).waWebDirectUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="web.whatsapp.com"
                                    aria-label={`WhatsApp Web ${gc.name}`}
                                    className="min-h-[36px] min-w-[36px] rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 inline-flex items-center justify-center"
                                  >
                                    <Globe className="w-3.5 h-3.5 shrink-0" />
                                  </a>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={alreadyPinned || savingContactId === gc.id}
                                onClick={() => void handlePinGoogleContact(gc)}
                                title={
                                  alreadyPinned
                                    ? isBn
                                      ? 'অ্যাপ মেমোরিতে সেভ আছে'
                                      : 'Saved in app memory'
                                    : isBn
                                      ? 'অ্যাপ মেমোরিতে স্থায়ীভাবে সেভ করুন'
                                      : 'Save permanently to app memory'
                                }
                                className="min-h-[36px] min-w-[36px] px-2 rounded-lg border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-600 dark:text-slate-300 hover:border-blue-400 inline-flex items-center justify-center disabled:opacity-50"
                              >
                                {alreadyPinned ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Plus className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {filteredGoogleContacts.length > 40 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isBn
                        ? `প্রথম ৪০টি দেখানো হচ্ছে (মোট ${filteredGoogleContacts.length}টি)। যেকোনো নাম বললে Archer AI সবগুলো থেকেই খুঁজে কল করবে।`
                        : `Showing first 40 of ${filteredGoogleContacts.length}. Voice search checks all synced contacts.`}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Local Saved Contacts Card */}
        <div className="rounded-3xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-[#11182B] p-6">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 mb-2 flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <span>{isBn ? 'সংরক্ষিত পরিচিতি (Saved Contacts)' : 'Saved Contacts'}</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {isBn
              ? 'এখানে নাম ও নম্বর স্থায়ীভাবে সেভ রাখলে অফলাইনেও নাম বললেই ডায়ালার বা WhatsApp-এ কল দেওয়া যাবে।'
              : 'Save favorite contacts permanently so Archer AI can dial them anytime by spoken name.'}
          </p>
          <form onSubmit={(e) => void handleAddContact(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              required
              maxLength={120}
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder={isBn ? 'নাম (যেমন: রহিম)' : 'Name (e.g., Rahim)'}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <input
              type="tel"
              required
              maxLength={24}
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder={isBn ? 'নম্বর (017...)' : 'Phone (+88017...)'}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <button
              type="submit"
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{isBn ? 'সেভ করুন' : 'Save Contact'}</span>
            </button>
          </form>
          {contactError && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{contactError}</p>}

          {contacts.length > 0 && (
            <ul className="mt-4 divide-y divide-slate-100 dark:divide-[#1E2947]">
              {contacts.map((contact) => {
                const phone = normalizeWhatsAppPhone(contact.content);
                const dialNorm = normalizeDialerNumber(contact.content);
                const dialHref = dialNorm.isValid
                  ? isAndroid
                    ? buildDialerIntentUrl(dialNorm.dialString)
                    : buildDialerUrl(dialNorm.dialString)
                  : null;
                const waHref = phone.isValid
                  ? getPreferredWhatsAppLaunchUrl(phone.digits, isAndroid)
                  : null;
                return (
                  <li key={contact.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {contact.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {contact.content}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {dialHref && (
                        <a
                          href={dialHref}
                          target={getExternalLinkTarget(dialHref)}
                          rel={getExternalLinkRel(dialHref)}
                          aria-label={isBn ? 'ডায়ালার কল' : 'Dial'}
                          className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center"
                        >
                          <Phone className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {waHref && (
                        <>
                          <a
                            href={waHref}
                            target={getExternalLinkTarget(waHref)}
                            rel={getExternalLinkRel(waHref)}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <PhoneCall className="w-3.5 h-3.5" />
                            <span>{isBn ? 'কল' : 'Call'}</span>
                          </a>
                          <a
                            href={buildWhatsAppUrls(phone.digits).waWebDirectUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="web.whatsapp.com"
                            aria-label={`WhatsApp Web ${contact.title}`}
                            className="min-h-[34px] min-w-[34px] rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 inline-flex items-center justify-center"
                          >
                            <Globe className="w-3.5 h-3.5" />
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void onDeleteMemory(contact.id)}
                        aria-label={t.actions.delete}
                        className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 mb-4 flex items-center gap-2">
            <Brain className="w-5 h-5 text-violet-600 dark:text-violet-400" />
            <span>{t.actions.addMemory}</span>
          </h2>
          <form onSubmit={(e) => void handleAddMemory(e)} className="space-y-3">
            <input
              type="text"
              required
              maxLength={160}
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder={isBn ? 'মেমোরির বিষয়...' : 'Memory title (e.g., Morning routine)...'}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <textarea
              rows={3}
              required
              maxLength={2000}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder={isBn ? 'সহকারীর মনে রাখার তথ্য লিখুন...' : 'Fact, preference, or goal for the assistant...'}
              className="w-full px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={memCategory}
                onChange={(e) => setMemCategory(e.target.value as MemoryItem['category'])}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
              >
                <option value="preference">Preference</option>
                <option value="fact">Fact</option>
                <option value="routine">Routine</option>
                <option value="contact">Contact</option>
                <option value="goal">Goal</option>
              </select>
              <select
                value={memImportance}
                onChange={(e) => setMemImportance(e.target.value as MemoryItem['importance'])}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
              >
                <option value="low">Low Importance</option>
                <option value="medium">Medium Importance</option>
                <option value="high">High Importance</option>
              </select>
            </div>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t.actions.addMemory}</span>
            </button>
          </form>
        </div>

        <div className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-50 mb-3">{t.nav.memory}</h3>
          {memories.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t.empty.memories}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {memories.map((mem) => (
                <li key={mem.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{mem.title}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">{mem.content}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {mem.category} · {mem.importance} · {mem.language.toUpperCase()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteMemory(mem.id)}
                    aria-label={t.actions.delete}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="space-y-5">
        <div className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 mb-4 flex items-center gap-2">
            <StickyNote className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>{t.actions.addNote}</span>
          </h2>
          <form onSubmit={(e) => void handleAddNote(e)} className="space-y-3">
            <input
              type="text"
              required
              maxLength={200}
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder={isBn ? 'নোটের শিরোনাম...' : 'Note title...'}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <textarea
              rows={3}
              maxLength={4000}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder={isBn ? 'বিস্তারিত লিখুন...' : 'Note content...'}
              className="w-full px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <input
              type="text"
              value={noteTags}
              onChange={(e) => setNoteTags(e.target.value)}
              placeholder="Tags (comma separated, max 10)"
              className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm"
            />
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t.actions.addNote}</span>
            </button>
          </form>
        </div>

        <div className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-50 mb-3">Notes</h3>
          {notes.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t.empty.notes}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {notes.map((note) => (
                <li key={note.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{note.title}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap">
                      {note.body}
                    </p>
                    {note.tags.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {note.tags.join(' · ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteNote(note.id)}
                    aria-label={t.actions.delete}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
