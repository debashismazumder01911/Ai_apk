import type {
  ArcherBriefingData,
  AssistantThinkingMode,
  CalendarEvent,
  GroundingSource,
  LanguageCode,
  MemoryItem,
  NewsArticle,
  NewsCategory,
  PromptAttachment,
  ReminderItem,
  TaskItem,
} from '../types';
import {
  getStoredVoiceProfileId,
  getVoiceProfileById,
  type VoiceProfileId,
} from '../utils/voiceProfile';

export type AssistantActionType =
  | 'none'
  | 'phone_call'
  | 'whatsapp_call'
  | 'save_contact'
  | 'open_youtube'
  | 'youtube_control'
  | 'open_facebook'
  | 'open_app'
  | 'navigate_tab'
  | 'camera_action'
  | 'show_news'
  | 'create_task'
  | 'complete_task'
  | 'create_reminder'
  | 'create_event'
  | 'create_memory'
  | 'create_note';

export interface AssistantActionItem {
  actionType: AssistantActionType;
  actionTitle?: string;
  actionDetails?: string;
  actionDateTime?: string;
}

export interface AssistantActionSuggestion {
  reply: string;
  actionType: AssistantActionType;
  actionTitle?: string;
  actionDetails?: string;
  actionDateTime?: string;
  secondaryActionType?: AssistantActionType;
  secondaryActionTitle?: string;
  secondaryActionDetails?: string;
  secondaryActionDateTime?: string;
  actions?: AssistantActionItem[];
  sources?: GroundingSource[];
}

export async function askAssistant(params: {
  message: string;
  language: LanguageCode;
  assistantName: string;
  history: Array<{ role: string; content: string }>;
  attachments?: PromptAttachment[];
  thinkingMode?: AssistantThinkingMode;
  useSearch?: boolean;
  context: {
    tasks: TaskItem[];
    reminders: ReminderItem[];
    events: CalendarEvent[];
    memories: MemoryItem[];
  };
}): Promise<AssistantActionSuggestion> {
  const contactMemories = params.context.memories
    .filter((m) => m.category === 'contact')
    .slice(0, 30)
    .map((m) => ({
      name: m.title,
      phoneOrDetails: m.content,
    }));

  const response = await fetch('/api/assistant/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.message,
      language: params.language,
      assistantName: params.assistantName,
      history: params.history,
      thinkingMode: params.thinkingMode || 'fast',
      useSearch: Boolean(params.useSearch),
      attachments: (params.attachments || []).map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        dataBase64: a.dataBase64,
        textContent: a.textContent,
      })),
      context: {
        contacts: contactMemories,
        tasks: params.context.tasks.slice(0, 8).map((t) => ({
          title: t.title,
          status: t.status,
          priority: t.priority,
        })),
        reminders: params.context.reminders.slice(0, 8).map((r) => ({
          title: r.title,
          remindAt: r.remindAt,
          isCompleted: r.isCompleted,
        })),
        events: params.context.events.slice(0, 8).map((e) => ({
          title: e.title,
          startTime: e.startTime,
          location: e.location,
        })),
        memories: params.context.memories
          .filter((m) => m.category !== 'contact')
          .slice(0, 8)
          .map((m) => ({
            title: m.title,
            content: m.content,
            category: m.category,
          })),
      },
    }),
  });

  const data = (await response.json()) as Partial<AssistantActionSuggestion> & { error?: string };
  if (!response.ok || !data.reply) {
    throw new Error(data.error || 'Assistant reply failed.');
  }

  return {
    reply: data.reply,
    actionType: (data.actionType as AssistantActionType) || 'none',
    actionTitle: data.actionTitle,
    actionDetails: data.actionDetails,
    actionDateTime: data.actionDateTime,
    secondaryActionType: data.secondaryActionType as AssistantActionType | undefined,
    secondaryActionTitle: data.secondaryActionTitle,
    secondaryActionDetails: data.secondaryActionDetails,
    secondaryActionDateTime: data.secondaryActionDateTime,
    actions: Array.isArray(data.actions) ? data.actions : undefined,
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export async function fetchDailyBriefing(params: {
  language: LanguageCode;
  assistantName: string;
  userName: string;
  tasks: TaskItem[];
  reminders: ReminderItem[];
  events: CalendarEvent[];
}): Promise<ArcherBriefingData> {
  const response = await fetch('/api/assistant/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language: params.language,
      assistantName: params.assistantName,
      userName: params.userName,
      context: {
        tasks: params.tasks.slice(0, 8).map((t) => ({
          title: t.title,
          status: t.status,
          priority: t.priority,
        })),
        reminders: params.reminders.slice(0, 8).map((r) => ({
          title: r.title,
          remindAt: r.remindAt,
          isCompleted: r.isCompleted,
        })),
        events: params.events.slice(0, 8).map((e) => ({
          title: e.title,
          startTime: e.startTime,
          location: e.location,
        })),
      },
    }),
  });

  if (!response.ok) {
    throw new Error('Could not generate briefing.');
  }
  return (await response.json()) as ArcherBriefingData;
}

