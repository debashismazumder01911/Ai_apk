import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Mic,
  MicOff,
  Send,
  MessageSquare,
  CheckSquare,
  Calendar,
  Brain,
  Bell,
  Clock,
  ArrowUpRight,
  Check,
  Volume2,
  VolumeX,
  ShieldCheck,
  Copy,
  Check as CheckIcon,
  Eye,
  Sparkles,
  PhoneCall,
  MessageCircle,
  Users,
  Newspaper,
} from 'lucide-react';
import { AssistantAvatar, type HologramVoiceStatus } from './AssistantAvatar';
import { GeminiComposerControls } from './GeminiComposerControls';
import { RichMessageContent } from './RichMessageContent';
import type { LiveVoiceStatus } from '../hooks/useLiveVoiceSession';
import { getTranslations } from '../i18n/translations';
import {
  fetchDailyBriefing,
  speakAssistantReply,
  stopSpeaking,
  unlockAudioPlayback,
} from '../services/aiAssistantService';
import {
  getBrowserPermissionsSnapshot,
  requestAllWebPermissions,
  type PermissionCheckState,
} from '../utils/permissions';
import type {
  ActivityLog,
  ArcherBriefingData,
  AssistantThinkingMode,
  CalendarEvent,
  Conversation,
  GroundingSource,
  LanguageCode,
  MemoryItem,
  NavTab,
  PromptAttachment,
  ReminderItem,
  TaskItem,
  UserProfile,
} from '../types';

interface LiveVoiceProps {
  status: LiveVoiceStatus;
  isActive: boolean;
  alwaysOn: boolean;
  micLevel: number;
  liveUserText: string;
  liveAssistantText: string;
  liveError: string | null;
  onToggleLive: () => void;
  onToggleAlwaysOn: () => void;
}

