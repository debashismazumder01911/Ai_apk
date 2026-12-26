import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  Home,
  MessageSquare,
  CheckSquare,
  Calendar,
  Brain,
  Settings,
  Sun,
  Moon,
  Camera,
  Mic,
  MicOff,
} from 'lucide-react';
import { AppLaunchCard } from './components/AppLaunchCard';
import { AuthScreen } from './components/AuthScreen';
import { CalendarView } from './components/CalendarView';
import {
  CameraCapturePanel,
  type CameraControllerState,
  type CameraFacingMode,
} from './components/CameraCapturePanel';
import { ChatView } from './components/ChatView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FacebookActionCard } from './components/FacebookActionCard';
import { HomeDashboard } from './components/HomeDashboard';
import { LiveNewsCard } from './components/LiveNewsCard';
import { MemoryView } from './components/MemoryView';
import { PhoneCallCard } from './components/PhoneCallCard';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { WhatsAppCallCard } from './components/WhatsAppCallCard';
import { YouTubeActionCard } from './components/YouTubeActionCard';
import {
  auth,
  clearGoogleAccessToken,
  googleProvider,
  setGoogleAccessToken,
} from './firebase';
import { getTranslations } from './i18n/translations';
import { useLiveVoiceSession, type LiveToolCallPayload } from './hooks/useLiveVoiceSession';
import { askAssistant, speakAssistantReply, stopSpeaking } from './services/aiAssistantService';
import {
  connectGoogleContactsWithPopup,
  fetchGoogleContacts,
  GoogleContactsAuthError,
  googleContactsToMemoryItems,
  type GoogleContact,
} from './services/googleContactsService';
import {
  addConversationMessage,
  createCalendarEvent,
  createConversation,
  createMemory,
  createNote,
  createReminder,
  createTask,
  deleteDocumentById,
  ensureUserProfile,
  logActivity,
  subscribeConversationMessages,
  subscribeUserCollection,
  subscribeUserProfile,
  toggleReminder,
  updateCalendarEventStatus,
  updateTaskStatus,
  updateUserPreferences,
} from './services/firestoreService';
import {
  buildDialerIntentUrl,
  buildDialerUrl,
  normalizeDialerNumber,
  resolveDialerContact,
} from './utils/dialer';
import {
  getPreferredWhatsAppLaunchUrl,
  normalizeWhatsAppPhone,
  resolveWhatsAppContact,
} from './utils/whatsapp';
import { isAndroidDevice, pickPreferredLaunchUrl, triggerExternalLaunch } from './utils/launcher';
import { buildFacebookUrls, getPreferredFacebookLaunchUrl } from './utils/facebook';
import { dataUrlToPromptAttachment } from './utils/attachments';
import { buildMobileAppLaunch } from './utils/mobileApps';
import { type BeforeInstallPromptEvent } from './utils/permissions';
import { ensureYouTubeIframeApi, resolveYouTubeUrls } from './utils/youtube';
import type {
  ActivityLog,
  AssistantThinkingMode,
  CalendarEvent,
  Conversation,
  ConversationMessage,
  GroundingSource,
  LanguageCode,
  MemoryItem,
  NavTab,
  NewsCategory,
  NoteItem,
  PendingAppLaunchAction,
  PendingFacebookAction,
  PendingNewsAction,
  PendingPhoneCallAction,
  PendingWhatsAppAction,
  PendingYouTubeAction,
  PromptAttachment,
  ReminderItem,
  TaskItem,
  ThemeMode,
  UserProfile,
  YouTubeControlCommand,
  YouTubeControlSignal,
} from './types';

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [language, setLanguage] = useState<LanguageCode>('bn');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [lastAssistantReply, setLastAssistantReply] = useState<string | null>(null);
  const [lastReplySources, setLastReplySources] = useState<GroundingSource[]>([]);
  const [messageSources, setMessageSources] = useState<Record<string, GroundingSource[]>>({});
  const [pendingAttachments, setPendingAttachments] = useState<PromptAttachment[]>([]);
  const [thinkingMode, setThinkingMode] = useState<AssistantThinkingMode>('fast');
  const [useSearch, setUseSearch] = useState(false);

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [googleContacts, setGoogleContacts] = useState<GoogleContact[]>([]);
  const [googleContactsConnected, setGoogleContactsConnected] = useState(false);
  const [googleContactsLoading, setGoogleContactsLoading] = useState(false);
  const [googleContactsError, setGoogleContactsError] = useState<string | null>(null);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [pendingPhoneCall, setPendingPhoneCall] = useState<PendingPhoneCallAction | null>(null);
  const [pendingWhatsAppCall, setPendingWhatsAppCall] = useState<PendingWhatsAppAction | null>(null);
  const [pendingYouTubeAction, setPendingYouTubeAction] = useState<PendingYouTubeAction | null>(null);
  const [youtubeVolume, setYoutubeVolume] = useState<number>(85);
  const [youtubeControlSignal, setYoutubeControlSignal] = useState<YouTubeControlSignal | null>(null);
  const [pendingFacebookAction, setPendingFacebookAction] = useState<PendingFacebookAction | null>(null);
  const [pendingAppLaunch, setPendingAppLaunch] = useState<PendingAppLaunchAction | null>(null);
  const [pendingNewsAction, setPendingNewsAction] = useState<PendingNewsAction | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [cameraState, setCameraState] = useState<CameraControllerState>({
    isOpen: false,
    facingMode: 'environment',
    captureNonce: 0,
    pendingAutoCapture: false,
  });
  const [runtimeError, setRuntimeError] = useState<Error | null>(null);
  const migratedAssistantRef = useRef(false);
  const activeConvIdRef = useRef<string | null>(null);
  const msgCountRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const scheduleLiveReleaseRef = useRef<() => void>(() => {});

  useEffect(() => {
    activeConvIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    msgCountRef.current = messages.length;
  }, [messages.length]);

  if (runtimeError) {
    throw runtimeError;
  }

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  useEffect(() => {
    void ensureYouTubeIframeApi();
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;
  const isVerified = Boolean(user?.emailVerified);

  useEffect(() => {
    if (!authReady || !uid || !isVerified) {
      setProfile(null);
      setTasks([]);
      setReminders([]);
      setEvents([]);
      setMemories([]);
      setGoogleContacts([]);
      setGoogleContactsConnected(false);
      setGoogleContactsLoading(false);
      setGoogleContactsError(null);
      clearGoogleAccessToken();
      setNotes([]);
      setActivities([]);
      setConversations([]);
      setActiveConversationId(null);
      setMessages([]);
      setLastAssistantReply(null);
      setPendingPhoneCall(null);
      setPendingWhatsAppCall(null);
      setPendingYouTubeAction(null);
      setPendingFacebookAction(null);
      setPendingAppLaunch(null);
      setPendingNewsAction(null);
      setCameraState({
        isOpen: false,
        facingMode: 'environment',
        captureNonce: 0,
        pendingAutoCapture: false,
      });
      migratedAssistantRef.current = false;
      return;
    }

    void ensureUserProfile({
      uid,
      displayName: user?.displayName || user?.email?.split('@')[0] || 'User',
      email: user?.email || '',
      photoUrl: user?.photoURL || '',
      preferredLanguage: 'bn',
      themeMode: theme,
    }).catch((err) => setRuntimeError(err as Error));

    const unsubs = [
      subscribeUserProfile(
        uid,
        (nextProfile) => {
          if (nextProfile) {
            const legacyNames = new Set(['Aura', 'জেনি', 'Jeni', 'jeni']);
            if (!migratedAssistantRef.current && legacyNames.has((nextProfile.assistantName || '').trim())) {
              migratedAssistantRef.current = true;
              void updateUserPreferences(uid, {
                assistantName: 'Archer AI',
                preferredLanguage: 'bn',
              });
            }
            const resolvedProfile = legacyNames.has((nextProfile.assistantName || '').trim())
              ? { ...nextProfile, assistantName: 'Archer AI' }
              : nextProfile;
            setProfile(resolvedProfile);
            setLanguage(nextProfile.preferredLanguage);
            setTheme(nextProfile.themeMode === 'light' ? 'light' : 'dark');
          }
        },
        (err) => setRuntimeError(err),
      ),
      subscribeUserCollection<TaskItem>('tasks', uid, 'createdAt', 'desc', 50, setTasks, setRuntimeError),
      subscribeUserCollection<ReminderItem>('reminders', uid, 'remindAt', 'asc', 50, setReminders, setRuntimeError),
      subscribeUserCollection<CalendarEvent>('calendar_events', uid, 'startTime', 'asc', 50, setEvents, setRuntimeError),
      subscribeUserCollection<MemoryItem>('memories', uid, 'updatedAt', 'desc', 50, setMemories, setRuntimeError),
      subscribeUserCollection<NoteItem>('notes', uid, 'updatedAt', 'desc', 50, setNotes, setRuntimeError),
      subscribeUserCollection<ActivityLog>('activity_logs', uid, 'createdAt', 'desc', 30, setActivities, setRuntimeError),
      subscribeUserCollection<Conversation>(
        'conversations',
        uid,
        'updatedAt',
        'desc',
        25,
        (list) => {
          setConversations(list);
          setActiveConversationId((curr) => curr || (list[0]?.id ?? null));
        },
        setRuntimeError,
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, isVerified]);

  useEffect(() => {
    if (!authReady || !uid || !isVerified || !activeConversationId) {
      setMessages([]);
      return;
    }
    return subscribeConversationMessages(activeConversationId, uid, setMessages, setRuntimeError);
  }, [authReady, uid, isVerified, activeConversationId]);

  const handleLanguageChange = async (lang: LanguageCode) => {
    setLanguage(lang);
    if (uid && isVerified) {
      await updateUserPreferences(uid, { preferredLanguage: lang });
    }
  };

  const handleThemeChange = async (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    if (uid && isVerified) {
      await updateUserPreferences(uid, { themeMode: nextTheme });
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailRegister = async (name: string, email: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      await sendEmailVerification(cred.user);
      setUser({ ...cred.user });
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const loadGoogleContactsWithToken = useCallback(async (explicitToken?: string | null) => {
    setGoogleContactsLoading(true);
    setGoogleContactsError(null);
    try {
      const list = await fetchGoogleContacts(explicitToken);
      setGoogleContacts(list);
      setGoogleContactsConnected(true);
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        setGoogleContactsConnected(false);
      }
      setGoogleContactsError(
        err instanceof Error
          ? err.message
          : language === 'bn'
            ? 'Google Contacts লোড করা যায়নি।'
            : 'Failed to load Google Contacts.',
      );
    } finally {
      setGoogleContactsLoading(false);
    }
  }, [language]);

  const handleConnectGoogleContacts = useCallback(async () => {
    setGoogleContactsLoading(true);
    setGoogleContactsError(null);
    try {
      const list = await connectGoogleContactsWithPopup();
      setGoogleContacts(list);
      setGoogleContactsConnected(true);
      if (uid) {
        void logActivity({
          uid,
          action: 'Google Contacts synced',
          summary: `${list.length} contacts loaded`,
          module: 'memory',
        });
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setGoogleContactsError(
          language === 'bn'
            ? 'Google অনুমোদন বাতিল করা হয়েছে। পুনরায় চেষ্টা করুন।'
            : 'Google authorization was cancelled. Please try again.',
        );
      } else {
        setGoogleContactsError(
          err instanceof Error
            ? err.message
            : language === 'bn'
              ? 'Google Contacts যুক্ত করা যায়নি।'
              : 'Could not connect Google Contacts.',
        );
      }
    } finally {
      setGoogleContactsLoading(false);
    }
  }, [language, uid]);

  const handleRefreshGoogleContacts = useCallback(async () => {
    await loadGoogleContactsWithToken();
  }, [loadGoogleContactsWithToken]);

  const allContactMemories = useMemo<MemoryItem[]>(() => {
    if (googleContacts.length === 0) return memories;
    const savedDigits = new Set<string>();
    for (const m of memories) {
      if (m.category === 'contact') {
        const tail = m.content.replace(/\D/g, '').slice(-10);
        if (tail.length >= 6) savedDigits.add(tail);
      }
    }
    const extraGoogle = googleContactsToMemoryItems(googleContacts, uid || '', language).filter(
      (gm) => {
        const tail = gm.content.replace(/\D/g, '').slice(-10);
        return tail.length < 6 || !savedDigits.has(tail);
      },
    );
    return [...memories, ...extraGoogle];
  }, [googleContacts, language, memories, uid]);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      if (cred?.accessToken) {
        setGoogleAccessToken(cred.accessToken);
        void loadGoogleContactsWithToken(cred.accessToken);
      }
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const persistTurnMessages = useCallback(
    (userText: string, assistantText: string, inputMode: 'text' | 'voice') => {
      if (!uid || !isVerified) return;
      saveQueueRef.current = saveQueueRef.current
        .then(async () => {
          let convId = activeConvIdRef.current;
          let count = msgCountRef.current;
          const seedTitle = (userText || assistantText || 'নতুন আলোচনা').slice(0, 48);

          if (!convId) {
            convId = await createConversation(uid, seedTitle, language);
            activeConvIdRef.current = convId;
            setActiveConversationId(convId);
            count = 0;
          }

          if (userText.trim()) {
            count += 1;
            await addConversationMessage({
              uid,
              conversationId: convId,
              role: 'user',
              content: userText.trim(),
              inputMode,
              language,
              nextCount: count,
            });
          }

          if (assistantText.trim()) {
            count += 1;
            await addConversationMessage({
              uid,
              conversationId: convId,
              role: 'assistant',
              content: assistantText.trim(),
              inputMode,
              language,
              nextCount: count,
            });
          }

          msgCountRef.current = count;

          await logActivity({
            uid,
            action: `${profile?.assistantName || 'Archer AI'} উত্তর দিয়েছে`,
            summary: (assistantText || userText).slice(0, 160),
            module: inputMode === 'voice' ? 'voice' : 'chat',
          });
        })
        .catch((err) => {
          console.warn('Background turn save error:', err);
        });
    },
    [isVerified, language, profile?.assistantName, uid],
  );

  const applyNavTab = useCallback((rawTab: string) => {
    const normalized = rawTab.trim().toLowerCase();
    const validTabs: NavTab[] = ['home', 'chat', 'tasks', 'calendar', 'memory', 'settings'];
    const target: NavTab = validTabs.includes(normalized as NavTab)
      ? (normalized as NavTab)
      : 'home';
    setActiveTab(target);
    if (typeof window !== 'undefined') {
      if (target === 'home') {
        window.focus?.();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const applyCameraCommand = useCallback((rawCommand: string, rawFacing?: string) => {
    const cmd = rawCommand.trim().toLowerCase();
    const normalizedFacing = (rawFacing || '').trim().toLowerCase();
    const explicitFacing: CameraFacingMode | null =
      normalizedFacing === 'user' || normalizedFacing === 'front'
        ? 'user'
        : normalizedFacing === 'environment' || normalizedFacing === 'back'
          ? 'environment'
          : null;

    setCameraState((prev) => {
      if (cmd === 'close') {
        return {
          ...prev,
          isOpen: false,
          pendingAutoCapture: false,
        };
      }

      if (cmd === 'capture') {
        const targetFacing = explicitFacing || prev.facingMode;
        if (!prev.isOpen || targetFacing !== prev.facingMode) {
          return {
            ...prev,
            isOpen: true,
            facingMode: targetFacing,
            pendingAutoCapture: true,
          };
        }
        return {
          ...prev,
          captureNonce: prev.captureNonce + 1,
          pendingAutoCapture: false,
        };
      }

      if (cmd === 'switch') {
        const nextFacing: CameraFacingMode =
          explicitFacing || (prev.facingMode === 'user' ? 'environment' : 'user');
        return {
          ...prev,
          isOpen: true,
          facingMode: nextFacing,
          pendingAutoCapture: false,
        };
      }

      return {
        ...prev,
        isOpen: true,
        facingMode: explicitFacing || prev.facingMode,
        pendingAutoCapture: false,
      };
    });
  }, []);

  const dispatchYouTubeControl = useCallback(
    (rawCommand: string, volumeRaw?: string) => {
      const normalized = rawCommand.trim().toLowerCase() as YouTubeControlCommand;
      const validCommands: YouTubeControlCommand[] = [
        'next',
        'previous',
        'volume_up',
        'volume_down',
        'set_volume',
        'pause',
        'play',
        'mute',
        'unmute',
        'close',
      ];
      const command: YouTubeControlCommand = validCommands.includes(normalized)
        ? normalized
        : 'next';

      if (command === 'close') {
        setPendingYouTubeAction(null);
        return;
      }

      if (!pendingYouTubeAction && (command === 'play' || command === 'next')) {
        stopSpeaking();
        void resolveYouTubeUrls('bangla song').then((urls) => {
          setPendingYouTubeAction({
            id: `${Date.now()}`,
            query: urls.query,
            webUrl: urls.webUrl,
            appUrl: urls.appUrl,
            intentUrl: urls.intentUrl,
            videoId: urls.videoId,
            videoTitle: urls.videoTitle,
            fallbackVideoIds: urls.fallbackVideoIds,
            candidates: urls.candidates,
          });
        });
        return;
      }

      let parsedVolume: number | undefined;
      if (volumeRaw !== undefined && volumeRaw !== '') {
        const numeric = Number(String(volumeRaw).replace(/[^0-9.]/g, ''));
        if (Number.isFinite(numeric)) {
          parsedVolume = Math.max(0, Math.min(100, Math.round(numeric)));
        }
      }

      if (command === 'volume_up') {
        setYoutubeVolume((prev) => Math.min(100, prev + 20));
      } else if (command === 'volume_down') {
        setYoutubeVolume((prev) => Math.max(5, prev - 20));
      } else if (command === 'set_volume' && typeof parsedVolume === 'number') {
        setYoutubeVolume(parsedVolume);
      }

      setYoutubeControlSignal({
        nonce: Date.now(),
        command,
        volume: parsedVolume,
      });
    },
    [pendingYouTubeAction],
  );

  const handleLiveToolCall = useCallback(
    (call: LiveToolCallPayload) => {
      if (!uid || !isVerified) return;
      const args = call.args || {};

      if (call.name === 'phone_call') {
        const contactName = String(args.contactName || '').trim();
        const phoneNumber = String(args.phoneNumber || '').trim();
        if (!contactName && !phoneNumber) {
          stopSpeaking();
          triggerExternalLaunch(
            isAndroidDevice() ? buildDialerIntentUrl() : buildDialerUrl(),
          );
          setPendingPhoneCall({
            id: `${Date.now()}`,
            contactName: '',
            phoneNumber: null,
            displayPhone: null,
            openDialerOnly: true,
            needsPhone: false,
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          void logActivity({
            uid,
            action: 'Phone Dialer opened',
            summary: 'Mobile Dialer App',
            module: 'voice',
          });
          return;
        }
        const resolved = resolveDialerContact(contactName, phoneNumber, allContactMemories);
        if (resolved.phoneNumber) {
          stopSpeaking();
          triggerExternalLaunch(
            isAndroidDevice()
              ? buildDialerIntentUrl(resolved.phoneNumber)
              : buildDialerUrl(resolved.phoneNumber),
          );
        }
        setPendingPhoneCall({
          id: `${Date.now()}`,
          contactName: resolved.contactName || contactName,
          phoneNumber: resolved.phoneNumber,
          displayPhone: resolved.displayPhone,
          openDialerOnly: false,
          needsPhone: !resolved.phoneNumber,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Phone call prepared',
          summary: resolved.displayPhone
            ? `${resolved.contactName} (${resolved.displayPhone})`
            : resolved.contactName || contactName,
          module: 'voice',
        });
      } else if (call.name === 'whatsapp_call') {
        const contactName = String(args.contactName || '').trim();
        const phoneNumber = String(args.phoneNumber || '').trim();
        const callMode = String(args.callMode || 'audio') === 'video' ? 'video' : 'audio';
        if (!contactName && !phoneNumber) {
          stopSpeaking();
          triggerExternalLaunch(getPreferredWhatsAppLaunchUrl(null, isAndroidDevice()));
          setPendingWhatsAppCall({
            id: `${Date.now()}`,
            contactName: '',
            phoneDigits: null,
            displayPhone: null,
            callMode,
            needsPhone: true,
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          void logActivity({
            uid,
            action: 'WhatsApp launcher opened',
            summary: 'WhatsApp App',
            module: 'voice',
          });
          return;
        }
        const resolved = resolveWhatsAppContact(contactName, phoneNumber, allContactMemories);
        if (resolved.phoneDigits) {
          stopSpeaking();
          triggerExternalLaunch(
            getPreferredWhatsAppLaunchUrl(resolved.phoneDigits, isAndroidDevice()),
          );
        }
        setPendingWhatsAppCall({
          id: `${Date.now()}`,
          contactName: resolved.contactName || contactName,
          phoneDigits: resolved.phoneDigits,
          displayPhone: resolved.displayPhone,
          callMode,
          needsPhone: !resolved.phoneDigits,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'WhatsApp call prepared',
          summary: resolved.displayPhone
            ? `${resolved.contactName} (${resolved.displayPhone})`
            : resolved.contactName || contactName,
          module: 'voice',
        });
      } else if (call.name === 'save_contact') {
        const name = String(args.name || '').trim();
        const phoneRaw = String(args.phoneNumber || '').trim();
        if (name && phoneRaw) {
          const norm = normalizeWhatsAppPhone(phoneRaw);
          const stored = norm.isValid ? norm.displayPhone : phoneRaw;
          void createMemory({
            uid,
            title: name,
            content: stored,
            category: 'contact',
            importance: 'high',
            language,
          });
          void logActivity({
            uid,
            action: 'WhatsApp contact saved',
            summary: `${name} (${stored})`,
            module: 'memory',
          });
        }
      } else if (call.name === 'open_youtube') {
        const q = String(args.query || '');
        stopSpeaking();
        void resolveYouTubeUrls(q).then((urls) => {
          setPendingYouTubeAction({
            id: `${Date.now()}`,
            query: urls.query,
            webUrl: urls.webUrl,
            appUrl: urls.appUrl,
            intentUrl: urls.intentUrl,
            videoId: urls.videoId,
            videoTitle: urls.videoTitle,
            fallbackVideoIds: urls.fallbackVideoIds,
            candidates: urls.candidates,
          });
          if (!urls.videoId) {
            scheduleLiveReleaseRef.current();
            triggerExternalLaunch(pickPreferredLaunchUrl(urls, isAndroidDevice()));
          }
          void logActivity({
            uid,
            action: 'YouTube playback started',
            summary: urls.videoTitle || urls.query || 'YouTube Home',
            module: 'voice',
          });
        });
      } else if (call.name === 'open_facebook') {
        const q = String(args.query || '');
        const urls = buildFacebookUrls(q);
        stopSpeaking();
        triggerExternalLaunch(getPreferredFacebookLaunchUrl(urls, isAndroidDevice()));
        setPendingFacebookAction({
          id: `${Date.now()}`,
          query: urls.query,
          webUrl: urls.webUrl,
          appUrl: urls.appUrl,
          intentUrl: urls.intentUrl,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Facebook launch prepared',
          summary: urls.query || 'Facebook Home',
          module: 'voice',
        });
      } else if (call.name === 'open_app') {
        const appName = String(args.appName || '');
        const q = String(args.query || '');
        const lower = appName.trim().toLowerCase();
        if (lower.includes('youtube') || lower.includes('ইউটিউব')) {
          handleLiveToolCall({ name: 'open_youtube', args: { query: q } });
          return;
        }
        if (lower.includes('facebook') || lower.includes('ফেসবুক')) {
          handleLiveToolCall({ name: 'open_facebook', args: { query: q } });
          return;
        }
        if (
          (lower.includes('whatsapp') || lower.includes('হোয়াটসঅ্যাপ') || lower.includes('ওয়াটসঅ্যাপ')) &&
          !lower.includes('business') &&
          !lower.includes('বিজনেস')
        ) {
          handleLiveToolCall({ name: 'whatsapp_call', args: { contactName: q, phoneNumber: q } });
          return;
        }
        if (
          lower.includes('phone') ||
          lower.includes('dialer') ||
          lower.includes('ফোন') ||
          lower.includes('ডায়ালার')
        ) {
          handleLiveToolCall({ name: 'phone_call', args: { contactName: q, phoneNumber: q } });
          return;
        }
        if (lower.includes('camera') || lower.includes('ক্যামেরা')) {
          applyCameraCommand('open');
          return;
        }
        if (lower.includes('home') || lower.includes('হোম')) {
          applyNavTab('home');
          return;
        }
        const launch = buildMobileAppLaunch(appName, q);
        stopSpeaking();
        triggerExternalLaunch(pickPreferredLaunchUrl(launch, isAndroidDevice()));
        setPendingAppLaunch(launch);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'App launch prepared',
          summary: launch.displayLabel,
          module: 'voice',
        });
      } else if (call.name === 'navigate_tab') {
        const target = String(args.tab || 'home');
        applyNavTab(target);
        void logActivity({
          uid,
          action: 'Navigated screen',
          summary: target,
          module: 'voice',
        });
      } else if (call.name === 'youtube_control') {
        const cmd = String(args.command || 'next');
        const vol = args.volume !== undefined ? String(args.volume) : '';
        dispatchYouTubeControl(cmd, vol);
        void logActivity({
          uid,
          action: `YouTube ${cmd}`,
          summary: vol ? `${cmd} (${vol}%)` : cmd,
          module: 'voice',
        });
      } else if (call.name === 'camera_control') {
        const cmd = String(args.command || 'open');
        const facing = String(args.facingMode || '');
        applyCameraCommand(cmd, facing);
        void logActivity({
          uid,
          action: `Camera ${cmd}`,
          summary: facing || 'camera',
          module: 'voice',
        });
      } else if (call.name === 'show_news') {
        const rawCat = String(args.category || 'top').trim().toLowerCase();
        const validCats: NewsCategory[] = ['top', 'bangladesh', 'world', 'tech', 'sports', 'business'];
        const category: NewsCategory = validCats.includes(rawCat as NewsCategory)
          ? (rawCat as NewsCategory)
          : 'top';
        const query = String(args.query || '').trim();
        setPendingNewsAction({
          id: `${Date.now()}`,
          category,
          query,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Live news opened',
          summary: query ? `${category}: ${query}` : category,
          module: 'voice',
        });
      } else if (call.name === 'create_task' && args.title) {
        void createTask({
          uid,
          title: String(args.title),
          description: String(args.description || ''),
          priority: 'medium',
          dueDate: String(args.dueDate || new Date().toISOString().slice(0, 10)),
          category: 'Personal',
        });
      } else if (call.name === 'create_reminder' && args.title) {
        void createReminder({
          uid,
          title: String(args.title),
          remindAt: String(
            args.remindAt || new Date(Date.now() + 3600000).toISOString().slice(0, 16).replace('T', ' '),
          ),
          repeatInterval: 'none',
        });
      } else if (call.name === 'create_event' && args.title) {
        const start = String(args.startTime || new Date().toISOString().slice(0, 16).replace('T', ' '));
        void createCalendarEvent({
          uid,
          title: String(args.title),
          description: String(args.description || ''),
          startTime: start,
          endTime: start,
          location: '',
        });
      } else if (call.name === 'create_memory' && args.title) {
        void createMemory({
          uid,
          title: String(args.title),
          content: String(args.content || args.title),
          category: 'fact',
          importance: 'medium',
          language,
        });
      } else if (call.name === 'create_note' && args.title) {
        void createNote({
          uid,
          title: String(args.title),
          body: String(args.body || args.title),
          tags: ['jeni'],
        });
      } else if (call.name === 'complete_task' && args.title) {
        const needle = String(args.title).trim().toLowerCase();
        const matched = tasks.find(
          (t) =>
            t.status !== 'completed' &&
            (t.title.toLowerCase().includes(needle) || needle.includes(t.title.toLowerCase())),
        );
        if (matched) {
          void updateTaskStatus(matched.id, 'completed');
        }
      }
    },
    [allContactMemories, applyCameraCommand, applyNavTab, dispatchYouTubeControl, isVerified, language, tasks, uid],
  );

  const liveVoice = useLiveVoiceSession({
    enabled: Boolean(authReady && uid && isVerified),
    language,
    assistantName: profile?.assistantName || 'Archer AI',
    buildSessionConfig: () => ({
      assistantName: profile?.assistantName || 'Archer AI',
      language,
      history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
      context: {
        contacts: allContactMemories
          .filter((m) => m.category === 'contact')
          .slice(0, 60)
          .map((m) => ({ name: m.title, phoneOrDetails: m.content })),
        tasks: tasks.slice(0, 8).map((t) => ({ title: t.title, status: t.status, priority: t.priority })),
        reminders: reminders.slice(0, 8).map((r) => ({ title: r.title, remindAt: r.remindAt, isCompleted: r.isCompleted })),
        events: events.slice(0, 8).map((e) => ({ title: e.title, startTime: e.startTime, location: e.location })),
        memories: memories
          .filter((m) => m.category !== 'contact')
          .slice(0, 8)
          .map((m) => ({ title: m.title, content: m.content, category: m.category })),
      },
    }),
    onTurnComplete: (userText, assistantText) => {
      if (assistantText.trim()) {
        setLastAssistantReply(assistantText.trim());
      }
      persistTurnMessages(userText, assistantText, 'voice');
    },
    onToolCall: handleLiveToolCall,
  });

  const stopLiveSession = liveVoice.stopSession;
  scheduleLiveReleaseRef.current = liveVoice.scheduleReleaseAfterTurn;

  useEffect(() => {
    if (!user || !isVerified) {
      stopLiveSession();
    }
  }, [isVerified, stopLiveSession, user]);

  const handleSendCommand = async (
    text: string,
    inputMode: 'text' | 'voice' = 'text',
  ): Promise<string | null> => {
    if (!uid || !isVerified) return null;

    const assistantName = profile?.assistantName || 'Archer AI';
    const attachedForTurn = pendingAttachments;
    if (attachedForTurn.length > 0) {
      setPendingAttachments([]);
    }

    const normalizedQuery = text.toLowerCase();
    const queryWords = normalizedQuery.split(/\s+/).filter((w) => w.length >= 2);
    const allContactsOnly = allContactMemories.filter((m) => m.category === 'contact');
    const matchedContacts =
      queryWords.length > 0
        ? allContactsOnly.filter((c) => {
            const lowerTitle = c.title.toLowerCase();
            return (
              lowerTitle.includes(normalizedQuery) ||
              queryWords.some((w) => w.length >= 2 && lowerTitle.includes(w))
            );
          })
        : [];
    const prioritizedContacts = Array.from(
      new Map([...matchedContacts, ...allContactsOnly].map((c) => [c.id, c])).values(),
    ).slice(0, 60);
    const nonContactMemories = memories.filter((m) => m.category !== 'contact');

    const aiResponse = await askAssistant({
      message: text,
      language,
      assistantName,
      history: messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      attachments: attachedForTurn,
      thinkingMode,
      useSearch,
      context: { tasks, reminders, events, memories: [...prioritizedContacts, ...nonContactMemories] },
    });

    const sources = aiResponse.sources ?? [];
    setLastAssistantReply(aiResponse.reply);
    setLastReplySources(sources);
    if (sources.length > 0) {
      setMessageSources((prev) => ({
        ...prev,
        [aiResponse.reply.slice(0, 120)]: sources,
      }));
    }

    const skipSingleShotTts =
      aiResponse.actionType === 'phone_call' ||
      aiResponse.actionType === 'whatsapp_call' ||
      aiResponse.actionType === 'open_youtube' ||
      aiResponse.actionType === 'youtube_control' ||
      aiResponse.actionType === 'open_facebook' ||
      aiResponse.actionType === 'open_app' ||
      aiResponse.secondaryActionType === 'phone_call' ||
      aiResponse.secondaryActionType === 'whatsapp_call' ||
      aiResponse.secondaryActionType === 'open_youtube' ||
      aiResponse.secondaryActionType === 'youtube_control' ||
      aiResponse.secondaryActionType === 'open_facebook' ||
      aiResponse.secondaryActionType === 'open_app';

    if (profile?.voiceEnabled !== false && !skipSingleShotTts) {
      const spokenSnippet = aiResponse.reply
        .replace(/```[\s\S]*?```/g, language === 'bn' ? 'কোডটি নিচে দেওয়া হয়েছে।' : 'The code is provided below.')
        .replace(/[*#`]/g, '')
        .trim()
        .slice(0, 650);
      if (spokenSnippet) {
        void speakAssistantReply(spokenSnippet).catch((err) => {
          console.warn('TTS playback skipped:', err);
        });
      }
    } else if (skipSingleShotTts) {
      stopSpeaking();
    }

    const runStructuredAction = async (
      actionType?: string,
      actionTitle?: string,
      actionDetails?: string,
      actionDateTime?: string,
    ) => {
      if (!actionType || actionType === 'none') return;

      if (actionType === 'phone_call') {
        const cleanTitle = (actionTitle || '').trim();
        const cleanDetails = (actionDetails || '').trim();
        if (!cleanTitle && !cleanDetails) {
          stopSpeaking();
          triggerExternalLaunch(
            isAndroidDevice() ? buildDialerIntentUrl() : buildDialerUrl(),
          );
          setPendingPhoneCall({
            id: `${Date.now()}`,
            contactName: '',
            phoneNumber: null,
            displayPhone: null,
            openDialerOnly: true,
            needsPhone: false,
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          void logActivity({
            uid,
            action: 'Phone Dialer opened',
            summary: 'Mobile Dialer App',
            module: inputMode === 'voice' ? 'voice' : 'chat',
          });
          return;
        }
        const resolved = resolveDialerContact(cleanTitle || text, cleanDetails, allContactMemories);
        if (resolved.phoneNumber) {
          stopSpeaking();
          triggerExternalLaunch(
            isAndroidDevice()
              ? buildDialerIntentUrl(resolved.phoneNumber)
              : buildDialerUrl(resolved.phoneNumber),
          );
        }
        setPendingPhoneCall({
          id: `${Date.now()}`,
          contactName: resolved.contactName || cleanTitle,
          phoneNumber: resolved.phoneNumber,
          displayPhone: resolved.displayPhone,
          openDialerOnly: false,
          needsPhone: !resolved.phoneNumber,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Phone call prepared',
          summary: resolved.displayPhone
            ? `${resolved.contactName} (${resolved.displayPhone})`
            : resolved.contactName || text.slice(0, 80),
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'whatsapp_call') {
        const cleanTitle = (actionTitle || '').trim();
        const cleanDetails = (actionDetails || '').trim();
        const preferWeb = actionDateTime === 'web';
        const callMode = actionDateTime === 'video' ? 'video' : 'audio';
        if (!cleanTitle && !cleanDetails) {
          stopSpeaking();
          if (!liveVoice.alwaysOn) stopLiveSession();
          triggerExternalLaunch(getPreferredWhatsAppLaunchUrl(null, isAndroidDevice(), preferWeb));
          setPendingWhatsAppCall({
            id: `${Date.now()}`,
            contactName: '',
            phoneDigits: null,
            displayPhone: null,
            callMode,
            needsPhone: true,
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          void logActivity({
            uid,
            action: preferWeb ? 'WhatsApp Web opened' : 'WhatsApp launcher opened',
            summary: preferWeb ? 'https://web.whatsapp.com/' : 'WhatsApp App',
            module: inputMode === 'voice' ? 'voice' : 'chat',
          });
          return;
        }
        const resolved = resolveWhatsAppContact(cleanTitle, cleanDetails, allContactMemories);
        if (resolved.phoneDigits) {
          stopSpeaking();
          if (!liveVoice.alwaysOn) stopLiveSession();
          triggerExternalLaunch(
            getPreferredWhatsAppLaunchUrl(resolved.phoneDigits, isAndroidDevice(), preferWeb),
          );
        }
        setPendingWhatsAppCall({
          id: `${Date.now()}`,
          contactName: resolved.contactName || cleanTitle,
          phoneDigits: resolved.phoneDigits,
          displayPhone: resolved.displayPhone,
          callMode,
          needsPhone: !resolved.phoneDigits,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'WhatsApp call prepared',
          summary: resolved.displayPhone
            ? `${resolved.contactName} (${resolved.displayPhone})`
            : resolved.contactName || text.slice(0, 80),
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'save_contact' && actionTitle && actionDetails) {
        const norm = normalizeWhatsAppPhone(actionDetails);
        const storedPhone = norm.isValid ? norm.displayPhone : actionDetails;
        void createMemory({
          uid,
          title: actionTitle,
          content: storedPhone,
          category: 'contact',
          importance: 'high',
          language,
        });
        void logActivity({
          uid,
          action: 'WhatsApp contact saved',
          summary: `${actionTitle} (${storedPhone})`,
          module: 'memory',
        });
      } else if (actionType === 'open_youtube') {
        stopSpeaking();
        const urls = await resolveYouTubeUrls(actionTitle || '');
        if (!urls.videoId) {
          stopLiveSession();
          triggerExternalLaunch(pickPreferredLaunchUrl(urls, isAndroidDevice()));
        }
        setPendingYouTubeAction({
          id: `${Date.now()}`,
          query: urls.query,
          webUrl: urls.webUrl,
          appUrl: urls.appUrl,
          intentUrl: urls.intentUrl,
          videoId: urls.videoId,
          videoTitle: urls.videoTitle,
          fallbackVideoIds: urls.fallbackVideoIds,
          candidates: urls.candidates,
        });
        void logActivity({
          uid,
          action: 'YouTube playback started',
          summary: urls.videoTitle || urls.query || 'YouTube Home',
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'youtube_control') {
        dispatchYouTubeControl(actionTitle || 'next', actionDetails);
        void logActivity({
          uid,
          action: `YouTube ${actionTitle || 'control'}`,
          summary: actionDetails ? `${actionTitle} (${actionDetails}%)` : actionTitle || 'control',
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'open_facebook') {
        stopSpeaking();
        if (!liveVoice.alwaysOn) stopLiveSession();
        const urls = buildFacebookUrls(actionTitle || '');
        triggerExternalLaunch(getPreferredFacebookLaunchUrl(urls, isAndroidDevice()));
        setPendingFacebookAction({
          id: `${Date.now()}`,
          query: urls.query,
          webUrl: urls.webUrl,
          appUrl: urls.appUrl,
          intentUrl: urls.intentUrl,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Facebook launch prepared',
          summary: urls.query || 'Facebook Home',
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'open_app') {
        const appName = actionTitle || '';
        const q = actionDetails || '';
        const lower = appName.trim().toLowerCase();
        if (lower.includes('youtube') || lower.includes('ইউটিউব')) {
          await runStructuredAction('open_youtube', q);
          return;
        }
        if (lower.includes('facebook') || lower.includes('ফেসবুক')) {
          await runStructuredAction('open_facebook', q);
          return;
        }
        if (
          (lower.includes('whatsapp') || lower.includes('হোয়াটসঅ্যাপ') || lower.includes('ওয়াটসঅ্যাপ')) &&
          !lower.includes('business') &&
          !lower.includes('বিজনেস')
        ) {
          await runStructuredAction('whatsapp_call', q, q);
          return;
        }
        if (
          lower.includes('phone') ||
          lower.includes('dialer') ||
          lower.includes('ফোন') ||
          lower.includes('ডায়ালার')
        ) {
          await runStructuredAction('phone_call', q, q);
          return;
        }
        if (lower.includes('camera') || lower.includes('ক্যামেরা')) {
          applyCameraCommand('open');
          return;
        }
        if (lower.includes('home') || lower.includes('হোম')) {
          applyNavTab('home');
          return;
        }
        stopSpeaking();
        if (!liveVoice.alwaysOn) stopLiveSession();
        const launch = buildMobileAppLaunch(appName, q);
        triggerExternalLaunch(pickPreferredLaunchUrl(launch, isAndroidDevice()));
        setPendingAppLaunch(launch);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'App launch prepared',
          summary: launch.displayLabel,
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'navigate_tab') {
        const target = actionTitle || 'home';
        applyNavTab(target);
        void logActivity({
          uid,
          action: 'Navigated screen',
          summary: target,
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'camera_action') {
        const cmd = actionTitle || 'open';
        const facing =
          actionDetails ||
          (/ফ্রন্ট|সামনে|front|selfie|সেলফি/i.test(text)
            ? 'user'
            : /ব্যাক|পেছন|back|rear/i.test(text)
              ? 'environment'
              : '');
        applyCameraCommand(cmd, facing);
        void logActivity({
          uid,
          action: `Camera ${cmd}`,
          summary: facing || 'camera',
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'show_news') {
        const rawCat = String(actionTitle || 'top').trim().toLowerCase();
        const validCats: NewsCategory[] = ['top', 'bangladesh', 'world', 'tech', 'sports', 'business'];
        const category: NewsCategory = validCats.includes(rawCat as NewsCategory)
          ? (rawCat as NewsCategory)
          : 'top';
        const query = String(actionDetails || '').trim();
        setPendingNewsAction({
          id: `${Date.now()}`,
          category,
          query,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        void logActivity({
          uid,
          action: 'Live news opened',
          summary: query ? `${category}: ${query}` : category,
          module: inputMode === 'voice' ? 'voice' : 'chat',
        });
      } else if (actionType === 'create_task' && actionTitle) {
        void createTask({
          uid,
          title: actionTitle,
          description: actionDetails || '',
          priority: 'medium',
          dueDate: actionDateTime || new Date().toISOString().slice(0, 10),
          category: 'Personal',
        });
      } else if (actionType === 'create_reminder' && actionTitle) {
        void createReminder({
          uid,
          title: actionTitle,
          remindAt:
            actionDateTime ||
            new Date(Date.now() + 3600000).toISOString().slice(0, 16).replace('T', ' '),
          repeatInterval: 'none',
        });
      } else if (actionType === 'create_event' && actionTitle) {
        const start =
          actionDateTime || new Date().toISOString().slice(0, 16).replace('T', ' ');
        void createCalendarEvent({
          uid,
          title: actionTitle,
          description: actionDetails || '',
          startTime: start,
          endTime: start,
          location: '',
        });
      } else if (actionType === 'create_memory' && actionTitle) {
        void createMemory({
          uid,
          title: actionTitle,
          content: actionDetails || actionTitle,
          category: 'fact',
          importance: 'medium',
          language,
        });
      } else if (actionType === 'create_note' && actionTitle) {
        void createNote({
          uid,
          title: actionTitle,
          body: actionDetails || actionTitle,
          tags: ['jeni'],
        });
      } else if (actionType === 'complete_task' && actionTitle) {
        const needle = actionTitle.trim().toLowerCase();
        const matched = tasks.find(
          (t) =>
            t.status !== 'completed' &&
            (t.title.toLowerCase().includes(needle) || needle.includes(t.title.toLowerCase())),
        );
        if (matched) {
          void updateTaskStatus(matched.id, 'completed');
        }
      }
    };

    if (Array.isArray(aiResponse.actions) && aiResponse.actions.length > 0) {
      for (const act of aiResponse.actions) {
        if (act.actionType && act.actionType !== 'none') {
          await runStructuredAction(
            act.actionType,
            act.actionTitle,
            act.actionDetails,
            act.actionDateTime,
          );
        }
      }
    } else {
      await runStructuredAction(
        aiResponse.actionType,
        aiResponse.actionTitle,
        aiResponse.actionDetails,
        aiResponse.actionDateTime,
      );

      if (aiResponse.secondaryActionType && aiResponse.secondaryActionType !== 'none') {
        await runStructuredAction(
          aiResponse.secondaryActionType,
          aiResponse.secondaryActionTitle,
          aiResponse.secondaryActionDetails,
          aiResponse.secondaryActionDateTime,
        );
      }
    }

    const userHistoryText =
      text.trim() ||
      attachedForTurn.map((a) => `[${a.name}]`).join(', ') ||
      (language === 'bn' ? 'সংযুক্ত ফাইল' : 'Attached file');

    persistTurnMessages(userHistoryText, aiResponse.reply, inputMode);

    return aiResponse.reply;
  };

  const handleSaveContactAndDial = async (name: string, phone: string) => {
    if (!uid || !isVerified) return;
    const norm = normalizeDialerNumber(phone);
    if (!norm.isValid) {
      throw new Error(
        language === 'bn' ? 'সঠিক মোবাইল নম্বর দিন।' : 'Please enter a valid phone number.',
      );
    }
    const cleanName = name.trim() || norm.displayPhone;
    await createMemory({
      uid,
      title: cleanName,
      content: norm.displayPhone,
      category: 'contact',
      importance: 'high',
      language,
    });
    await logActivity({
      uid,
      action: 'Phone contact saved',
      summary: `${cleanName} (${norm.displayPhone})`,
      module: 'memory',
    });
    setPendingPhoneCall({
      id: `${Date.now()}`,
      contactName: cleanName,
      phoneNumber: norm.dialString,
      displayPhone: norm.displayPhone,
      openDialerOnly: false,
      needsPhone: false,
    });
    stopSpeaking();
    triggerExternalLaunch(buildDialerUrl(norm.dialString));
  };

  const handleSaveContactAndCall = async (name: string, phone: string) => {
    if (!uid || !isVerified) return;
    const norm = normalizeWhatsAppPhone(phone);
    if (!norm.isValid) {
      throw new Error(
        language === 'bn' ? 'সঠিক মোবাইল নম্বর দিন।' : 'Please enter a valid phone number.',
      );
    }
    const cleanName = name.trim() || norm.displayPhone;
    await createMemory({
      uid,
      title: cleanName,
      content: norm.displayPhone,
      category: 'contact',
      importance: 'high',
      language,
    });
    await logActivity({
      uid,
      action: 'WhatsApp contact saved',
      summary: `${cleanName} (${norm.displayPhone})`,
      module: 'memory',
    });
    setPendingWhatsAppCall((prev) => ({
      id: `${Date.now()}`,
      contactName: cleanName,
      phoneDigits: norm.digits,
      displayPhone: norm.displayPhone,
      callMode: prev?.callMode || 'audio',
      needsPhone: false,
    }));
    stopSpeaking();
    if (!liveVoice.alwaysOn) stopLiveSession();
    triggerExternalLaunch(getPreferredWhatsAppLaunchUrl(norm.digits, isAndroidDevice()));
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFF] dark:bg-[#090D1A]">
        <p className="text-sm text-slate-600 dark:text-slate-400">লোড হচ্ছে...</p>
      </div>
    );
  }

  if (!user || !isVerified) {
    return (
      <AuthScreen
        user={user}
        language={language}
        theme={theme}
        busy={busy}
        error={authError}
        onLanguageChange={(l) => void handleLanguageChange(l)}
        onThemeToggle={() => void handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
        onEmailSignIn={handleEmailSignIn}
        onEmailRegister={handleEmailRegister}
        onGoogleSignIn={handleGoogleSignIn}
        onResendVerification={async () => {
          if (auth.currentUser) await sendEmailVerification(auth.currentUser);
        }}
        onRefreshVerification={async () => {
          if (!auth.currentUser) return;
          setBusy(true);
          try {
            await auth.currentUser.reload();
            setUser(auth.currentUser ? ({ ...auth.currentUser } as User) : null);
          } finally {
            setBusy(false);
          }
        }}
        onSignOut={async () => {
          await signOut(auth);
        }}
      />
    );
  }

  const t = getTranslations(language);
  const assistantName = profile?.assistantName || 'Archer AI';

  const navItems: { id: NavTab; label: string; icon: typeof Home }[] = [
    { id: 'home', label: t.nav.home, icon: Home },
    { id: 'chat', label: t.nav.chat, icon: MessageSquare },
    { id: 'tasks', label: t.nav.tasks, icon: CheckSquare },
    { id: 'calendar', label: t.nav.calendar, icon: Calendar },
    { id: 'memory', label: t.nav.memory, icon: Brain },
    { id: 'settings', label: t.nav.settings, icon: Settings },
  ];

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFF] dark:bg-[#090D1A] text-slate-900 dark:text-slate-100 pb-36 lg:pb-8">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-[#1E2947] bg-white/95 dark:bg-[#090D1A]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-6">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base sm:text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              {assistantName}
            </span>
            {liveVoice.isActive && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 text-[11px] font-semibold whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-500 animate-pulse" />
                {language === 'bn' ? 'সক্রিয়' : 'Live'}
              </span>
            )}
          </div>

          <nav className="hidden lg:flex items-center gap-6">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'text-blue-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void liveVoice.toggleLiveSession()}
              aria-label={liveVoice.isActive ? `${assistantName} বন্ধ করুন` : `${assistantName} চালু করুন`}
              className={`min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                liveVoice.isActive
                  ? 'border-violet-500 bg-violet-600 text-white'
                  : 'border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/40'
              }`}
            >
              {liveVoice.isActive ? <Mic className="w-4 h-4 animate-pulse" /> : <MicOff className="w-4 h-4" />}
              <span className="hidden sm:inline">
                {liveVoice.isActive
                  ? language === 'bn'
                    ? `${assistantName} শুনছে`
                    : `${assistantName} Live`
                  : language === 'bn'
                    ? `${assistantName} ভয়েস`
                    : `${assistantName} Voice`}
              </span>
            </button>
            {activeTab !== 'home' && (
              <button
                type="button"
                onClick={() => applyNavTab('home')}
                aria-label={t.nav.home}
                className="lg:hidden min-h-[38px] px-2.5 py-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center gap-1 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors whitespace-nowrap shrink-0"
              >
                <Home className="w-4 h-4" />
                <span>{t.nav.home}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => applyCameraCommand(cameraState.isOpen ? 'close' : 'open')}
              aria-label={language === 'bn' ? 'ক্যামেরা' : 'Camera'}
              title={language === 'bn' ? 'ক্যামেরা' : 'Camera'}
              className={`min-h-[38px] min-w-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center transition-colors shrink-0 ${
                cameraState.isOpen
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-[#1E2947] hover:bg-slate-100 dark:hover:bg-[#17203A]'
              }`}
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
              aria-label={t.settings.theme}
              className="min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#1E2947] text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-[#17203A] transition-colors whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span className="hidden sm:inline">{theme === 'dark' ? t.settings.light : t.settings.dark}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6">
        <CameraCapturePanel
          language={language}
          state={cameraState}
          isLiveVoiceActive={liveVoice.isActive}
          onStreamVideoFrame={liveVoice.sendVideoFrame}
          onAskWithPhoto={(dataUrl) => {
            const att = dataUrlToPromptAttachment(
              dataUrl,
              language === 'bn' ? 'ক্যামেরা-ছবি.jpg' : 'camera-photo.jpg',
            );
            if (att) {
              setPendingAttachments((prev) => [...prev.slice(-4), att]);
              applyCameraCommand('close');
              setActiveTab((curr) => (curr === 'home' || curr === 'chat' ? curr : 'home'));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          onSwitchLens={(next) => applyCameraCommand('switch', next)}
          onRequestCapture={() => applyCameraCommand('capture')}
          onClearAutoCapture={() =>
            setCameraState((prev) => ({ ...prev, pendingAutoCapture: false }))
          }
          onCloseCamera={() => applyCameraCommand('close')}
          onPhotoCaptured={(facing) => {
            if (uid) {
              void logActivity({
                uid,
                action: 'Camera photo captured',
                summary: facing === 'user' ? 'Front camera' : 'Back camera',
                module: 'voice',
              });
            }
          }}
        />
        {pendingYouTubeAction && (
          <div className="mb-4 sm:mb-5">
            <YouTubeActionCard
              language={language}
              action={pendingYouTubeAction}
              controlSignal={youtubeControlSignal}
              volume={youtubeVolume}
              onVolumeChange={setYoutubeVolume}
              isLiveAssistantActive={liveVoice.isActive}
              assistantName={assistantName}
              onToggleLiveAssistant={() => void liveVoice.toggleLiveSession()}
              onDismiss={() => setPendingYouTubeAction(null)}
              onBeforeExternalLaunch={() => {
                stopSpeaking();
                stopLiveSession();
              }}
            />
          </div>
        )}
        {pendingPhoneCall && (
          <div className="mb-4 sm:mb-5">
            <PhoneCallCard
              key={pendingPhoneCall.id}
              language={language}
              action={pendingPhoneCall}
              contacts={allContactMemories}
              onDismiss={() => setPendingPhoneCall(null)}
              onSaveContactAndDial={handleSaveContactAndDial}
              onBeforeExternalLaunch={() => {
                stopSpeaking();
                if (!liveVoice.alwaysOn) stopLiveSession();
              }}
            />
          </div>
        )}
        {pendingWhatsAppCall && (
          <div className="mb-4 sm:mb-5">
            <WhatsAppCallCard
              key={pendingWhatsAppCall.id}
              language={language}
              action={pendingWhatsAppCall}
              contacts={allContactMemories}
              onDismiss={() => setPendingWhatsAppCall(null)}
              onSaveContactAndCall={handleSaveContactAndCall}
              onBeforeExternalLaunch={() => {
                stopSpeaking();
                if (!liveVoice.alwaysOn) stopLiveSession();
              }}
            />
          </div>
        )}
        {pendingFacebookAction && (
          <div className="mb-4 sm:mb-5">
            <FacebookActionCard
              language={language}
              action={pendingFacebookAction}
              onDismiss={() => setPendingFacebookAction(null)}
              onBeforeExternalLaunch={() => {
                stopSpeaking();
                if (!liveVoice.alwaysOn) stopLiveSession();
              }}
            />
          </div>
        )}
        {pendingAppLaunch && (
          <div className="mb-4 sm:mb-5">
            <AppLaunchCard
              language={language}
              action={pendingAppLaunch}
              onDismiss={() => setPendingAppLaunch(null)}
              onBeforeExternalLaunch={() => {
                stopSpeaking();
                if (!liveVoice.alwaysOn) stopLiveSession();
              }}
            />
          </div>
        )}
        {pendingNewsAction && (
          <div className="mb-4 sm:mb-5">
            <LiveNewsCard
              key={pendingNewsAction.id}
              language={language}
              action={pendingNewsAction}
              onDismiss={() => setPendingNewsAction(null)}
            />
          </div>
        )}
        {activeTab === 'home' && (
          <HomeDashboard
            profile={profile}
            userEmail={user.email || ''}
            userName={user.displayName || 'User'}
            language={language}
            tasks={tasks}
            reminders={reminders}
            events={events}
            activities={activities}
            conversations={conversations}
            memories={memories}
            lastAssistantReply={lastAssistantReply}
            lastReplySources={lastReplySources}
            attachments={pendingAttachments}
            thinkingMode={thinkingMode}
            useSearch={useSearch}
            onAddAttachments={(next) =>
              setPendingAttachments((prev) => [...prev, ...next].slice(0, 6))
            }
            onRemoveAttachment={(id) =>
              setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
            }
            onChangeThinkingMode={setThinkingMode}
            onToggleSearch={() => setUseSearch((prev) => !prev)}
            liveVoice={{
              status: liveVoice.status,
              isActive: liveVoice.isActive,
              alwaysOn: liveVoice.alwaysOn,
              micLevel: liveVoice.micLevel,
              liveUserText: liveVoice.liveUserText,
              liveAssistantText: liveVoice.liveAssistantText,
              liveError: liveVoice.liveError,
              onToggleLive: () => void liveVoice.toggleLiveSession(),
              onToggleAlwaysOn: liveVoice.toggleAlwaysOn,
            }}
            onOpenQuickDialer={() => {
              setPendingPhoneCall({
                id: `${Date.now()}`,
                contactName: '',
                phoneNumber: null,
                displayPhone: null,
                openDialerOnly: true,
                needsPhone: false,
              });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenQuickWhatsApp={() => {
              setPendingWhatsAppCall({
                id: `${Date.now()}`,
                contactName: '',
                phoneDigits: null,
                displayPhone: null,
                callMode: 'audio',
                needsPhone: true,
              });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            googleContactsConnected={googleContactsConnected}
            googleContactsCount={googleContacts.length}
            onConnectGoogleContacts={handleConnectGoogleContacts}
            onOpenLiveNews={() => {
              setPendingNewsAction({
                id: `${Date.now()}`,
                category: 'top',
                query: '',
              });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            isCameraOpen={cameraState.isOpen}
            onToggleLiveVision={() => {
              if (cameraState.isOpen) {
                applyCameraCommand('close');
                return;
              }
              applyCameraCommand('open', 'environment');
              if (!liveVoice.isActive) {
                void liveVoice.startLive({ silentError: false });
              }
            }}
            onAllowAllPermissions={async () => {
              await updateUserPreferences(uid!, {
                voiceEnabled: true,
                notificationsEnabled: true,
              });
              void liveVoice.startLive({ silentError: true });
            }}
            onNavigate={setActiveTab}
            onSendCommand={handleSendCommand}
            onToggleTask={async (task) => {
              const next = task.status === 'completed' ? 'pending' : 'completed';
              await updateTaskStatus(task.id, next);
              await logActivity({
                uid: uid!,
                action: next === 'completed' ? 'Task completed' : 'Task reopened',
                summary: task.title,
                module: 'tasks',
              });
            }}
            onToggleReminder={async (rem) => {
              await toggleReminder(rem.id, !rem.isCompleted);
              await logActivity({
                uid: uid!,
                action: !rem.isCompleted ? 'Reminder done' : 'Reminder active',
                summary: rem.title,
                module: 'reminders',
              });
            }}
          />
        )}

        {activeTab === 'chat' && (
          <ChatView
            language={language}
            assistantName={assistantName}
            conversations={conversations}
            activeConversationId={activeConversationId}
            messages={messages}
            messageSources={messageSources}
            attachments={pendingAttachments}
            thinkingMode={thinkingMode}
            useSearch={useSearch}
            onAddAttachments={(next) =>
              setPendingAttachments((prev) => [...prev, ...next].slice(0, 6))
            }
            onRemoveAttachment={(id) =>
              setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
            }
            onChangeThinkingMode={setThinkingMode}
            onToggleSearch={() => setUseSearch((prev) => !prev)}
            liveVoice={{
              status: liveVoice.status,
              isActive: liveVoice.isActive,
              alwaysOn: liveVoice.alwaysOn,
              micLevel: liveVoice.micLevel,
              liveUserText: liveVoice.liveUserText,
              liveAssistantText: liveVoice.liveAssistantText,
              liveError: liveVoice.liveError,
              onToggleLive: () => void liveVoice.toggleLiveSession(),
              onToggleAlwaysOn: liveVoice.toggleAlwaysOn,
            }}
            onSelectConversation={setActiveConversationId}
            onCreateConversation={async () => {
              const id = await createConversation(uid!, language === 'bn' ? 'নতুন আলোচনা' : 'New Thread', language);
              setActiveConversationId(id);
            }}
            onSendMessage={(content, mode) => handleSendCommand(content, mode || 'text')}
          />
        )}

        {activeTab === 'tasks' && (
          <TasksView
            language={language}
            tasks={tasks}
            reminders={reminders}
            onCreateTask={async (params) => {
              await createTask({ uid: uid!, ...params });
              await logActivity({ uid: uid!, action: 'Task created', summary: params.title, module: 'tasks' });
            }}
            onToggleTask={async (task) => {
              const next = task.status === 'completed' ? 'pending' : 'completed';
              await updateTaskStatus(task.id, next);
              await logActivity({ uid: uid!, action: 'Task updated', summary: task.title, module: 'tasks' });
            }}
            onDeleteTask={(id) => deleteDocumentById('tasks', id)}
            onCreateReminder={async (params) => {
              await createReminder({ uid: uid!, ...params });
              await logActivity({ uid: uid!, action: 'Reminder scheduled', summary: params.title, module: 'reminders' });
            }}
            onToggleReminder={(rem) => toggleReminder(rem.id, !rem.isCompleted)}
            onDeleteReminder={(id) => deleteDocumentById('reminders', id)}
          />
        )}

        {activeTab === 'calendar' && (
          <CalendarView
            language={language}
            events={events}
            onCreateEvent={async (params) => {
              await createCalendarEvent({ uid: uid!, ...params });
              await logActivity({ uid: uid!, action: 'Event scheduled', summary: params.title, module: 'calendar' });
            }}
            onUpdateStatus={(id, status) => updateCalendarEventStatus(id, status)}
            onDeleteEvent={(id) => deleteDocumentById('calendar_events', id)}
          />
        )}

        {activeTab === 'memory' && (
          <MemoryView
            language={language}
            memories={memories}
            notes={notes}
            googleContacts={googleContacts}
            googleContactsConnected={googleContactsConnected}
            googleContactsLoading={googleContactsLoading}
            googleContactsError={googleContactsError}
            onConnectGoogleContacts={handleConnectGoogleContacts}
            onRefreshGoogleContacts={handleRefreshGoogleContacts}
            onCreateMemory={async (params) => {
              await createMemory({ uid: uid!, ...params, language });
              await logActivity({ uid: uid!, action: 'Memory stored', summary: params.title, module: 'memory' });
            }}
            onDeleteMemory={(id) => deleteDocumentById('memories', id)}
            onCreateNote={async (params) => {
              await createNote({ uid: uid!, ...params });
              await logActivity({ uid: uid!, action: 'Note saved', summary: params.title, module: 'notes' });
            }}
            onDeleteNote={(id) => deleteDocumentById('notes', id)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            profile={profile}
            userEmail={user.email || ''}
            language={language}
            theme={theme}
            canInstallHomeScreen={Boolean(installPrompt)}
            onInstallHomeScreen={async () => {
              if (!installPrompt) return;
              await installPrompt.prompt();
              await installPrompt.userChoice;
              setInstallPrompt(null);
            }}
            onLanguageChange={handleLanguageChange}
            onThemeChange={handleThemeChange}
            onUpdateAssistantName={async (name) => {
              await updateUserPreferences(uid!, { assistantName: name });
              await logActivity({ uid: uid!, action: 'Assistant renamed', summary: name, module: 'settings' });
            }}
            onAllowAllPermissions={async () => {
              await updateUserPreferences(uid!, {
                voiceEnabled: true,
                notificationsEnabled: true,
              });
              await logActivity({
                uid: uid!,
                action: 'Permissions enabled',
                summary: 'Microphone, camera, location, notifications & all mobile app launch permissions enabled',
                module: 'settings',
              });
            }}
            onSignOut={async () => {
              await signOut(auth);
            }}
          />
        )}
      </main>

      <button
        type="button"
        onClick={() => void liveVoice.toggleLiveSession()}
        aria-label={liveVoice.isActive ? `${assistantName} বন্ধ করুন` : `${assistantName} চালু করুন`}
        className={`lg:hidden fixed bottom-[4.75rem] right-3.5 z-40 min-h-[46px] px-3.5 py-2 rounded-2xl shadow-lg border flex items-center gap-2 text-xs font-bold transition-all ${
          liveVoice.isActive
            ? 'bg-violet-600 text-white border-violet-400 shadow-violet-600/30'
            : 'bg-white/95 dark:bg-[#11182B]/95 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
        }`}
      >
        {liveVoice.isActive ? (
          <Mic className="w-4 h-4 animate-pulse" />
        ) : (
          <MicOff className="w-4 h-4" />
        )}
        <span>
          {liveVoice.isActive
            ? language === 'bn'
              ? `${assistantName} শুনছে`
              : `${assistantName} Active`
            : assistantName}
        </span>
      </button>

      <nav
        aria-label="Primary Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-16 pb-[env(safe-area-inset-bottom)] bg-white/95 dark:bg-[#090D1A]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#1E2947] grid grid-cols-6 items-center"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center px-1 transition-colors ${
                active
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium mt-0.5 truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