let sharedAudio: HTMLAudioElement | null = null;
let visibilityHooked = false;

function getSharedAudio(): HTMLAudioElement {
  if (!sharedAudio) {
    sharedAudio = new Audio();
  }
  if (!visibilityHooked && typeof document !== 'undefined') {
    visibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && sharedAudio && !sharedAudio.paused) {
        sharedAudio.pause();
      }
    });
  }
  return sharedAudio;
}

// Call synchronously inside user tap/submit handlers so mobile/desktop browsers
// allow playing the assistant's spoken audio reply after the async fetch completes.
export function unlockAudioPlayback(): void {
  try {
    const audio = getSharedAudio();
    audio.src =
      'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    void audio.play().catch(() => {});
  } catch {
    // Ignore unlock failures
  }
}

export function stopSpeaking(): void {
  if (sharedAudio) {
    sharedAudio.pause();
    sharedAudio.currentTime = 0;
  }
}

export async function speakAssistantReply(
  text: string,
  options?: { voiceProfileId?: VoiceProfileId; language?: LanguageCode },
): Promise<void> {
  stopSpeaking();
  const profileId = options?.voiceProfileId || getStoredVoiceProfileId();
  const profile = getVoiceProfileById(profileId);
  const response = await fetch('/api/assistant/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      voiceProfileId: profile.id,
      voiceName: profile.voiceName,
      language: options?.language,
    }),
  });

  const data = (await response.json()) as { audioBase64?: string; mimeType?: string; error?: string };
  if (!response.ok || !data.audioBase64) {
    throw new Error(data.error || 'Speech synthesis failed.');
  }

  const audio = getSharedAudio();
  audio.src = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
  await audio.play();
}

export async function transcribeAudioBlob(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  const audioBase64 = btoa(binary);
  const cleanMime = (blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';

  const response = await fetch('/api/assistant/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
      mimeType: cleanMime,
    }),
  });

  const data = (await response.json()) as { transcript?: string; error?: string };
  if (!response.ok || !data.transcript) {
    throw new Error(data.error || 'Transcription failed.');
  }
  return data.transcript;
}

export interface LiveNewsResponse {
  category: NewsCategory;
  lang: LanguageCode;
  query: string;
  updatedAt: string;
  items: NewsArticle[];
}

export async function fetchLiveNews(params: {
  category: NewsCategory;
  lang: LanguageCode;
  query?: string;
}): Promise<LiveNewsResponse> {
  const qs = new URLSearchParams({
    category: params.category,
    lang: params.lang,
  });
  if (params.query?.trim()) {
    qs.set('q', params.query.trim().slice(0, 120));
  }
  const res = await fetch(`/api/news?${qs.toString()}`);
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      (errBody as { error?: string })?.error || `Failed to load live news (${res.status})`,
    );
  }
  return (await res.json()) as LiveNewsResponse;
}