interface HomeDashboardProps {
  profile: UserProfile | null;
  userEmail: string;
  userName: string;
  language: LanguageCode;
  tasks: TaskItem[];
  reminders: ReminderItem[];
  events: CalendarEvent[];
  activities: ActivityLog[];
  conversations: Conversation[];
  memories: MemoryItem[];
  lastAssistantReply: string | null;
  lastReplySources?: GroundingSource[];
  attachments: PromptAttachment[];
  thinkingMode: AssistantThinkingMode;
  useSearch: boolean;
  onAddAttachments: (next: PromptAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  onChangeThinkingMode: (mode: AssistantThinkingMode) => void;
  onToggleSearch: () => void;
  liveVoice: LiveVoiceProps;
  isCameraOpen?: boolean;
  onOpenQuickDialer: () => void;
  onOpenQuickWhatsApp: () => void;
  googleContactsConnected?: boolean;
  googleContactsCount?: number;
  onConnectGoogleContacts?: () => Promise<void>;
  onOpenLiveNews?: () => void;
  onToggleLiveVision?: () => void;
  onAllowAllPermissions: () => Promise<void>;
  onNavigate: (tab: NavTab) => void;
  onSendCommand: (text: string, inputMode: 'text' | 'voice') => Promise<string | null>;
  onToggleTask: (task: TaskItem) => Promise<void>;
  onToggleReminder: (reminder: ReminderItem) => Promise<void>;
}

export function HomeDashboard({
  profile,
  userEmail,
  userName,
  language,
  tasks,
  reminders,
  events,
  activities,
  conversations,
  memories,
  lastAssistantReply,
  lastReplySources = [],
  attachments,
  thinkingMode,
  useSearch,
  onAddAttachments,
  onRemoveAttachment,
  onChangeThinkingMode,
  onToggleSearch,
  liveVoice,
  isCameraOpen = false,
  onOpenQuickDialer,
  onOpenQuickWhatsApp,
  googleContactsConnected = false,
  googleContactsCount = 0,
  onConnectGoogleContacts,
  onOpenLiveNews,
  onToggleLiveVision,
  onAllowAllPermissions,
  onNavigate,
  onSendCommand,
  onToggleTask,
  onToggleReminder,
}: HomeDashboardProps) {
  const t = getTranslations(language);
  const assistantName = profile?.assistantName || 'Archer AI';
  const [commandText, setCommandText] = useState('');
  const [sending, setSending] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [copiedReply, setCopiedReply] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [micPerm, setMicPerm] = useState<PermissionCheckState>('granted');
  const [briefing, setBriefing] = useState<ArcherBriefingData | null>(null);
  const [loadingBriefing, setLoadingBriefing] = useState(false);

  useEffect(() => {
    void getBrowserPermissionsSnapshot().then((snap) => {
      setMicPerm(snap.microphone);
    });
  }, [liveVoice.isActive]);

  const loadProactiveBriefing = useCallback(
    async (speakAloud: boolean) => {
      setLoadingBriefing(true);
      try {
        const data = await fetchDailyBriefing({
          language,
          assistantName,
          userName: profile?.displayName || userName,
          tasks,
          reminders,
          events,
        });
        setBriefing(data);
        if (speakAloud && data.briefing) {
          void speakAssistantReply(`${data.greeting}. ${data.briefing}`).catch(() => {});
        }
      } catch {
        // Ignore silent background briefing errors
      } finally {
        setLoadingBriefing(false);
      }
    },
    [assistantName, events, language, profile?.displayName, reminders, tasks, userName],
  );

  useEffect(() => {
    let active = true;
    void fetchDailyBriefing({
      language,
      assistantName,
      userName: profile?.displayName || userName,
      tasks,
      reminders,
      events,
    })
      .then((data) => {
        if (active) setBriefing(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // Run on mount or language change so the HUD stays calm without flickering
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, assistantName]);

  const handleQuickAllowPermissions = async () => {
    unlockAudioPlayback();
    const snap = await requestAllWebPermissions();
    setMicPerm(snap.microphone);
    await onAllowAllPermissions();
  };

  const submitCommand = useCallback(
    async (rawText: string, mode: 'text' | 'voice') => {
      const trimmed = rawText.trim();
      if (!trimmed && attachments.length === 0) return;
      setSending(true);
      setErrorBanner(null);
      try {
        await onSendCommand(trimmed, mode);
        if (mode === 'text') setCommandText('');
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setSending(false);
      }
    },
    [attachments.length, onSendCommand],
  );

  const handleSpeakReply = async (text: string) => {
    if (!text) return;
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      await speakAssistantReply(text);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setSpeaking(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    unlockAudioPlayback();
    void submitCommand(commandText, 'text');
  };

  const pendingTasks = tasks.filter((item) => item.status !== 'archived');
  const activeReminders = reminders.slice(0, 4);
  const todayEvents = events.filter((e) => e.status !== 'cancelled').slice(0, 4);
  const busy = sending;

  const hologramState: HologramVoiceStatus = sending || loadingBriefing
    ? 'thinking'
    : speaking
      ? 'speaking'
      : liveVoice.status;

  const hologramStatusLabel =
    hologramState === 'thinking'
      ? language === 'bn'
        ? 'চিন্তা করছি ও কাজ করছি...'
        : 'Thinking & acting...'
      : hologramState === 'connecting'
        ? language === 'bn'
          ? 'হলোগ্রাম সংযুক্ত হচ্ছে...'
          : 'Connecting hologram...'
        : hologramState === 'speaking'
          ? language === 'bn'
            ? `${assistantName} কথা বলছে`
            : `${assistantName} is speaking`
          : hologramState === 'listening'
            ? language === 'bn'
              ? isCameraOpen
                ? 'লাইভ ভিশন ও ভয়েস সক্রিয়'
                : 'অনবরত শুনছি — বলুন'
              : isCameraOpen
                ? 'Live Vision & Voice active'
                : 'Listening — speak naturally'
            : language === 'bn'
              ? 'কথা বলতে ট্যাপ করুন'
              : 'Tap hologram to talk';

  return (
    <div className="space-y-6">
      {/* 1. Welcome Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {t.welcomeBack}, {profile?.displayName || userName}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {userEmail}
            <span className="mx-2" aria-hidden="true">·</span>
            <span className="tabular-nums">
              {pendingTasks.filter((item) => item.status !== 'completed').length}{' '}
              {language === 'bn' ? 'সক্রিয় কাজ' : 'active tasks'}
            </span>
          </p>
        </div>
      </section>

      {/* Top Grid: Animated Hologram Stage + Voice & Text Command Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 2. Jeni Animated Hologram Command Stage (Archer AI Experience) */}
        <section className="lg:col-span-5 rounded-3xl p-5 sm:p-6 bg-[#040B18] border border-cyan-500/30 text-white flex flex-col justify-between gap-5 shadow-sm">
          <div className="flex flex-col items-center text-center pt-1">
            <button
              type="button"
              onClick={() => {
                unlockAudioPlayback();
                liveVoice.onToggleLive();
              }}
              aria-label={liveVoice.isActive ? `${assistantName} থামান` : `${assistantName} চালু করুন`}
              className="group rounded-full p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 transition-transform active:scale-[0.98]"
            >
              <AssistantAvatar
                size="hero"
                alt={assistantName}
                voiceStatus={hologramState}
                audioLevel={liveVoice.micLevel}
              />
            </button>

            <div className="mt-4 min-w-0">
              <h2 className="text-xl font-bold tracking-tight text-white">{assistantName}</h2>
              <p className="text-xs font-medium text-cyan-300 mt-1">{hologramStatusLabel}</p>
            </div>

            <div className="mt-4 w-full grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  onToggleLiveVision?.();
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                  isCameraOpen
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-cyan-500/30 bg-white/5 hover:bg-white/10 text-slate-100'
                }`}
              >
                <Eye className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>
                  {isCameraOpen
                    ? language === 'bn'
                      ? 'ভিশন বন্ধ করুন'
                      : 'Stop Vision'
                    : language === 'bn'
                      ? 'লাইভ ভিশন'
                      : 'Live Vision'}
                </span>
              </button>

              <button
                type="button"
                disabled={loadingBriefing}
                onClick={() => {
                  unlockAudioPlayback();
                  void loadProactiveBriefing(true);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-cyan-500/30 bg-white/5 hover:bg-white/10 text-slate-100 text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>
                  {loadingBriefing
                    ? language === 'bn'
                      ? 'ব্রিফিং হচ্ছে...'
                      : 'Briefing...'
                    : language === 'bn'
                      ? 'স্মার্ট ব্রিফিং'
                      : 'Daily Briefing'}
                </span>
              </button>
            </div>

            <div className="mt-2.5 w-full grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  onOpenQuickDialer();
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <PhoneCall className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>{language === 'bn' ? 'ডায়ালার কল' : 'Phone Dialer'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  onOpenQuickWhatsApp();
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>{language === 'bn' ? 'WhatsApp কল' : 'WhatsApp'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                unlockAudioPlayback();
                if (googleContactsConnected) {
                  onNavigate('memory');
                } else {
                  void onConnectGoogleContacts?.();
                }
              }}
              className="mt-2 w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-blue-400/35 bg-blue-500/10 hover:bg-blue-500/20 text-blue-100 text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-blue-300 shrink-0" />
              <span className="tabular-nums">
                {googleContactsConnected
                  ? language === 'bn'
                    ? `Google Contacts যুক্ত (${googleContactsCount})`
                    : `Google Contacts synced (${googleContactsCount})`
                  : language === 'bn'
                    ? 'Google Contacts যুক্ত করুন'
                    : 'Connect Google Contacts'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                unlockAudioPlayback();
                onOpenLiveNews?.();
              }}
              className="mt-2 w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-100 text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Newspaper className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>{language === 'bn' ? 'চলমান সংবাদ' : 'Live News'}</span>
            </button>
          </div>

          <div className="pt-4 border-t border-cyan-500/20 grid grid-cols-3 gap-4 tabular-nums text-center">
            <div>
              <p className="text-xs text-cyan-200/75">{t.nav.tasks}</p>
              <p className="text-lg font-bold mt-0.5 text-white">{tasks.length}</p>
            </div>
            <div>
              <p className="text-xs text-cyan-200/75">{t.nav.memory}</p>
              <p className="text-lg font-bold mt-0.5 text-white">{memories.length}</p>
            </div>
            <div>
              <p className="text-xs text-cyan-200/75">{t.nav.chat}</p>
              <p className="text-lg font-bold mt-0.5 text-white">{conversations.length}</p>
            </div>
          </div>
        </section>

        {/* 3. Large Continuous Live Voice Button + 4. Text Command Input + 5. Send Button */}
        <section className="lg:col-span-7 rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6 flex flex-col justify-between gap-4 shadow-sm">
          <button
            type="button"
            onClick={liveVoice.onToggleLive}
            className={`w-full min-h-[84px] rounded-2xl px-6 py-4 flex flex-col items-center justify-center gap-2.5 border transition-all ${
              liveVoice.isActive
                ? 'bg-gradient-to-r from-violet-600 to-blue-600 border-violet-400 text-white'
                : 'bg-slate-50 dark:bg-[#17203A] border-blue-200 dark:border-blue-900/60 hover:border-blue-500 text-slate-900 dark:text-slate-50'
            }`}
          >
            <div className="flex items-center gap-4">
              <span
                className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                  liveVoice.isActive
                    ? 'bg-white/20 text-white'
                    : 'bg-gradient-to-br from-blue-600 to-violet-600 text-white'
                }`}
              >
                {liveVoice.isActive ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </span>
              <span className="text-base font-semibold text-left">
                {liveVoice.status === 'connecting'
                  ? language === 'bn'
                    ? 'লাইভ ভয়েস সংযুক্ত হচ্ছে...'
                    : 'Connecting live voice...'
                  : liveVoice.status === 'speaking'
                    ? language === 'bn'
                      ? `${assistantName} কথা বলছে — থামাতে ট্যাপ করুন বা কথা বলে থামান`
                      : `${assistantName} is speaking — tap to stop or speak to interrupt`
                    : liveVoice.status === 'listening'
                      ? t.voiceListening
                      : t.voicePrompt}
              </span>
            </div>

            {liveVoice.isActive && (
              <div className="w-full max-w-xs h-1.5 rounded-full bg-white/25 overflow-hidden">
                <div
                  className="h-full bg-white transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${Math.max(0.08, liveVoice.micLevel / 100)})` }}
                />
              </div>
            )}
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {language === 'bn'
                ? 'সর্বদা কমান্ড নেওয়ার মোড (অটো-রি-কানেক্ট)'
                : 'Always-On Command Mode (Auto-Reconnect)'}
            </span>
            <button
              type="button"
              onClick={liveVoice.onToggleAlwaysOn}
              className={`min-h-[32px] px-3 py-1 rounded-xl text-xs font-semibold border transition-colors ${
                liveVoice.alwaysOn
                  ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-600 dark:text-slate-400'
              }`}
            >
              {liveVoice.alwaysOn
                ? language === 'bn'
                  ? 'সর্বদা চালু: ON'
                  : 'Always-On: ON'
                : language === 'bn'
                  ? 'সর্বদা চালু: OFF'
                  : 'Always-On: OFF'}
            </button>
          </div>

          {liveVoice.isActive && (liveVoice.liveUserText || liveVoice.liveAssistantText) && (
            <div className="rounded-2xl border border-violet-200 dark:border-violet-900/50 bg-violet-50/70 dark:bg-violet-950/25 p-3.5 space-y-1.5 text-sm">
              {liveVoice.liveUserText && (
                <p className="text-slate-700 dark:text-slate-200">
                  <span className="font-semibold text-blue-600 dark:text-blue-400">
                    {language === 'bn' ? 'আপনি: ' : 'You: '}
                  </span>
                  {liveVoice.liveUserText}
                </p>
              )}
              {liveVoice.liveAssistantText && (
                <p className="text-slate-900 dark:text-slate-50">
                  <span className="font-semibold text-violet-600 dark:text-violet-400">
                    {assistantName}:{' '}
                  </span>
                  {liveVoice.liveAssistantText}
                </p>
              )}
            </div>
          )}

          {liveVoice.liveError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{liveVoice.liveError}</p>
          )}

          <form onSubmit={handleFormSubmit} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={commandText}
                maxLength={8000}
                onChange={(e) => setCommandText(e.target.value)}
                placeholder={t.commandPlaceholder}
                className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                disabled={busy || (!commandText.trim() && attachments.length === 0)}
                className="min-h-[48px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>{sending ? (language === 'bn' ? 'ভাবছি...' : 'Thinking...') : t.send}</span>
              </button>
            </div>
            <GeminiComposerControls
              language={language}
              attachments={attachments}
              thinkingMode={thinkingMode}
              useSearch={useSearch}
              onAddAttachments={onAddAttachments}
              onRemoveAttachment={onRemoveAttachment}
              onChangeThinkingMode={onChangeThinkingMode}
              onToggleSearch={onToggleSearch}
            />
          </form>

          {errorBanner && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{errorBanner}</p>
          )}

          {lastAssistantReply && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#17203A] border border-slate-200 dark:border-[#1E2947] flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 mb-1">
                  {assistantName}
                </p>
                <RichMessageContent
                  content={lastAssistantReply}
                  sources={lastReplySources}
                  language={language}
                />
              </div>
              <div className="flex flex-col gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSpeakReply(lastAssistantReply)}
                  aria-label={language === 'bn' ? 'শুনুন' : 'Listen'}
                  className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-[#1E2947] flex items-center justify-center text-blue-600 dark:text-blue-400 hover:bg-white dark:hover:bg-[#11182B]"
                >
                  {speaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(lastAssistantReply).then(() => {
                      setCopiedReply(true);
                      window.setTimeout(() => setCopiedReply(false), 1800);
                    });
                  }}
                  aria-label={language === 'bn' ? 'কপি করুন' : 'Copy'}
                  className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-[#1E2947] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#11182B]"
                >
                  {copiedReply ? (
                    <CheckIcon className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          )}

          {briefing && (
            <div className="rounded-2xl border border-cyan-200 dark:border-cyan-900/50 bg-cyan-50/60 dark:bg-[#0D1A2D] p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-cyan-800 dark:text-cyan-300">
                    {briefing.greeting}
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-200 mt-1 leading-relaxed">
                    {briefing.briefing}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudioPlayback();
                    void handleSpeakReply(`${briefing.greeting}. ${briefing.briefing}`);
                  }}
                  aria-label={language === 'bn' ? 'ব্রিফিং শুনুন' : 'Listen to briefing'}
                  className="min-h-[34px] min-w-[34px] rounded-lg border border-cyan-200 dark:border-cyan-800/60 flex items-center justify-center text-cyan-700 dark:text-cyan-300 hover:bg-white dark:hover:bg-[#11182B] shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {briefing.suggestions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {briefing.suggestions.map((sug, idx) => (
                    <button
                      key={`${sug.label}-${idx}`}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        unlockAudioPlayback();
                        void submitCommand(sug.command, 'text');
                      }}
                      className="min-h-[34px] px-3 py-1 rounded-xl border border-cyan-200 dark:border-cyan-800/60 bg-white dark:bg-[#11182B] text-xs font-semibold text-slate-800 dark:text-cyan-100 hover:border-cyan-400 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {sug.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {micPerm !== 'granted' && (
            <button
              type="button"
              onClick={() => void handleQuickAllowPermissions()}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-colors"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                {language === 'bn'
                  ? 'মাইক্রোফোন, ক্যামেরা, লোকেশন, নোটিফিকেশন ও সকল অ্যাপ পারমিশন Allow করুন'
                  : 'Allow Microphone, Camera, Location, Notifications & All App Permissions'}
              </span>
            </button>
          )}
        </section>
      </div>

      {/* 10. Quick Access Cards */}
      <section>
        <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-400 mb-3">
          {t.quickAccess}
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { tab: 'chat' as NavTab, label: t.nav.chat, count: conversations.length, icon: MessageSquare },
            { tab: 'tasks' as NavTab, label: t.nav.tasks, count: tasks.length, icon: CheckSquare },
            { tab: 'calendar' as NavTab, label: t.nav.calendar, count: events.length, icon: Calendar },
            { tab: 'memory' as NavTab, label: t.nav.memory, count: memories.length, icon: Brain },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.tab}
                type="button"
                onClick={() => onNavigate(card.tab)}
                className="min-h-[72px] p-4 rounded-2xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] hover:border-blue-400 dark:hover:border-blue-600 transition-colors flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-[#17203A] text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {card.label}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {card.count}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">{t.todaysTasks}</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {t.actions.addTask}
            </button>
          </div>
          {pendingTasks.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">{t.empty.tasks}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {pendingTasks.slice(0, 5).map((task) => {
                const done = task.status === 'completed';
                return (
                  <li key={task.id} className="py-3 flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => void onToggleTask(task)}
                      aria-label={`Toggle ${task.title}`}
                      className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        done
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 hover:border-blue-500'
                      }`}
                    >
                      {done && <Check className="w-3.5 h-3.5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          done
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {task.priority}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {task.category}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">{t.upcomingReminders}</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {t.actions.addReminder}
            </button>
          </div>
          {activeReminders.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">{t.empty.reminders}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {activeReminders.map((rem) => (
                <li key={rem.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Bell className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium truncate ${
                          rem.isCompleted
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {rem.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {rem.remindAt}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {rem.repeatInterval}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onToggleReminder(rem)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 dark:border-[#1E2947] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#17203A] shrink-0"
                  >
                    {rem.isCompleted ? 'Done' : 'Mark'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">{t.todaysSchedule}</h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {t.actions.addEvent}
            </button>
          </div>
          {todayEvents.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">{t.empty.events}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {todayEvents.map((ev) => (
                <li key={ev.id} className="py-3 flex items-start gap-3">
                  <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{ev.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {ev.startTime}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 dark:border-[#1E2947] bg-white dark:bg-[#11182B] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">{t.recentActivities}</h2>
          </div>
          {activities.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">{t.empty.activities}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-[#1E2947]">
              {activities.slice(0, 5).map((act) => (
                <li key={act.id} className="py-3 flex items-start gap-3">
                  <Clock className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {act.action}
                      <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                      <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                        {act.module}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {act.summary}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
