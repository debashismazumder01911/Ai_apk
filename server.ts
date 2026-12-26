import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// speechMetadata and speechConfig require v1beta
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface AssistantContext {
  tasks?: Array<{ title: string; status: string; priority: string }>;
  reminders?: Array<{ title: string; remindAt: string; isCompleted: boolean }>;
  events?: Array<{ title: string; startTime: string; location?: string }>;
  memories?: Array<{ title: string; content: string; category: string }>;
  contacts?: Array<{ name: string; phoneOrDetails: string }>;
}

interface HistoryMessage {
  role: string;
  content: string;
}

function getApiErrorStatus(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED')) {
    return { status: 403, message: 'Gemini API permission denied. Please check GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (raw.includes('400') || raw.includes('API_KEY_INVALID')) {
    return { status: 400, message: 'Invalid Gemini API request or API key. Check Settings > Secrets.' };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'Gemini API quota exceeded. Please try again shortly.' };
  }
  return { status: 500, message: raw };
}

interface ReplyAttachmentPayload {
  name?: string;
  mimeType?: string;
  dataBase64?: string;
  textContent?: string;
}

interface GroundingSourceItem {
  title: string;
  uri: string;
}

interface WebSearchSnippet {
  title: string;
  uri: string;
  snippet: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchLiveWebResults(rawQuery: string): Promise<WebSearchSnippet[]> {
  const query = rawQuery.trim().slice(0, 240);
  if (!query) return [];

  const results: WebSearchSnippet[] = [];
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(4500),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'bn-BD,bn;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    if (res.ok) {
      const html = await res.text();
      const blocks = html.split(/class="result__body"/g).slice(1, 7);
      for (const block of blocks) {
        const titleMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!titleMatch) continue;
        let uri = decodeHtmlEntities(titleMatch[1]);
        if (uri.startsWith('//')) uri = `https:${uri}`;
        const uddgMatch = uri.match(/[?&]uddg=([^&]+)/);
        if (uddgMatch?.[1]) {
          try {
            uri = decodeURIComponent(uddgMatch[1]);
          } catch {
            // keep original uri
          }
        }
        const title = decodeHtmlEntities(titleMatch[2].replace(/<[^>]+>/g, ''));
        const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
        const snippet = snippetMatch
          ? decodeHtmlEntities(snippetMatch[1].replace(/<[^>]+>/g, ''))
          : '';
        if (uri.startsWith('http') && title) {
          results.push({ title, uri, snippet });
        }
      }
    }
  } catch {
    // ignore transient search fetch errors
  }

  if (results.length === 0) {
    try {
      const langWiki = /[\u0980-\u09FF]/.test(query) ? 'bn' : 'en';
      const wikiRes = await fetch(
        `https://${langWiki}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=4`,
        { signal: AbortSignal.timeout(3500) },
      );
      if (wikiRes.ok) {
        const data = (await wikiRes.json()) as {
          query?: { search?: Array<{ title?: string; snippet?: string }> };
        };
        for (const item of data.query?.search || []) {
          if (!item.title) continue;
          results.push({
            title: item.title,
            uri: `https://${langWiki}.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
            snippet: decodeHtmlEntities(String(item.snippet || '').replace(/<[^>]+>/g, '')),
          });
        }
      }
    } catch {
      // ignore wiki fallback errors
    }
  }

  return results.slice(0, 5);
}

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchUrlPageContents(messageText: string): Promise<WebSearchSnippet[]> {
  const matches = messageText.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  const uniqueUrls = Array.from(new Set(matches.map((u) => u.replace(/[.,;!?]+$/, '')))).slice(0, 3);
  const fetched: WebSearchSnippet[] = [];

  for (const url of uniqueUrls) {
    if (!isSafePublicUrl(url)) continue;
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9',
        },
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/') && !contentType.includes('html') && !contentType.includes('json') && !contentType.includes('xml')) {
        continue;
      }
      const rawBody = (await res.text()).slice(0, 120000);
      const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')) : url;
      const cleanedText = decodeHtmlEntities(
        rawBody
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
          .replace(/<[^>]+>/g, ' '),
      ).slice(0, 5000);
      if (cleanedText) {
        fetched.push({
          title: title || url,
          uri: url,
          snippet: cleanedText,
        });
      }
    } catch {
      // ignore unreachable URL
    }
  }
  return fetched;
}

const assistantTools: FunctionDeclaration[] = [
  {
    name: 'phone_call',
    description:
      'Open the mobile Phone Dialer app to place a regular phone call to a contact or phone number, or open the Dialer screen when no target is given.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        contactName: {
          type: Type.STRING,
          description: 'Contact name, phone number, or empty string to just open the Dialer app',
        },
        phoneNumber: {
          type: Type.STRING,
          description: 'Resolved phone number from Contacts or user message, or empty string if unknown',
        },
      },
      required: ['contactName'],
    },
  },
  {
    name: 'whatsapp_call',
    description: 'Prepare or open a WhatsApp audio or video call to a contact or phone number.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        contactName: { type: Type.STRING, description: 'Contact name or spoken phone number' },
        phoneNumber: { type: Type.STRING, description: 'Phone number if known from Contacts or spoken by user; otherwise empty string' },
        callMode: { type: Type.STRING, description: '"audio" or "video"' },
      },
      required: ['contactName'],
    },
  },
  {
    name: 'save_contact',
    description: 'Save a person name and phone number to WhatsApp contacts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Contact name' },
        phoneNumber: { type: Type.STRING, description: 'Phone number' },
      },
      required: ['name', 'phoneNumber'],
    },
  },
  {
    name: 'open_youtube',
    description: 'Open YouTube or search/play a specific video, song, or topic on YouTube.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Video, song, or topic to search on YouTube, or empty string to open YouTube home.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'youtube_control',
    description:
      'Control the currently playing in-app YouTube song/video: play next song, previous song, increase volume, decrease volume, set exact volume (0-100), pause, resume, mute, unmute, or close player.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description:
            'One of: "next", "previous", "volume_up", "volume_down", "set_volume", "pause", "play", "mute", "unmute", "close"',
        },
        volume: {
          type: Type.NUMBER,
          description: 'Optional volume percentage 0 to 100 when command is "set_volume".',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'open_facebook',
    description: 'Open Facebook app or website, optionally searching for a person, page, or topic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Person, page, or topic to search on Facebook, or empty string to open Facebook home.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'show_news',
    description:
      'Show live current breaking news headlines card inside the app for Bangladesh, World, Tech, Sports, Business, or a specific topic query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'One of: "top", "bangladesh", "world", "tech", "sports", "business"',
        },
        query: {
          type: Type.STRING,
          description: 'Optional topic search query (e.g. "cricket", "AI", "Dhaka"), or empty string for category headlines.',
        },
      },
      required: ['category'],
    },
  },
  {
    name: 'open_app',
    description:
      'Open any installed mobile app (e.g. Instagram, Messenger, Telegram, imo, TikTok, Spotify, Gmail, Google Maps, Play Store, Chrome, Phone Dialer, Messages, bKash, Nagad, Calculator, Clock, Settings).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: {
          type: Type.STRING,
          description: 'Name of the mobile app to open (e.g. "Instagram", "Telegram", "Gmail", "Spotify", "bKash")',
        },
        query: {
          type: Type.STRING,
          description: 'Optional search term, phone number, or deep-link query; empty string if none.',
        },
      },
      required: ['appName'],
    },
  },
  {
    name: 'navigate_tab',
    description: 'Navigate inside the app to the Home screen or another tab (home, chat, tasks, calendar, memory, settings).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tab: {
          type: Type.STRING,
          description: 'Target screen: "home", "chat", "tasks", "calendar", "memory", or "settings".',
        },
      },
      required: ['tab'],
    },
  },
  {
    name: 'create_task',
    description: 'Create a new personal task for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        dueDate: { type: Type.STRING },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_reminder',
    description: 'Create a scheduled reminder for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        remindAt: { type: Type.STRING },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_event',
    description: 'Schedule a calendar event.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        startTime: { type: Type.STRING },
        description: { type: Type.STRING },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_memory',
    description: 'Save an important personal fact or preference into long-term memory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        content: { type: Type.STRING },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'camera_control',
    description:
      'Open or switch the front/back camera, capture a photo when commanded, or close the camera.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description: 'One of: "open", "switch", "capture", "close"',
        },
        facingMode: {
          type: Type.STRING,
          description:
            '"user" for front/selfie camera, "environment" for back/rear camera, or empty string if unspecified',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'create_note',
    description: 'Save a structured personal note or summary for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Short note title' },
        body: { type: Type.STRING, description: 'Full note content or summary' },
      },
      required: ['title', 'body'],
    },
  },
  {
    name: 'complete_task',
    description: 'Mark an existing pending task as completed by matching its title.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Exact or partial title of the task to complete' },
      },
      required: ['title'],
    },
  },
];

const serverAutonomousTools: FunctionDeclaration[] = [
  {
    name: 'search_web',
    description:
      'Search real-time web information (today news, weather, live scores, prices, current events, facts) so you can answer accurately or combine with tasks/reminders/notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Clear web search query' },
      },
      required: ['query'],
    },
  },
  {
    name: 'fetch_url',
    description: 'Fetch and read the text content of a specific public http/https URL.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING, description: 'Public https:// or http:// URL to read' },
      },
      required: ['url'],
    },
  },
];

const fullAssistantTools: FunctionDeclaration[] = [
  ...assistantTools,
  ...serverAutonomousTools,
];

const liveTools: FunctionDeclaration[] = [
  ...assistantTools,
  ...serverAutonomousTools,
];

function formatToolFallbackReply(
  calls: Array<{ name?: string; args?: Record<string, unknown> }>,
  language: string,
  assistantName: string,
): string {
  const isBn = language === 'bn';
  const primary = calls[calls.length - 1];
  const name = primary?.name || '';
  const args = primary?.args || {};
  if (name === 'open_youtube') {
    const q = String(args.query || '').trim();
    return isBn
      ? q
        ? `ঠিক আছে, আমি ইউটিউবে "${q}" চালু করছি।`
        : 'ঠিক আছে, আমি ইউটিউব চালু করছি।'
      : q
        ? `Playing "${q}" on YouTube.`
        : 'Opening YouTube.';
  }
  if (name === 'open_facebook') {
    return isBn ? 'ঠিক আছে, আমি ফেসবুক চালু করছি।' : 'Opening Facebook.';
  }
  if (name === 'open_app') {
    const appName = String(args.appName || '').trim() || 'App';
    return isBn ? `ঠিক আছে, আমি ${appName} চালু করছি।` : `Opening ${appName}.`;
  }
  if (name === 'phone_call') {
    const target = String(args.contactName || '').trim();
    const hasPhone = Boolean(String(args.phoneNumber || '').trim());
    if (!target && !hasPhone) {
      return isBn ? 'ঠিক আছে, মোবাইলের ডায়ালার অ্যাপ খুলছি।' : 'Opening the Phone Dialer app.';
    }
    if (!hasPhone) {
      return isBn
        ? `${target} এর নম্বরটি সেভ করা নেই। নম্বরটি বলুন বা লিখুন, অথবা সরাসরি ডায়ালার অ্যাপ খুলুন।`
        : `${target}'s number is not saved yet. Please enter the number or open the Phone Dialer directly.`;
    }
    return isBn
      ? `ঠিক আছে, আমি ডায়ালার অ্যাপে ${target || args.phoneNumber}-কে কল করার ব্যবস্থা করছি।`
      : `Opening Phone Dialer to call ${target || args.phoneNumber}.`;
  }
  if (name === 'whatsapp_call') {
    const target = String(args.contactName || '').trim();
    const hasPhone = Boolean(String(args.phoneNumber || '').trim());
    if (!hasPhone) {
      return isBn
        ? `${target || 'উনার'} নম্বরটি এখনো সেভ করা নেই। অনুগ্রহ করে মোবাইল নম্বরটি লিখুন বা বলুন, আমি কল করে দিচ্ছি।`
        : `${target || 'This contact'} is not saved yet. Please provide the phone number to call on WhatsApp.`;
    }
    return isBn
      ? `ঠিক আছে, আমি এখনই ${target || 'উনাকে'} হোয়াটসঅ্যাপে কল করার ব্যবস্থা করছি।`
      : `Preparing WhatsApp call to ${target || 'your contact'}.`;
  }
  if (name === 'navigate_tab') {
    return isBn ? 'ঠিক আছে, স্ক্রিনটি খুলে দিয়েছি।' : 'Navigated to the requested screen.';
  }
  if (name === 'camera_action') {
    const cmd = String(args.command || 'open');
    if (cmd === 'capture') return isBn ? 'ঠিক আছে, ছবি তুলে নিচ্ছি।' : 'Capturing photo now.';
    if (cmd === 'close') return isBn ? 'ক্যামেরা বন্ধ করে দিয়েছি।' : 'Camera closed.';
    return isBn ? 'ক্যামেরা চালু করে দিয়েছি।' : 'Camera opened.';
  }
  if (name === 'youtube_control') {
    const cmd = String(args.command || '').toLowerCase();
    if (cmd === 'next') return isBn ? 'পরের গানটি চালু করছি।' : 'Playing the next song.';
    if (cmd === 'previous') return isBn ? 'আগের গানটি চালু করছি।' : 'Playing the previous song.';
    if (cmd === 'volume_up') return isBn ? 'সাউন্ড বাড়িয়ে দিচ্ছি।' : 'Increasing volume.';
    if (cmd === 'volume_down') return isBn ? 'সাউন্ড কমিয়ে দিচ্ছি।' : 'Decreasing volume.';
    if (cmd === 'set_volume') return isBn ? 'সাউন্ড সেট করে দিচ্ছি।' : 'Setting volume.';
    if (cmd === 'pause') return isBn ? 'গানটি থামিয়েছি।' : 'Paused playback.';
    if (cmd === 'play') return isBn ? 'গানটি আবার চালু করছি।' : 'Resuming playback.';
    if (cmd === 'mute') return isBn ? 'সাউন্ড মিউট করেছি।' : 'Muted.';
    if (cmd === 'unmute') return isBn ? 'সাউন্ড চালু করেছি।' : 'Unmuted.';
    if (cmd === 'close') return isBn ? 'ইউটিউব প্লেয়ার বন্ধ করেছি।' : 'Closed player.';
  }
  if (name === 'create_note') {
    return isBn ? 'নোটটি সংরক্ষণ করেছি।' : 'Saved your note.';
  }
  if (name === 'complete_task') {
    return isBn ? 'কাজটি সম্পন্ন হিসেবে চিহ্নিত করেছি।' : 'Marked the task as completed.';
  }
  return isBn ? `${assistantName} কাজটি সম্পন্ন করেছে।` : 'Done.';
}

function resolveLocalDeviceActionFallback(
  rawMessage: string,
  language: string,
  contacts: Array<{ name?: string; phoneOrDetails?: string }> = [],
): {
  reply: string;
  actionType: string;
  actionTitle: string;
  actionDetails: string;
  actionDateTime: string;
  secondaryActionType?: string;
  secondaryActionTitle?: string;
  secondaryActionDetails?: string;
  secondaryActionDateTime?: string;
} | null {
  const msg = rawMessage.trim().normalize('NFC');
  const normalizedDigitsMsg = msg.replace(/[\u09E6-\u09EF]/g, (ch) =>
    String(ch.charCodeAt(0) - 0x09e6),
  );
  const isBn = language === 'bn';
  const hasQuestionWord = /(\?|কী|কিভাবে|কেন|কখন|কোথায়|কেমন|ব্যাখ্যা|\b(?:what|how|why|explain)\b)/i.test(msg);
  if (!msg || hasQuestionWord) return null;

  // Live current news commands ("চলমান সংবাদ", "আজকের খবর", "ব্রেকিং নিউজ", "live news", "sports news")
  if (
    /(চলমান\s*(?:সংবাদ|খবর)|আজকের\s*(?:সংবাদ|খবর)|সর্বশেষ\s*(?:সংবাদ|খবর)|লাইভ\s*(?:সংবাদ|খবর|নিউজ)|ব্রেকিং\s*নিউজ|সংবাদ\s*(?:দেখা|শোনা|দাও|বল)|খবর\s*(?:দেখা|শোনা|দাও|বল)|(?:খেলার|ক্রিকেটের|ফুটবলের|বিশ্ব|আন্তর্জাতিক|প্রযুক্তির|টেক|ব্যবসার|অর্থনীতির|বাংলাদেশের)\s*(?:সংবাদ|খবর|নিউজ)|\b(?:live|latest|breaking|today'?s?|current|sports|tech|world|business|bangladesh)\s+news\b|^\s*(?:সংবাদ|খবর|নিউজ|news)\s*[।!]?\s*$)/i.test(
      msg,
    )
  ) {
    let category = 'top';
    if (/(খেলা|ক্রিকেট|ফুটবল|sports|cricket|football)/i.test(msg)) category = 'sports';
    else if (/(প্রযুক্তি|টেক|tech|ai|এআই|বিজ্ঞান)/i.test(msg)) category = 'tech';
    else if (/(বিশ্ব|আন্তর্জাতিক|world|global|international)/i.test(msg)) category = 'world';
    else if (/(ব্যবসা|অর্থনীতি|বাজার|শেয়ার|business|economy|finance)/i.test(msg)) category = 'business';
    else if (/(বাংলাদেশ|দেশ|ঢাকা|bangladesh|bd)/i.test(msg)) category = 'bangladesh';

    const catLabelBn: Record<string, string> = {
      top: 'চলমান শীর্ষ সংবাদ',
      bangladesh: 'বাংলাদেশের সর্বশেষ সংবাদ',
      world: 'বিশ্বের চলমান সংবাদ',
      tech: 'প্রযুক্তির সর্বশেষ সংবাদ',
      sports: 'খেলার সর্বশেষ সংবাদ',
      business: 'ব্যবসা ও অর্থনীতির সংবাদ',
    };
    const catLabelEn: Record<string, string> = {
      top: 'latest top headlines',
      bangladesh: 'latest Bangladesh news',
      world: 'latest world news',
      tech: 'latest tech news',
      sports: 'latest sports news',
      business: 'latest business news',
    };
    return {
      reply: isBn
        ? `ঠিক আছে, আমি এখনই ${catLabelBn[category] || 'চলমান সংবাদ'} দেখাচ্ছি। চাইলে শুনতেও পারবেন।`
        : `Showing the ${catLabelEn[category] || 'latest news'} right at the top.`,
      actionType: 'show_news',
      actionTitle: category,
      actionDetails: '',
      actionDateTime: '',
    };
  }

  // Check active media / YouTube player controls first (next, previous, volume up/down, pause, play)
  const volumeNumberMatch = normalizedDigitsMsg.match(/(?:ভলিউম|সাউন্ড|volume|sound)\s*(?:to|সেট|করো|কর)?\s*(\d{1,3})\s*%?/i);
  if (volumeNumberMatch) {
    const vol = Math.max(0, Math.min(100, Number(volumeNumberMatch[1])));
    return {
      reply: isBn ? `সাউন্ড ${vol}% সেট করে দিচ্ছি।` : `Setting volume to ${vol}%.`,
      actionType: 'youtube_control',
      actionTitle: 'set_volume',
      actionDetails: String(vol),
      actionDateTime: '',
    };
  }
  if (/(নেক্সট|পরের\s*গান|পরবর্তী\s*গান|গান\s*চেঞ্জ|গান\s*পরিবর্তন|next\s*(song|track|video)?|skip)/i.test(msg)) {
    return {
      reply: isBn ? 'ঠিক আছে, পরের গানটি চালু করছি।' : 'Skipping to the next song.',
      actionType: 'youtube_control',
      actionTitle: 'next',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(আগের\s*গান|পূর্বের\s*গান|previous\s*(song|track|video)?)/i.test(msg)) {
    return {
      reply: isBn ? 'ঠিক আছে, আগের গানটি চালু করছি।' : 'Going to the previous song.',
      actionType: 'youtube_control',
      actionTitle: 'previous',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(সাউন্ড|ভলিউম|আওয়াজ|শব্দ|volume|sound)\s*(বাড়া|বাড়িয়ে|বেশি|জোরে|up|increase|raise|higher|louder)|(বাড়াও|জোরে\s*চালাও|volume\s*up)/i.test(msg)) {
    return {
      reply: isBn ? 'সাউন্ড বাড়িয়ে দিচ্ছি।' : 'Turning volume up.',
      actionType: 'youtube_control',
      actionTitle: 'volume_up',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(সাউন্ড|ভলিউম|আওয়াজ|শব্দ|volume|sound)\s*(কমা|কমিয়ে|কম|আস্তে|down|decrease|lower|quieter)|(কমাও|আস্তে\s*কর|volume\s*down)/i.test(msg)) {
    return {
      reply: isBn ? 'সাউন্ড কমিয়ে দিচ্ছি।' : 'Turning volume down.',
      actionType: 'youtube_control',
      actionTitle: 'volume_down',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(গান\s*(থামা|পজ|বন্ধ)|পজ\s*কর|pause\s*(song|music|video)?)/i.test(msg)) {
    const isClose = /(ইউটিউব\s*বন্ধ|প্লেয়ার\s*বন্ধ|close\s*youtube)/i.test(msg);
    return {
      reply: isBn ? (isClose ? 'ইউটিউব বন্ধ করেছি।' : 'গানটি থামিয়েছি।') : (isClose ? 'Closed YouTube.' : 'Paused playback.'),
      actionType: 'youtube_control',
      actionTitle: isClose ? 'close' : 'pause',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(আনমিউট|unmute)/i.test(msg)) {
    return {
      reply: isBn ? 'সাউন্ড চালু করেছি।' : 'Unmuted.',
      actionType: 'youtube_control',
      actionTitle: 'unmute',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(মিউট|mute)/i.test(msg)) {
    return {
      reply: isBn ? 'সাউন্ড মিউট করেছি।' : 'Muted.',
      actionType: 'youtube_control',
      actionTitle: 'mute',
      actionDetails: '',
      actionDateTime: '',
    };
  }
  if (/(রিজিউম|আবার\s*চালা|পুনরায়\s*চালা|resume)/i.test(msg)) {
    return {
      reply: isBn ? 'গানটি আবার চালু করছি।' : 'Resuming playback.',
      actionType: 'youtube_control',
      actionTitle: 'play',
      actionDetails: '',
      actionDateTime: '',
    };
  }

  const wantsHome =
    /(হোম\s*স্ক্রিন|হোমে\s*(আস|যাও|ফিরে|ফেরত)|মোবাইল\s*হোম|home\s*screen|go\s*(back\s*)?home)/i.test(msg);

  let appAction: {
    type: string;
    title: string;
    details: string;
    labelBn: string;
    labelEn: string;
  } | null = null;

  const mentionsWhatsAppWeb = /(web\.whatsapp\.com|whatsapp\s*web|হোয়াটসঅ্যাপ\s*ওয়েব|ওয়াটসঅ্যাপ\s*ওয়েব)/i.test(
    msg,
  );
  const mentionsWhatsApp =
    mentionsWhatsAppWeb || /(হোয়াটসঅ্যাপ|whatsapp|wa\.me|ভিডিও\s*কল|video\s*call)/i.test(msg);
  const looksLikeBarePhoneNumber =
    /^\s*([*#][0-9*#]{2,15}#|\+?\d[\d\s\-()]{5,18}\d)\s*$/.test(normalizedDigitsMsg);
  const mentionsDialerOrCall =
    looksLikeBarePhoneNumber ||
    /(ডায়ালার|ডায়াল\s*অ্যাপ|ডায়াল|dialer|dial\s*app|ফোন\s*অ্যাপস?|ফোন\s*অ্যাপে|phone\s*app|কল\s*দাও|কল\s*কর|কল\s*দিতে|কল\s*দরকার|ফোন\s*দাও|ফোন\s*কর|নম্বর\s*ডায়াল|নাম্বার\s*ডায়াল|call|dial)/i.test(
      msg,
    );

  if (mentionsWhatsApp && (mentionsDialerOrCall || mentionsWhatsAppWeb)) {
    const phoneMatch = normalizedDigitsMsg.match(/(\+?\d[\d\s\-()]{5,18}\d)/);
    const extractedPhone = phoneMatch ? phoneMatch[1].replace(/[^0-9+]/g, '') : '';
    const cleanedWaName = msg
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(
        /(মোবাইল\s*হোম\s*স্ক্রিনের?|হোম\s*স্ক্রিনের?\s*(এসে|গিয়ে)?|miui\s*launcher|miui\s*home|miui|hyperos|launcher|মিউআই|লঞ্চারে?|web\.whatsapp\.com|wa\.me|whatsapp\s*web|হোয়াটসঅ্যাপ\s*ওয়েবে?|হোয়াটসঅ্যাপের?|হোয়াটসঅ্যাপে?|whatsapp\s*business|whatsapp|অডিও|ভিডিও|audio|video|ফোনের?|মোবাইলের?|মেোবাইল|মোবাইল|অ্যাপ\s*আইকন|আইকন|icon|অ্যাপসের?|অ্যাপের?|অ্যাপে?|অ্যাপ|সংরক্ষিত|কন্টাক্ট|নম্বরে?|নাম্বারে?|কল\s*(?:দাও|করতে\s*হবে|করার|করতে|করো?|কর|দিতে)|ফোন\s*(?:দাও|করতে\s*হবে|করার|করো?|কর)|যেতে\s*পারছে\s*না|যেতে\s*পারছি\s*না|পারছে\s*না|করতে\s*হবে|করার|পারবেন|পারবে|সামর্থ(?:্য)?|ক্ষমতা|সুবিধা|থাকবে|থাকতে\s*হবে|সরাসরি|যেতে|গিয়ে|থেকে|দিয়ে|বা|ওপেন\s*করে|খুলে|ওপেন|খোলো?|চালু\s*করে|চালু|করে|open|launch|call|via|from|in|on|the|app|web|ability|able|to|please|[,।!?])/gi,
        ' ',
      )
      .replace(/([০-৯0-9+*#\-()]+)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?:^|\s)(এ|তে|ও|আর|কে)(?=\s|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(কে|তে|এ)$/g, '')
      .trim();

    const usableWaName = cleanedWaName.length >= 2 ? cleanedWaName : '';
    let resolvedPhone = extractedPhone;
    let resolvedName = usableWaName || extractedPhone;
    if (!resolvedPhone && usableWaName) {
      const needle = usableWaName.toLowerCase();
      const matchedContact = contacts.find((c) => {
        const cname = String(c.name || '').normalize('NFC').toLowerCase();
        return cname && (cname === needle || cname.includes(needle) || needle.includes(cname));
      });
      if (matchedContact?.phoneOrDetails) {
        resolvedPhone = String(matchedContact.phoneOrDetails).replace(/[^0-9+]/g, '');
        resolvedName = String(matchedContact.name || usableWaName);
      }
    }
    const isVideo = /(ভিডিও|video)/i.test(msg);
    const modeTag = mentionsWhatsAppWeb && !isVideo ? 'web' : isVideo ? 'video' : 'audio';
    return {
      reply: resolvedPhone
        ? isBn
          ? mentionsWhatsAppWeb
            ? `ঠিক আছে, আমি এখনই ${resolvedName || resolvedPhone}-এর জন্য WhatsApp Web (web.whatsapp.com) ও অ্যাপ চালু করছি।`
            : `ঠিক আছে, আমি এখনই ${resolvedName || resolvedPhone}-কে WhatsApp অ্যাপে কল করার ব্যবস্থা করছি।`
          : mentionsWhatsAppWeb
            ? `Opening WhatsApp Web for ${resolvedName || resolvedPhone}.`
            : `Opening WhatsApp to call ${resolvedName || resolvedPhone}.`
        : resolvedName
          ? isBn
            ? `${resolvedName}-এর নম্বরটি এখনো সেভ করা নেই। নিচে WhatsApp অ্যাপ বা WhatsApp Web খুলতে পারেন অথবা নম্বর লিখে সেভ করে কল করতে পারেন।`
            : `${resolvedName} is not saved yet. Open WhatsApp App or Web directly, or enter the number below.`
          : isBn
            ? 'ঠিক আছে, আমি WhatsApp অ্যাপ ও web.whatsapp.com চালু করছি। সংরক্ষিত কন্টাক্ট বেছে নিন অথবা নম্বর লিখে সরাসরি কল করুন।'
            : 'Opening WhatsApp App and web.whatsapp.com. Pick a saved contact or enter a number to call directly.',
      actionType: 'whatsapp_call',
      actionTitle: resolvedName,
      actionDetails: resolvedPhone,
      actionDateTime: modeTag,
    };
  }

  if (mentionsDialerOrCall && !mentionsWhatsApp && !/(ইউটিউব|youtube|ফেসবুক|facebook)/i.test(msg)) {
    const phoneMatch = normalizedDigitsMsg.match(/([*#][0-9*#]{2,15}#|\+?\d[\d\s\-()]{2,18}\d|\b\d{3,5}\b)/);
    const extractedPhone = phoneMatch ? phoneMatch[1].replace(/[^0-9+*#]/g, '') : '';
    const cleanedName = msg
      .replace(
        /(মোবাইল\s*হোম\s*স্ক্রিনের?|হোম\s*স্ক্রিনের?\s*(এসে|গিয়ে)?|হোমে\s*(এসে|গিয়ে)?|মোবাইলের?|মেোবাইল|মোবাইল|স্ক্রিনের?|ডায়ালারের?|ডায়ালারে?|ডায়াল\s*অ্যাপের?|ডায়াল\s*অ্যাপস?|ডায়াল\s*প্যাড|ডায়াল\s*(?:করতে\s*হবে|করদত|করতে|করো?|কর|দিতে)|ডায়াল|ফোন\s*অ্যাপসের?|ফোন\s*অ্যাপে?|ফোন\s*দাও|ফোন\s*করতে\s*হবে|ফোন\s*করো?|ফোন|অ্যাপসের?|অ্যাপের?|অ্যাপে?|অ্যাপ|মাধ্যমে|সিম\s*থেকে|নম্বরে?|নাম্বারে?|কল\s*দাও|কল\s*করতে\s*হবে|কল\s*করো?|কল\s*দিতে|যেতে\s*পারছে\s*না|যেতে\s*পারছি\s*না|পারছে\s*না|পারছি\s*না|যেতে\s*হবে|যেতে|গিয়ে|আসতে|ওপেন\s*করে|খুলে|ওপেন\s*করো?|খোলো?|চালু\s*করো?|করতে\s*হবে|করদত|করতে|পারবে|পারবেন|পারি|হবে|দরকার|করো|কর|করে|দিয়ে|আমার|একটা|একটি|না|open|phone|dialer|dial\s*app|apps?|call|dial|number|mobile|via|through|please|[,।!?])/gi,
        ' ',
      )
      .replace(/([০-৯0-9+*#\-()]+)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(কে|তে|এ)$/g, '')
      .trim();

    const usableName = cleanedName.length >= 2 ? cleanedName : '';
    let resolvedPhone = extractedPhone;
    let resolvedName = usableName || extractedPhone;
    if (!resolvedPhone && usableName) {
      const needle = usableName.toLowerCase();
      const matchedContact = contacts.find((c) => {
        const cname = String(c.name || '').normalize('NFC').toLowerCase();
        return cname && (cname === needle || cname.includes(needle) || needle.includes(cname));
      });
      if (matchedContact?.phoneOrDetails) {
        resolvedPhone = String(matchedContact.phoneOrDetails).replace(/[^0-9+*#]/g, '');
        resolvedName = String(matchedContact.name || usableName);
      }
    }

    appAction = {
      type: 'phone_call',
      title: resolvedName,
      details: resolvedPhone,
      labelBn: resolvedPhone
        ? `ডায়ালার থেকে ${resolvedName || resolvedPhone}-কে কল`
        : resolvedName
          ? `${resolvedName}-কে ডায়ালার থেকে কল`
          : 'মোবাইলের ডায়ালার অ্যাপ',
      labelEn: resolvedPhone
        ? `Phone Dialer call to ${resolvedName || resolvedPhone}`
        : resolvedName
          ? `Phone Dialer call to ${resolvedName}`
          : 'Phone Dialer',
    };
  } else if (/(ইউটিউব|youtube|গান|মিউজিক|song|music)/i.test(msg)) {
    const cleanedQuery = msg
      .replace(/(হোম\s*স্ক্রিনে\s*(এসে|গিয়ে)?|ইউটিউবে?|youtube(\s+এ|\s+তে)?|অন\s*করো?|চালু\s*করো?|ওপেন\s*করো?|খোলো?|সরাসরি|চালাও|শোনাও|বাজাও|একটা|একটি|open|play|please)/gi, ' ')
      .replace(/^\s*এ\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const finalQuery = cleanedQuery || (/গান|song|music/i.test(msg) ? 'bangla song' : '');
    appAction = {
      type: 'open_youtube',
      title: finalQuery,
      details: '',
      labelBn: finalQuery ? `ইউটিউবে "${finalQuery}"` : 'ইউটিউব',
      labelEn: finalQuery ? `"${finalQuery}" on YouTube` : 'YouTube',
    };
  } else if (/(ফেসবুক|facebook)/i.test(msg)) {
    appAction = {
      type: 'open_facebook',
      title: '',
      details: '',
      labelBn: 'ফেসবুক',
      labelEn: 'Facebook',
    };
  } else {
    const appMatchers: Array<{ re: RegExp; appName: string; bn: string }> = [
      { re: /(ইনস্টাগ্রাম|instagram|insta)/i, appName: 'Instagram', bn: 'ইনস্টাগ্রাম' },
      { re: /(মেসেঞ্জার|messenger)/i, appName: 'Messenger', bn: 'মেসেঞ্জার' },
      { re: /(টেলিগ্রাম|telegram)/i, appName: 'Telegram', bn: 'টেলিগ্রাম' },
      { re: /(ইমো|imo)/i, appName: 'imo', bn: 'ইমো' },
      { re: /(টিকটক|tiktok)/i, appName: 'TikTok', bn: 'টিকটক' },
      { re: /(স্পটিফাই|spotify)/i, appName: 'Spotify', bn: 'স্পটিফাই' },
      { re: /(জিমেইল|gmail|ইমেইল)/i, appName: 'Gmail', bn: 'জিমেইল' },
      { re: /(গুগল\s*ম্যাপস|ম্যাপস|maps)/i, appName: 'Google Maps', bn: 'গুগল ম্যাপস' },
      { re: /(প্লে\s*স্টোর|play\s*store)/i, appName: 'Google Play Store', bn: 'প্লে স্টোর' },
      { re: /(ক্রোম|chrome)/i, appName: 'Chrome', bn: 'ক্রোম' },
      { re: /(বিকাশ|bkash)/i, appName: 'bKash', bn: 'বিকাশ' },
      { re: /(নগদ|nagad)/i, appName: 'Nagad', bn: 'নগদ' },
      { re: /(হোয়াটসঅ্যাপ\s*বিজনেস|whatsapp\s*business|wa\s*business)/i, appName: 'WhatsApp Business', bn: 'হোয়াটসঅ্যাপ বিজনেস' },
      { re: /(হোয়াটসঅ্যাপ|whatsapp)/i, appName: 'WhatsApp', bn: 'হোয়াটসঅ্যাপ' },
      { re: /(সেটিংস|সেটিং|settings)/i, appName: 'Settings', bn: 'সেটিংস' },
      { re: /(গ্যালারি|ফটোস|gallery|photos)/i, appName: 'Photos', bn: 'গ্যালারি' },
      { re: /(ফাইল\s*ম্যানেজার|ফাইলস|file\s*manager|files)/i, appName: 'File Manager', bn: 'ফাইল ম্যানেজার' },
      { re: /(মেসেজ|এসএমএস|messages|sms)/i, appName: 'Messages', bn: 'মেসেজ' },
      { re: /(ঘড়ি|অ্যালার্ম|clock|alarm)/i, appName: 'Clock', bn: 'ঘড়ি' },
      { re: /(ড্রাইভ|drive)/i, appName: 'Google Drive', bn: 'গুগল ড্রাইভ' },
      { re: /(গুগল\s*মিট|মিট|meet)/i, appName: 'Google Meet', bn: 'গুগল মিট' },
      { re: /(জুম|zoom)/i, appName: 'Zoom', bn: 'জুম' },
      { re: /(নেটফ্লিক্স|netflix)/i, appName: 'Netflix', bn: 'নেটফ্লিক্স' },
      { re: /(ক্যালকুলেটর|calculator)/i, appName: 'Calculator', bn: 'ক্যালকুলেটর' },
    ];
    for (const m of appMatchers) {
      if (m.re.test(msg)) {
        appAction = {
          type: 'open_app',
          title: m.appName,
          details: '',
          labelBn: m.bn,
          labelEn: m.appName,
        };
        break;
      }
    }
  }

  if (wantsHome && appAction) {
    return {
      reply: isBn
        ? `ঠিক আছে, আমি হোম স্ক্রিনে এসে ${appAction.labelBn} চালু করছি।`
        : `Returning to Home screen and opening ${appAction.labelEn}.`,
      actionType: 'navigate_tab',
      actionTitle: 'home',
      actionDetails: '',
      actionDateTime: '',
      secondaryActionType: appAction.type,
      secondaryActionTitle: appAction.title,
      secondaryActionDetails: appAction.details,
      secondaryActionDateTime: '',
    };
  }

  if (wantsHome) {
    return {
      reply: isBn ? 'ঠিক আছে, আমি হোম স্ক্রিনে ফিরে আসছি।' : 'Returning to Home screen.',
      actionType: 'navigate_tab',
      actionTitle: 'home',
      actionDetails: '',
      actionDateTime: '',
    };
  }

  if (appAction) {
    return {
      reply: isBn
        ? `ঠিক আছে, আমি ${appAction.labelBn} চালু করছি।`
        : `Opening ${appAction.labelEn}.`,
      actionType: appAction.type,
      actionTitle: appAction.title,
      actionDetails: appAction.details,
      actionDateTime: '',
    };
  }

  if (/(ক্যামেরা|camera|ছবি\s*তোল|ক্যাপচার|capture)/i.test(msg)) {
    const cmd = /(বন্ধ|close)/i.test(msg)
      ? 'close'
      : /(ছবি\s*তোল|ক্যাপচার|capture)/i.test(msg)
        ? 'capture'
        : 'open';
    const facing = /(ফ্রন্ট|সামনে|front|selfie)/i.test(msg)
      ? 'user'
      : /(ব্যাক|পেছন|back|rear)/i.test(msg)
        ? 'environment'
        : '';
    return {
      reply: isBn ? 'ঠিক আছে, ক্যামেরা নির্দেশনা সম্পন্ন করছি।' : 'Executing camera command.',
      actionType: 'camera_action',
      actionTitle: cmd,
      actionDetails: facing,
      actionDateTime: '',
    };
  }

  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.post('/api/assistant/reply', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server secrets.' });
        return;
      }

      const {
        message,
        language = 'bn',
        assistantName = 'Archer AI',
        history = [],
        context = {},
        attachments = [],
        thinkingMode = 'fast',
        useSearch = false,
      } = req.body as {
        message?: string;
        language?: string;
        assistantName?: string;
        history?: HistoryMessage[];
        context?: AssistantContext;
        attachments?: ReplyAttachmentPayload[];
        thinkingMode?: 'fast' | 'deep';
        useSearch?: boolean;
      };

      const safeAttachments = Array.isArray(attachments) ? attachments.slice(0, 6) : [];
      const rawMessage = typeof message === 'string' ? message.trim() : '';

      if (!rawMessage && safeAttachments.length === 0) {
        res.status(400).json({ error: 'Message text or attachment is required.' });
        return;
      }

      const safeMessage = (
        rawMessage ||
        (language === 'bn'
          ? 'সংযুক্ত ফাইল বা ছবিটি বিশ্লেষণ করে বিস্তারিত বাংলায় বলো।'
          : 'Analyze the attached file or image in detail.')
      ).slice(0, 8000);
      const safeName = typeof assistantName === 'string' && assistantName.trim() ? assistantName.trim() : 'Archer AI';
      const recentHistory = Array.isArray(history)
        ? history
            .slice(-8)
            .map((m) => `${m.role === 'assistant' ? safeName : 'User'}: ${String(m.content || '').slice(0, 500)}`)
            .join('\n')
        : '';

      const hasUrls = /https?:\/\/[^\s]+/i.test(safeMessage);
      const isDeepMode = thinkingMode === 'deep';
      const normalizedInputForDetect = safeMessage.normalize('NFC');
      const normalizedDigitsForDetect = normalizedInputForDetect.replace(/[\u09E6-\u09EF]/g, (ch) =>
        String(ch.charCodeAt(0) - 0x09e6),
      );
      const isBarePhoneInput =
        /^\s*([*#][0-9*#]{2,15}#|\+?\d[\d\s\-()]{5,18}\d)\s*$/.test(normalizedDigitsForDetect);
      const hasNonWhatsAppUrl = hasUrls && !/https?:\/\/(?:web\.whatsapp\.com|wa\.me)/i.test(safeMessage);
      const looksLikeDeviceCommand =
        !useSearch &&
        !isDeepMode &&
        safeAttachments.length === 0 &&
        !hasNonWhatsAppUrl &&
        (isBarePhoneInput ||
          /(হোয়াটসঅ্যাপ|whatsapp|ডায়ালার|ডায়াল|dialer|dial|কল\s*(দাও|কর|দিতে|দরকার|হবে)|ফোন\s*(দাও|কর|অ্যাপ)|phone\s*(app|call)|call\s+|ইউটিউব|youtube|গান\s*চালা|গান\s*শোনা|গান\s*বাজা|নেক্সট|পরের\s*গান|আগের\s*গান|সাউন্ড|ভলিউম|আওয়াজ|next|previous|volume|pause|resume|mute|unmute|ফেসবুক|facebook|ইনস্টাগ্রাম|instagram|মেসেঞ্জার|messenger|টেলিগ্রাম|telegram|ইমো|imo|টিকটক|tiktok|স্পটিফাই|spotify|জিমেইল|gmail|ম্যাপস|maps|প্লে\s*স্টোর|play\s*store|বিকাশ|bkash|নগদ|nagad|ক্রোম|chrome|গ্যালারি|ফটোস|gallery|photos|ফাইল\s*ম্যানেজার|file\s*manager|ঘড়ি|অ্যালার্ম|clock|alarm|ড্রাইভ|drive|মিট|meet|জুম|zoom|নেটফ্লিক্স|netflix|ক্যালকুলেটর|calculator|মেসেজ|এসএমএস|messages|sms|settings|অ্যাপ\s*(খোল|চালু|ওপেন)|অ্যাপে\s*যেতে|ক্যামেরা|camera|ছবি\s*তোল|ক্যাপচার|capture|হোম\s*স্ক্রিন|মোবাইল\s*হোম|হোমে\s*আস|হোমে\s*যাও|home\s*screen|সেটিংস|রিমাইন্ডার|ক্যালেন্ডার|টাস্ক|সেভ\s*কর|নম্বর|সংবাদ|খবর|নিউজ|\bnews\b)/i.test(
            normalizedInputForDetect,
          ));

      const useFullGeminiMode =
        Boolean(useSearch) ||
        isDeepMode ||
        safeAttachments.length > 0 ||
        hasUrls ||
        !looksLikeDeviceCommand;

      if (!useFullGeminiMode) {
        const fastDeviceResult = resolveLocalDeviceActionFallback(
          safeMessage,
          language,
          context.contacts || [],
        );
        if (fastDeviceResult) {
          res.json(fastDeviceResult);
          return;
        }
      }

      const nowTimeLabel = new Date().toLocaleString('en-US', {
        timeZone: 'Asia/Dhaka',
        weekday: 'long',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      const commonContextBlock = [
        `Current local date & time (Asia/Dhaka): ${nowTimeLabel}`,
        `Current user context:`,
        `Saved Contacts: ${JSON.stringify((context.contacts || []).slice(0, 30))}`,
        `Tasks: ${JSON.stringify((context.tasks || []).slice(0, 8))}`,
        `Reminders: ${JSON.stringify((context.reminders || []).slice(0, 8))}`,
        `Calendar Events: ${JSON.stringify((context.events || []).slice(0, 8))}`,
        `Memories: ${JSON.stringify((context.memories || []).slice(0, 8))}`,
        `Interface language preference: ${language}`,
      ].join('\n');

      if (useFullGeminiMode) {
        const geminiInstruction = [
          `You are "${safeName}", an autonomous, proactive Archer-AI-style Personal AI Assistant powered by Gemini.`,
          `Persona: Think & act like an intelligent holographic companion — decisive, warm, proactive, and capable of multi-step execution without unnecessary back-and-forth.`,
          `Language rule: Reply naturally in Bengali (বাংলা) by default whenever the user writes in Bengali OR when interface language is "bn". Reply in English if the user writes in English.`,
          `Autonomous Capabilities: You can search live web information (search_web), read URLs (fetch_url), write & debug code (fenced Markdown code blocks), analyze images/PDFs/audio/documents, solve complex reasoning tasks, AND proactively chain personal device/productivity tools (phone_call, whatsapp_call, save_contact, open_youtube, youtube_control, open_facebook, open_app, navigate_tab, camera_control, create_task, complete_task, create_reminder, create_event, create_memory, create_note).`,
          `Formatting: Use clean Markdown (headings, bullet lists, tables, bold highlights, and fenced code blocks with language tags like \`\`\`python or \`\`\`ts) whenever helpful.`,
          `Multi-step rule: If a user asks you to look something up AND save/schedule/act on it (e.g. "ঢাকার আবহাওয়া দেখে রিমাইন্ডার দাও" or "summarize this and save as a note"), execute search_web/fetch_url first, then call create_reminder/create_note/etc. and present the final answer cleanly.`,
          `Do NOT fabricate facts or URLs; use search_web whenever live or up-to-date information is needed.`,
          commonContextBlock,
        ].join('\n');

        let webResults: WebSearchSnippet[] = [];
        if (useSearch) {
          webResults = await fetchLiveWebResults(safeMessage);
        }
        let urlResults: WebSearchSnippet[] = [];
        if (hasUrls) {
          urlResults = await fetchUrlPageContents(safeMessage);
        }

        const userParts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];

        for (const att of safeAttachments) {
          if (att.textContent && att.textContent.trim()) {
            userParts.push({
              text: `[Attached file: ${att.name || 'document'}]\n${att.textContent.slice(0, 24000)}`,
            });
          } else if (att.dataBase64 && att.mimeType) {
            userParts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          }
        }

        const webContextBlock =
          webResults.length > 0
            ? `\n\nLive Web Search Results:\n${webResults
                .map((r, i) => `${i + 1}. ${r.title} (${r.uri})\n${r.snippet}`)
                .join('\n\n')}`
            : '';

        const urlContextBlock =
          urlResults.length > 0
            ? `\n\nFetched Web Page Content:\n${urlResults
                .map((r, i) => `${i + 1}. ${r.title} (${r.uri})\n${r.snippet}`)
                .join('\n\n')}`
            : '';

        const promptText = recentHistory
          ? `Recent conversation:\n${recentHistory}\n\nLatest user message:\n${safeMessage}${webContextBlock}${urlContextBlock}`
          : `${safeMessage}${webContextBlock}${urlContextBlock}`;
        userParts.push({ text: promptText });

        const mapToolToAction = (call?: { name?: string; args?: Record<string, unknown> }) => {
          if (!call?.name) {
            return { actionType: 'none', actionTitle: '', actionDetails: '', actionDateTime: '' };
          }
          const a = call.args || {};
          switch (call.name) {
            case 'phone_call':
              return {
                actionType: 'phone_call',
                actionTitle: String(a.contactName || ''),
                actionDetails: String(a.phoneNumber || ''),
                actionDateTime: '',
              };
            case 'whatsapp_call':
              return {
                actionType: 'whatsapp_call',
                actionTitle: String(a.contactName || ''),
                actionDetails: String(a.phoneNumber || ''),
                actionDateTime: String(a.callMode || 'audio'),
              };
            case 'save_contact':
              return {
                actionType: 'save_contact',
                actionTitle: String(a.name || ''),
                actionDetails: String(a.phoneNumber || ''),
                actionDateTime: '',
              };
            case 'open_youtube':
              return {
                actionType: 'open_youtube',
                actionTitle: String(a.query || ''),
                actionDetails: '',
                actionDateTime: '',
              };
            case 'youtube_control':
              return {
                actionType: 'youtube_control',
                actionTitle: String(a.command || 'next'),
                actionDetails: a.volume !== undefined ? String(a.volume) : '',
                actionDateTime: '',
              };
            case 'open_facebook':
              return {
                actionType: 'open_facebook',
                actionTitle: String(a.query || ''),
                actionDetails: '',
                actionDateTime: '',
              };
            case 'open_app':
              return {
                actionType: 'open_app',
                actionTitle: String(a.appName || ''),
                actionDetails: String(a.query || ''),
                actionDateTime: '',
              };
            case 'navigate_tab':
              return {
                actionType: 'navigate_tab',
                actionTitle: String(a.tab || 'home'),
                actionDetails: '',
                actionDateTime: '',
              };
            case 'camera_control':
              return {
                actionType: 'camera_action',
                actionTitle: String(a.command || 'open'),
                actionDetails: String(a.facingMode || ''),
                actionDateTime: '',
              };
            case 'create_task':
              return {
                actionType: 'create_task',
                actionTitle: String(a.title || ''),
                actionDetails: String(a.description || ''),
                actionDateTime: String(a.dueDate || ''),
              };
            case 'complete_task':
              return {
                actionType: 'complete_task',
                actionTitle: String(a.title || ''),
                actionDetails: '',
                actionDateTime: '',
              };
            case 'create_reminder':
              return {
                actionType: 'create_reminder',
                actionTitle: String(a.title || ''),
                actionDetails: '',
                actionDateTime: String(a.remindAt || ''),
              };
            case 'create_event':
              return {
                actionType: 'create_event',
                actionTitle: String(a.title || ''),
                actionDetails: String(a.description || ''),
                actionDateTime: String(a.startTime || ''),
              };
            case 'create_memory':
              return {
                actionType: 'create_memory',
                actionTitle: String(a.title || ''),
                actionDetails: String(a.content || ''),
                actionDateTime: '',
              };
            case 'create_note':
              return {
                actionType: 'create_note',
                actionTitle: String(a.title || ''),
                actionDetails: String(a.body || ''),
                actionDateTime: '',
              };
            default:
              return { actionType: 'none', actionTitle: '', actionDetails: '', actionDateTime: '' };
          }
        };

        const toolsList: Array<Record<string, unknown>> = [{ functionDeclarations: fullAssistantTools }];
        const conversationContents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [
          { role: 'user', parts: userParts },
        ];

        const collectedClientCalls: Array<{ name?: string; args?: Record<string, unknown> }> = [];
        const dynamicSources: WebSearchSnippet[] = [];
        let lastResponse: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;

        // Multi-step autonomous execution loop (up to 3 rounds for server-side web/URL tools)
        for (let step = 0; step < 3; step += 1) {
          const stepRes = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: conversationContents,
            config: {
              systemInstruction: geminiInstruction,
              thinkingConfig: {
                thinkingLevel: isDeepMode ? ThinkingLevel.HIGH : ThinkingLevel.LOW,
              },
              tools: toolsList,
            },
          });
          lastResponse = stepRes;

          const calls = stepRes.functionCalls ?? [];
          if (calls.length === 0) break;

          const serverCalls = calls.filter(
            (c) => c.name === 'search_web' || c.name === 'fetch_url',
          );
          const clientCalls = calls.filter(
            (c) => c.name !== 'search_web' && c.name !== 'fetch_url',
          );
          collectedClientCalls.push(...clientCalls);

          if (serverCalls.length === 0) break;

          const modelContent = stepRes.candidates?.[0]?.content;
          if (modelContent?.parts) {
            conversationContents.push({
              role: 'model',
              parts: modelContent.parts as Array<Record<string, unknown>>,
            });
          } else {
            conversationContents.push({
              role: 'model',
              parts: calls.map((c) => ({ functionCall: { name: c.name, args: c.args || {} } })),
            });
          }

          const functionResponseParts: Array<Record<string, unknown>> = [];
          for (const call of calls) {
            if (call.name === 'search_web') {
              const q = String((call.args as Record<string, unknown>)?.query || '').trim();
              const hits = q ? await fetchLiveWebResults(q) : [];
              dynamicSources.push(...hits);
              functionResponseParts.push({
                functionResponse: {
                  name: call.name,
                  response: {
                    results: hits.map((h) => ({ title: h.title, uri: h.uri, snippet: h.snippet })),
                  },
                },
              });
            } else if (call.name === 'fetch_url') {
              const rawUrl = String((call.args as Record<string, unknown>)?.url || '').trim();
              const pages = rawUrl ? await fetchUrlPageContents(rawUrl) : [];
              dynamicSources.push(...pages);
              functionResponseParts.push({
                functionResponse: {
                  name: call.name,
                  response: {
                    pages: pages.map((p) => ({ title: p.title, uri: p.uri, content: p.snippet })),
                  },
                },
              });
            } else {
              functionResponseParts.push({
                functionResponse: {
                  name: call.name,
                  response: { ok: true, status: 'queued_for_device' },
                },
              });
            }
          }

          conversationContents.push({
            role: 'user',
            parts: functionResponseParts,
          });
        }

        const mappedActions = collectedClientCalls
          .map(mapToolToAction)
          .filter((item) => item.actionType !== 'none');

        const primary = mappedActions[0] || {
          actionType: 'none',
          actionTitle: '',
          actionDetails: '',
          actionDateTime: '',
        };
        const secondary = mappedActions[1];

        const rawReplyText = (lastResponse?.text ?? '').trim();
        const replyText =
          rawReplyText ||
          (collectedClientCalls.length > 0
            ? formatToolFallbackReply(collectedClientCalls, language, safeName)
            : '');

        if (!replyText) {
          res.status(502).json({ error: 'Assistant returned an empty response.' });
          return;
        }

        const groundingChunks = lastResponse?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const seenUris = new Set<string>();
        const sources: GroundingSourceItem[] = [];
        for (const chunk of groundingChunks) {
          const uri = chunk.web?.uri;
          if (uri && !seenUris.has(uri)) {
            seenUris.add(uri);
            sources.push({
              title: chunk.web?.title || uri,
              uri,
            });
          }
        }
        for (const wr of [...webResults, ...urlResults, ...dynamicSources]) {
          if (wr.uri && !seenUris.has(wr.uri)) {
            seenUris.add(wr.uri);
            sources.push({ title: wr.title, uri: wr.uri });
          }
        }

        res.json({
          reply: replyText,
          actionType: primary.actionType,
          actionTitle: primary.actionTitle,
          actionDetails: primary.actionDetails,
          actionDateTime: primary.actionDateTime,
          secondaryActionType: secondary ? secondary.actionType : undefined,
          secondaryActionTitle: secondary ? secondary.actionTitle : undefined,
          secondaryActionDetails: secondary ? secondary.actionDetails : undefined,
          secondaryActionDateTime: secondary ? secondary.actionDateTime : undefined,
          actions: mappedActions,
          sources,
        });
        return;
      }

      const systemInstruction = [
        `You are "${safeName}", an autonomous, warm, intelligent Personal AI Assistant.`,
        `Language rule: Reply naturally in Bengali (বাংলা) by default whenever the user speaks or writes in Bengali OR when interface language is "bn". If the user explicitly writes/speaks in English and asks in English, you may reply in English unless they prefer Bengali.`,
        `Refer to yourself as "${safeName}" when appropriate. Keep responses clear, helpful, natural for spoken conversation (concise 1-4 sentences unless detailed explanation is requested), and never invent facts you do not have.`,
        `Action extraction rules:`,
        `- If the user asks to open the Phone Dialer app or make a regular mobile/SIM phone call (e.g. "ডায়ালার খোলো", "ফোন অ্যাপ ওপেন কর", "01712345678 নম্বরে কল দাও", "আব্বুকে ডায়ালারে কল দাও", "রহিমকে ফোন করো"): set actionType to "phone_call", set actionTitle to contact name or spoken number (or empty string "" to open Dialer), check Contacts below and set actionDetails to the phone number if found (or spoken number, else empty string "").`,
        `- If the user explicitly asks to call someone on WhatsApp (audio or video call, e.g. "রহিমকে হোয়াটসঅ্যাপে কল দাও", "01712345678 নম্বরে হোয়াটসঅ্যাপ কল করো", "Call Mom on WhatsApp"): set actionType to "whatsapp_call", set actionTitle to the contact name or spoken number, check the Contacts list below and set actionDetails to their phone number if found (or the spoken phone number if given in the message, else empty string ""), and set actionDateTime to "video" if video call is requested else "audio".`,
        `  - If the phone number IS available in Contacts or the user's message, confirm warmly in Bengali (e.g., "ঠিক আছে, আমি এখনই [নাম]-কে কল করার ব্যবস্থা করছি।").`,
        `  - If the phone number is NOT available in Contacts or the user's message, clearly say in Bengali that their number isn't saved yet and ask the user to enter or tell you the phone number so you can save it and call.`,
        `- If the user asks to save/remember a phone number or contact (e.g., "রহিমের নম্বর 01712345678 সেভ করো"): set actionType to "save_contact", actionTitle to the person's name, and actionDetails to the phone number.`,
        `- If the user asks to open YouTube, search YouTube, or play a song/video on YouTube (e.g. "ইউটিউব অন করো", "youtube open korba", "ইউটিউবে বাংলা গান চালাও", "Open YouTube"): set actionType to "open_youtube", set actionTitle to the search/video query (or empty string "" if they just said open YouTube), and confirm naturally in Bengali (e.g. "ঠিক আছে, আমি ইউটিউব চালু করছি।").`,
        `- If the user asks to control the playing song/video (e.g. "নেক্সট গান", "পরের গান চালাও", "আগের গান", "সাউন্ড বাড়াও", "সাউন্ড কমাও", "ভলিউম ৫০ করো", "গান থামাও", "রিজিউম কর", "মিউট কর", "আনমিউট কর"): set actionType to "youtube_control", set actionTitle to one of "next", "previous", "volume_up", "volume_down", "set_volume", "pause", "play", "mute", "unmute", "close", and set actionDetails to numeric volume if "set_volume".`,
        `- If the user asks to open Facebook or search on Facebook (e.g. "ফেসবুক ওপেন কর", "ফেসবুক চালু কর", "facebook open koro", "Open Facebook"): set actionType to "open_facebook", set actionTitle to any search query (or empty string "" if they just asked to open Facebook), and confirm naturally in Bengali (e.g. "ঠিক আছে, আমি ফেসবুক চালু করছি।").`,
        `- If the user asks to open ANY other mobile app (e.g. "ইনস্টাগ্রাম চালু কর", "টেলিগ্রাম খোলো", "জিমেইল ওপেন কর", "বিকাশ খোলো", "গুগল ম্যাপস চালু কর", "প্লে স্টোর ওপেন কর", "Open Spotify"): set actionType to "open_app", set actionTitle to the app name (e.g. "Instagram", "Telegram", "Gmail", "bKash", "Google Maps"), set actionDetails to any optional search query or empty string "", and confirm naturally in Bengali.`,
        `- If the user asks to go to or return to the Home screen / mobile home screen or switch tabs (e.g. "হোম স্ক্রিনে আসো", "মোবাইল হোম স্ক্রিনে ফেরত আসো", "হোম স্ক্রিনে ফিরে যাও", "মোবাইল হোমে যাও", "হোমে যাও", "home screen e jao", "go back home", "চ্যাটে যাও", "কাজের তালিকা খোলো", "সেটিংসে যাও"): set actionType to "navigate_tab", set actionTitle to one of: "home", "chat", "tasks", "calendar", "memory", "settings" (always use "home" for mobile/home screen return requests), and confirm naturally in Bengali.`,
        `- If the user asks to open/turn on the front camera or back camera, switch cameras, capture/take a photo, or close the camera (e.g. "ফ্রন্ট ক্যামেরা চালু কর", "সামনের ক্যামেরা খোলো", "ব্যাক ক্যামেরা অন কর", "পেছনের ক্যামেরা চালু কর", "ছবি তোলো", "ক্যাপচার কর", "capture photo", "ক্যামেরা বন্ধ কর"): set actionType to "camera_action", set actionTitle to one of "open", "switch", "capture", "close", and set actionDetails to "user" (for front/selfie camera), "environment" (for back/rear camera), or "" (if unspecified). Confirm naturally in Bengali.`,
        `- If the user explicitly asks to add/create a task, reminder, calendar event, or general memory: set actionType accordingly ("create_task", "create_reminder", "create_event", or "create_memory") along with actionTitle, actionDetails, and actionDateTime.`,
        `- Multi-step commands: If the user asks to return/come to the Home screen AND also perform another action in the same command (e.g., "হোম স্ক্রিনে এসে ফেসবুক অ্যাপ চালু করবে", "হোমে গিয়ে ইউটিউব চালু কর", "হোম স্ক্রিনে এসে ইনস্টাগ্রাম চালু কর"): set actionType to "navigate_tab" with actionTitle "home", AND set secondaryActionType to the requested second action ("phone_call", "open_facebook", "open_youtube", "open_app", "whatsapp_call", "camera_action", etc.) with secondaryActionTitle, secondaryActionDetails, and secondaryActionDateTime.`,
        `- Otherwise set actionType to "none".`,
        commonContextBlock,
      ].join('\n');

      const prompt = recentHistory
        ? `Recent conversation:\n${recentHistory}\n\nLatest user message:\n${safeMessage}`
        : safeMessage;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Natural conversational response from the assistant.',
              },
              actionType: {
                type: Type.STRING,
                description:
                  'One of: none, phone_call, whatsapp_call, save_contact, open_youtube, youtube_control, open_facebook, open_app, navigate_tab, camera_action, create_task, create_reminder, create_event, create_memory',
              },
              actionTitle: {
                type: Type.STRING,
                description:
                  'Contact name (phone_call/whatsapp_call/save_contact), search query (open_youtube/open_facebook), tab id (navigate_tab), camera command ("open"/"switch"/"capture"/"close" for camera_action), or short title for task/reminder/event/memory; otherwise empty string.',
              },
              actionDetails: {
                type: Type.STRING,
                description:
                  'Phone number (phone_call/whatsapp_call/save_contact), camera facingMode ("user" or "environment" for camera_action), or optional description/content; otherwise empty string.',
              },
              actionDateTime: {
                type: Type.STRING,
                description:
                  'For whatsapp_call: "audio" or "video". For reminder/event: date/time string. Otherwise empty string.',
              },
              secondaryActionType: {
                type: Type.STRING,
                description:
                  'Optional second action for compound commands (e.g., open_facebook after navigate_tab); otherwise "none" or empty string.',
              },
              secondaryActionTitle: {
                type: Type.STRING,
                description: 'Optional title/query for secondaryActionType; otherwise empty string.',
              },
              secondaryActionDetails: {
                type: Type.STRING,
                description: 'Optional details for secondaryActionType; otherwise empty string.',
              },
              secondaryActionDateTime: {
                type: Type.STRING,
                description: 'Optional date/time/callMode for secondaryActionType; otherwise empty string.',
              },
            },
            required: ['reply', 'actionType', 'actionTitle', 'actionDetails'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      let parsed: {
        reply: string;
        actionType: string;
        actionTitle?: string;
        actionDetails?: string;
        actionDateTime?: string;
        secondaryActionType?: string;
        secondaryActionTitle?: string;
        secondaryActionDetails?: string;
        secondaryActionDateTime?: string;
      };

      try {
        const cleaned = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        const firstBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        const jsonCandidate =
          firstBrace >= 0 && lastBrace > firstBrace
            ? cleaned.slice(firstBrace, lastBrace + 1)
            : cleaned;
        parsed = JSON.parse(jsonCandidate);
      } catch {
        parsed = { reply: rawText, actionType: 'none' };
      }

      if (!parsed.reply) {
        res.status(502).json({ error: 'Assistant returned an empty response.' });
        return;
      }

      res.json(parsed);
    } catch (err) {
      const bodyMsg = typeof req.body?.message === 'string' ? req.body.message : '';
      const bodyLang = typeof req.body?.language === 'string' ? req.body.language : 'bn';
      const bodyContacts = Array.isArray(req.body?.context?.contacts) ? req.body.context.contacts : [];
      const fallback = resolveLocalDeviceActionFallback(bodyMsg, bodyLang, bodyContacts);
      if (fallback) {
        res.json(fallback);
        return;
      }
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/assistant/briefing', async (req, res) => {
    try {
      const {
        language = 'bn',
        assistantName = 'Archer AI',
        userName = '',
        context = {},
      } = req.body as {
        language?: string;
        assistantName?: string;
        userName?: string;
        context?: AssistantContext;
      };

      const isBn = language === 'bn';
      const safeName = typeof assistantName === 'string' && assistantName.trim() ? assistantName.trim() : 'Archer AI';
      const tasks = Array.isArray(context.tasks) ? context.tasks : [];
      const reminders = Array.isArray(context.reminders) ? context.reminders : [];
      const events = Array.isArray(context.events) ? context.events : [];
      const pendingTasks = tasks.filter((t) => t.status !== 'completed');
      const activeReminders = reminders.filter((r) => !r.isCompleted);

      const nowDhaka = new Date().toLocaleString('en-US', {
        timeZone: 'Asia/Dhaka',
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      const buildFallbackBriefing = () => ({
        greeting: isBn
          ? `হ্যালো${userName ? ` ${userName}` : ''}, আমি ${safeName}`
          : `Hello${userName ? ` ${userName}` : ''}, I'm ${safeName}`,
        briefing: isBn
          ? `এই মুহূর্তে আপনার ${pendingTasks.length}টি সক্রিয় কাজ এবং ${activeReminders.length}টি রিমাইন্ডার রয়েছে। বলুন, কোন কাজটি আগে শুরু করব?`
          : `You have ${pendingTasks.length} active tasks and ${activeReminders.length} upcoming reminders right now. What should we tackle first?`,
        suggestions: isBn
          ? [
              { label: 'আজকের খবর', command: 'আজকের গুরুত্বপূর্ণ খবর ও আবহাওয়া বলো' },
              { label: 'ডায়ালার খোলো', command: 'মোবাইলের ডায়ালার অ্যাপ ওপেন কর' },
              { label: 'বাংলা গান', command: 'ইউটিউবে একটি জনপ্রিয় বাংলা গান চালাও' },
            ]
          : [
              { label: "Today's News", command: "Check today's top news and weather" },
              { label: 'Open Dialer', command: 'Open Phone Dialer app' },
              { label: 'Play Music', command: 'Play a popular song on YouTube' },
            ],
      });

      if (!process.env.GEMINI_API_KEY) {
        res.json(buildFallbackBriefing());
        return;
      }

      const briefingPrompt = [
        `You are "${safeName}", a proactive holographic AI Personal Assistant (Archer AI style).`,
        `Current time (Asia/Dhaka): ${nowDhaka}`,
        `User name: ${userName || 'User'}`,
        `Language: ${isBn ? 'Bengali (বাংলা)' : 'English'}`,
        `Pending Tasks (${pendingTasks.length}): ${JSON.stringify(pendingTasks.slice(0, 6))}`,
        `Upcoming Reminders (${activeReminders.length}): ${JSON.stringify(activeReminders.slice(0, 5))}`,
        `Events (${events.length}): ${JSON.stringify(events.slice(0, 5))}`,
        `Create a warm, proactive executive briefing: 1 short greeting, 1-2 crisp sentences summarizing what matters right now and offering help, and 3 concrete actionable quick-command suggestions tailored to their tasks/schedule/daily workflow.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: briefingPrompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              greeting: { type: Type.STRING },
              briefing: { type: Type.STRING },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    command: { type: Type.STRING },
                  },
                  required: ['label', 'command'],
                },
              },
            },
            required: ['greeting', 'briefing', 'suggestions'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      const parsed = JSON.parse(raw) as {
        greeting?: string;
        briefing?: string;
        suggestions?: Array<{ label: string; command: string }>;
      };
      if (!parsed.briefing) {
        res.json(buildFallbackBriefing());
        return;
      }
      res.json({
        greeting: parsed.greeting || buildFallbackBriefing().greeting,
        briefing: parsed.briefing,
        suggestions: Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0
          ? parsed.suggestions.slice(0, 3)
          : buildFallbackBriefing().suggestions,
      });
    } catch {
      const isBn = req.body?.language === 'bn';
      const safeName = req.body?.assistantName || 'Archer AI';
      res.json({
        greeting: isBn ? `আমি ${safeName}, প্রস্তুত আছি` : `${safeName} Ready`,
        briefing: isBn
          ? 'কথা বলুন বা কোনো কমান্ড লিখুন—আমি কল, ইউটিউব, ওয়েব সার্চ, ক্যামেরা ও কাজের তালিকা সব পরিচালনা করতে পারি।'
          : 'Speak or type a command—I can handle calls, YouTube, web search, live camera vision, and tasks.',
        suggestions: isBn
          ? [
              { label: 'আজকের খবর', command: 'আজকের গুরুত্বপূর্ণ খবর ও আবহাওয়া বলো' },
              { label: 'ডায়ালার খোলো', command: 'মোবাইলের ডায়ালার অ্যাপ ওপেন কর' },
              { label: 'বাংলা গান', command: 'ইউটিউবে একটি বাংলা গান চালাও' },
            ]
          : [
              { label: "Today's News", command: "Check today's top news and weather" },
              { label: 'Open Dialer', command: 'Open Phone Dialer app' },
              { label: 'Play Music', command: 'Play a song on YouTube' },
            ],
      });
    }
  });

  const ALLOWED_VOICE_NAMES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
  const SERVER_VOICE_PRESETS: Record<
    string,
    { voiceName: string; stylePrompt: string; liveToneInstruction: string }
  > = {
    zephyr_warm: {
      voiceName: 'Zephyr',
      stylePrompt:
        'Speak like a real, warm, caring young woman having a natural everyday conversation. Use gentle intonation, natural micro-pauses at punctuation, soft breathing rhythm, and authentic human warmth without sounding robotic or scripted.',
      liveToneInstruction:
        'Voice & delivery: Sound like a warm, caring, real human friend speaking naturally in everyday spoken Bengali (never stiff textbook language or robotic cadence). Use gentle pauses, friendly warmth, and natural conversational rhythm.',
    },
    zephyr_cheerful: {
      voiceName: 'Zephyr',
      stylePrompt:
        'Speak with genuine warmth, a gentle smile in the voice, lively natural pacing, and friendly human expressiveness like a close friend excited to help.',
      liveToneInstruction:
        'Voice & delivery: Sound upbeat, smiling, lively, and warmly expressive like a cheerful real human friend. Keep pacing natural with lively conversational intonation.',
    },
    kore_clear: {
      voiceName: 'Kore',
      stylePrompt:
        'Speak calmly, clearly, and warmly like a composed, friendly human companion. Maintain natural pacing, clear pronunciation, gentle pauses between thoughts, and zero robotic flatness.',
      liveToneInstruction:
        'Voice & delivery: Sound calm, composed, articulate, and warmly reassuring like a thoughtful human companion. Pause briefly between ideas so everything feels natural and easy to listen to.',
    },
    puck_friendly: {
      voiceName: 'Puck',
      stylePrompt:
        'Speak like a relaxed, friendly, natural man having an easygoing conversation with a friend. Use natural rhythm, authentic warmth, and gentle pauses.',
      liveToneInstruction:
        'Voice & delivery: Sound relaxed, approachable, warm, and natural like a helpful friend talking casually. Keep phrasing conversational and human.',
    },
  };

  function resolveServerVoicePreset(voiceProfileId?: string, voiceName?: string) {
    if (voiceProfileId && SERVER_VOICE_PRESETS[voiceProfileId]) {
      return SERVER_VOICE_PRESETS[voiceProfileId];
    }
    const base = SERVER_VOICE_PRESETS.zephyr_warm;
    if (voiceName && ALLOWED_VOICE_NAMES.has(voiceName)) {
      return { ...base, voiceName };
    }
    return base;
  }

  function detectSpeechLanguageCode(text: string): 'bn-BD' | 'en-US' {
    return /[\u0980-\u09FF]/.test(text) ? 'bn-BD' : 'en-US';
  }

  function prepareTextForNaturalSpeech(raw: string): string {
    const isBn = /[\u0980-\u09FF]/.test(raw);
    const cleaned = raw
      .replace(/```[\s\S]*?```/g, isBn ? ' কোডটি নিচে দেওয়া হয়েছে। ' : ' The code is shown below. ')
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/\|/g, ' ')
      .replace(/[*_`~>]/g, '')
      .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]+/gu, ' ')
      .replace(/\n{2,}/g, isBn ? '। ' : '. ')
      .replace(/\n/g, ' ')
      .replace(/\s*।\s*।+/g, '। ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return cleaned.slice(0, 1500);
  }

  app.post('/api/assistant/tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server secrets.' });
        return;
      }

      const { text, voiceProfileId, voiceName, language } = req.body as {
        text?: string;
        voiceProfileId?: string;
        voiceName?: string;
        language?: string;
      };
      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const spokenText = prepareTextForNaturalSpeech(text);
      if (!spokenText) {
        res.status(400).json({ error: 'No speakable text provided.' });
        return;
      }

      const preset = resolveServerVoicePreset(voiceProfileId, voiceName);
      const detectedLang = detectSpeechLanguageCode(spokenText);
      const isBn = detectedLang === 'bn-BD' || language === 'bn';
      const langStyleSuffix = isBn
        ? ' Pronounce Bengali naturally with an authentic, warm, everyday Dhaka/Kolkata conversational accent—smooth flow, soft tone, and gentle natural pauses.'
        : ' Speak in a natural, warm, relaxed everyday conversational tone with gentle pauses.';

      const interaction = await ttsAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: spokenText,
            annotations: [
              {
                type: 'speech_metadata',
                style: `${preset.stylePrompt}${langStyleSuffix}`,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: detectedLang,
              voice: preset.voiceName,
            },
          ],
        },
        store: false,
      });

      const base64Audio = interaction.output_audio?.data;
      const mimeType = interaction.output_audio?.mime_type || 'audio/wav';
      if (!base64Audio) {
        res.status(502).json({ error: 'Speech synthesis did not return audio data.' });
        return;
      }

      res.json({ audioBase64: base64Audio, mimeType, voiceName: preset.voiceName });
    } catch (err) {
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/assistant/transcribe', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server secrets.' });
        return;
      }

      const { audioBase64, mimeType = 'audio/webm' } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'audioBase64 is required.' });
        return;
      }

      const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';

      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe this voice recording accurately. If spoken in Bengali, write the transcript in Bengali script (বাংলা). If spoken in English, write in English. Return only the spoken words.',
            },
          ],
        },
      });

      const transcript = (response.text ?? '').trim();
      if (!transcript) {
        res.status(422).json({ error: 'কোনো কথা শোনা যায়নি, অনুগ্রহ করে আবার বলুন।' });
        return;
      }

      res.json({ transcript });
    } catch (err) {
      const { status, message } = getApiErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'ready' });
  });

  const newsCache = new Map<string, { expiresAt: number; payload: unknown }>();
  const decodeXmlEntities = (str: string): string =>
    str
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_m, n) => {
        const code = Number(n);
        return Number.isFinite(code) ? String.fromCharCode(code) : '';
      })
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCharCode(code) : '';
      })
      .trim();

  app.get('/api/news', async (req, res) => {
    const allowedCategories = new Set([
      'top',
      'bangladesh',
      'world',
      'tech',
      'sports',
      'business',
    ]);
    const rawCat = typeof req.query.category === 'string' ? req.query.category.toLowerCase() : 'top';
    const category = allowedCategories.has(rawCat) ? rawCat : 'top';
    const lang = req.query.lang === 'en' ? 'en' : 'bn';
    const queryStr = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';

    const cacheKey = `${lang}:${category}:${queryStr.toLowerCase()}`;
    const cached = newsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const localeSuffix = lang === 'bn' ? 'hl=bn&gl=BD&ceid=BD:bn' : 'hl=en-US&gl=US&ceid=US:en';
    const topicIds: Record<string, string> = {
      world: 'CAAqJggKIiBDQkFTRWdvSUwyMHZNRGx1YlY4U0FtSnVMa0pFR2dBQVAB',
      tech: 'CAAqJggKIiBDQkFTRWdvSUwyMHZNRGRqTVhZU0FtSnVMa0pFR2dBQVAB',
      sports: 'CAAqJggKIiBDQkFTRWdvSUwyMHZNRFp1ZEdvU0FtSnVMa0pFR2dBQVAB',
      business: 'CAAqJggKIiBDQkFTRWdvSUwyMHZNRGx6TVdZU0FtSnVMa0pFR2dBQVAB',
      bangladesh: 'CAAqIggKIhxDQkFTRHdvSkwyMHZNRFJpZDNrNEVnSmliaWdBUAE',
    };
    const topicQueriesBn: Record<string, string> = {
      bangladesh: 'বাংলাদেশ',
      world: 'বিশ্ব সংবাদ',
      tech: 'প্রযুক্তি',
      sports: 'খেলাধুলা ক্রিকেট',
      business: 'ব্যবসা অর্থনীতি বাংলাদেশ',
    };

    let rssUrl = `https://news.google.com/rss?${localeSuffix}`;
    if (queryStr) {
      rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(queryStr)}&${localeSuffix}`;
    } else if (category !== 'top') {
      if (lang === 'en' && topicIds[category]) {
        rssUrl = `https://news.google.com/rss/headlines/section/topic/${category.toUpperCase()}?${localeSuffix}`;
        if (category === 'bangladesh') {
          rssUrl = `https://news.google.com/rss/search?q=Bangladesh&${localeSuffix}`;
        } else if (category === 'tech') {
          rssUrl = `https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?${localeSuffix}`;
        }
      } else {
        const searchTerm = topicQueriesBn[category] || category;
        rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(searchTerm)}&${localeSuffix}`;
      }
    }

    try {
      const feedRes = await fetch(rssUrl, {
        signal: AbortSignal.timeout(7000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PersonalAIAgentNewsReader/1.0)',
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
      });
      if (!feedRes.ok) {
        res.status(502).json({
          error:
            lang === 'bn'
              ? 'সংবাদ লোড করা যায়নি। একটু পরে আবার চেষ্টা করুন।'
              : `Could not fetch news feed (${feedRes.status}).`,
        });
        return;
      }

      const xml = await feedRes.text();
      const itemBlocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      const items: Array<{ title: string; source: string; url: string; publishedAt: string }> = [];
      const seenTitles = new Set<string>();

      for (const block of itemBlocks) {
        const rawTitleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
        const rawLinkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
        const rawSourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);
        const rawPubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);

        let title = decodeXmlEntities(rawTitleMatch?.[1] || '');
        const url = decodeXmlEntities(rawLinkMatch?.[1] || '');
        let source = decodeXmlEntities(rawSourceMatch?.[1] || '');
        const publishedAt = decodeXmlEntities(rawPubMatch?.[1] || '');

        if (!title || !/^https?:\/\//i.test(url)) continue;

        if (source && title.endsWith(` - ${source}`)) {
          title = title.slice(0, -` - ${source}`.length).trim();
        } else if (!source && title.includes(' - ')) {
          const splitIdx = title.lastIndexOf(' - ');
          if (splitIdx > 10) {
            source = title.slice(splitIdx + 3).trim();
            title = title.slice(0, splitIdx).trim();
          }
        }

        const dedupeKey = title.toLowerCase();
        if (seenTitles.has(dedupeKey)) continue;
        seenTitles.add(dedupeKey);

        items.push({ title, source, url, publishedAt });
        if (items.length >= 12) break;
      }

      const payload = {
        category,
        lang,
        query: queryStr,
        updatedAt: new Date().toISOString(),
        items,
      };
      newsCache.set(cacheKey, { expiresAt: Date.now() + 2 * 60 * 1000, payload });
      res.json(payload);
    } catch {
      res.status(502).json({
        error:
          lang === 'bn'
            ? 'এই মুহূর্তে সংবাদ সার্ভারের সাথে সংযোগ পাওয়া যায়নি। পুনরায় চেষ্টা করুন।'
            : 'Unable to reach live news feed right now. Please retry.',
      });
    }
  });

  app.get('/api/youtube/resolve', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    if (!q) {
      res.json({ videoId: null, title: '', fallbackVideoIds: [], candidates: [] });
      return;
    }

    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      const ytRes = await fetch(searchUrl, {
        signal: AbortSignal.timeout(4500),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (!ytRes.ok) {
        res.json({ videoId: null, title: '', fallbackVideoIds: [], candidates: [] });
        return;
      }
      const html = await ytRes.text();
      const candidates: Array<{ videoId: string; title: string }> = [];
      const seen = new Set<string>();
      const rendererRegex =
        /"(?:videoRenderer|compactVideoRenderer|videoWithContextRenderer)":\{"videoId":"([a-zA-Z0-9_-]{11})"/g;
      for (const match of html.matchAll(rendererRegex)) {
        const id = match[1];
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const startIdx = match.index || 0;
        const afterId = html.slice(startIdx, startIdx + 1500);
        const titleMatch =
          afterId.match(/"title":\{"runs":\[\{"text":"([^"]+)"/) ||
          afterId.match(/"title":\{"simpleText":"([^"]+)"/) ||
          afterId.match(/"headline":\{"runs":\[\{"text":"([^"]+)"/);
        candidates.push({ videoId: id, title: titleMatch?.[1] || '' });
        if (candidates.length >= 10) break;
      }

      if (candidates.length === 0) {
        const anyId = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
        if (anyId?.[1]) {
          candidates.push({ videoId: anyId[1], title: '' });
        }
      }

      if (candidates.length === 0) {
        res.json({ videoId: null, title: '', fallbackVideoIds: [], candidates: [] });
        return;
      }

      const checked = await Promise.all(
        candidates.map(async (c) => {
          try {
            const oe = await fetch(
              `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${c.videoId}&format=json`,
              { signal: AbortSignal.timeout(1800) },
            );
            if (!oe.ok) return { ...c, embeddable: false };
            const oeJson = (await oe.json()) as { title?: string };
            return {
              videoId: c.videoId,
              title: c.title || oeJson.title || '',
              embeddable: true,
            };
          } catch {
            return { ...c, embeddable: true };
          }
        }),
      );

      const ordered = [
        ...checked.filter((c) => c.embeddable),
        ...checked.filter((c) => !c.embeddable),
      ];
      const primary = ordered[0];
      const fallbackVideoIds = ordered.slice(1).map((c) => c.videoId);
      res.json({
        videoId: primary?.videoId || null,
        title: primary?.title || '',
        fallbackVideoIds,
        candidates: ordered.map((c) => ({ videoId: c.videoId, title: c.title })),
      });
    } catch {
      res.json({ videoId: null, title: '', fallbackVideoIds: [], candidates: [] });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Personal AI Agent server listening on http://0.0.0.0:${PORT}`);
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/api/live' });

  wss.on('connection', (clientWs: WebSocket) => {
    let session: Awaited<ReturnType<typeof ttsAi.live.connect>> | null = null;
    let closed = false;

    const safeSend = (payload: unknown) => {
      if (!closed && clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          text?: string;
          assistantName?: string;
          language?: string;
          voiceProfileId?: string;
          voiceName?: string;
          history?: HistoryMessage[];
          context?: AssistantContext;
        };

        if (msg.type === 'start' && !session) {
          if (!process.env.GEMINI_API_KEY) {
            safeSend({ type: 'error', message: 'GEMINI_API_KEY is not configured in server secrets.' });
            return;
          }

          const safeName =
            typeof msg.assistantName === 'string' && msg.assistantName.trim()
              ? msg.assistantName.trim()
              : 'Archer AI';
          const voicePreset = resolveServerVoicePreset(msg.voiceProfileId, msg.voiceName);
          const ctx = msg.context || {};
          const recentHistory = Array.isArray(msg.history)
            ? msg.history
                .slice(-6)
                .map((m) => `${m.role === 'assistant' ? safeName : 'User'}: ${String(m.content || '').slice(0, 300)}`)
                .join('\n')
            : '';

          const liveNowLabel = new Date().toLocaleString('en-US', {
            timeZone: 'Asia/Dhaka',
            weekday: 'long',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });

          const liveInstruction = [
            `You are "${safeName}", a warm, natural, human-like voice & vision AI Personal Assistant.`,
            voicePreset.liveToneInstruction,
            `Current local time (Asia/Dhaka): ${liveNowLabel}`,
            `Speak and reply in natural, warm, everyday spoken Bengali (বাংলা) by default (like a real person talking, never stiff bookish phrasing), unless the user explicitly speaks in English.`,
            `Keep spoken replies concise, empathetic, and natural (1-3 short sentences) with natural conversational rhythm and pauses.`,
            `If the user asks to view live/current/breaking news ("চলমান সংবাদ দেখাও", "আজকের খবর", "খেলার খবর", "live news"), call show_news(category, query) immediately so the Live News card appears on screen.`,
            `If the user asks about live weather, current prices, specific web facts, or questions, call search_web(query) immediately to fetch real-time results. If they ask about a webpage URL, call fetch_url(url).`,
            `If camera video frames are streaming, observe them carefully in real time to identify objects, read/translate text, diagnose problems, or answer questions about what the user shows you.`,
            `Call the provided tools immediately whenever the user asks to open the Phone Dialer app or place a regular mobile phone call (phone_call), call someone on WhatsApp (whatsapp_call), save a contact (save_contact), open/play on YouTube (open_youtube), control the playing song like next song, previous song, increase volume, decrease volume, pause, resume, mute, or close ("নেক্সট গান", "পরের গান", "আগের গান", "সাউন্ড বাড়াও", "সাউন্ড কমাও", "গান থামাও") (youtube_control), open Facebook (open_facebook), open ANY mobile app like Instagram/Telegram/Messenger/Gmail/Spotify/Play Store/bKash/Maps/Phone/Messages (open_app), go or return to the mobile/app Home screen or another tab like "মোবাইল হোম স্ক্রিনে ফেরত আসো" / "হোমে আসো" (navigate_tab with tab="home"), open/switch front or back camera or capture a photo or close camera (camera_control), create a task (create_task), mark a task completed (complete_task), set a reminder (create_reminder), schedule an event (create_event), save a memory (create_memory), or save a note (create_note).`,
            `CRITICAL: You stay continuously active and ready for the user's next command at all times. When playing YouTube songs inside the app via open_youtube or controlling them via youtube_control, keep your spoken confirmation super brief (1 short sentence or silent acknowledgment) so you do not drown out the music.`,
            `If the user gives a compound multi-step command like "হোম স্ক্রিনে এসে ফেসবুক অ্যাপ চালু করবে" or "আজকের আবহাওয়া দেখে রিমাইন্ডার দাও", emit ALL required tool calls in sequence.`,
            `When calling phone_call or whatsapp_call: check Saved Contacts below; if found pass phoneNumber, otherwise pass empty string "" and ask the user for the number (or open Dialer if requested).`,
            `Saved Contacts: ${JSON.stringify((ctx.contacts || []).slice(0, 30))}`,
            `Tasks: ${JSON.stringify((ctx.tasks || []).slice(0, 8))}`,
            `Reminders: ${JSON.stringify((ctx.reminders || []).slice(0, 8))}`,
            `Events: ${JSON.stringify((ctx.events || []).slice(0, 8))}`,
            `Memories: ${JSON.stringify((ctx.memories || []).slice(0, 8))}`,
            recentHistory ? `Recent Conversation:\n${recentHistory}` : '',
          ]
            .filter(Boolean)
            .join('\n');

          session = await ttsAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: voicePreset.voiceName } },
              },
              tools: [{ functionDeclarations: liveTools }],
              systemInstruction: liveInstruction,
            },
            callbacks: {
              onmessage: async (liveMsg: LiveServerMessage) => {
                const sc = liveMsg.serverContent;
                if (sc?.inputTranscription?.text) {
                  safeSend({ type: 'inputTranscript', text: sc.inputTranscription.text });
                }
                if (sc?.outputTranscription?.text) {
                  safeSend({ type: 'outputTranscript', text: sc.outputTranscription.text });
                }
                for (const part of sc?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({ type: 'audio', data: part.inlineData.data });
                  }
                }
                if (sc?.interrupted) {
                  safeSend({ type: 'interrupted' });
                }
                if (sc?.turnComplete) {
                  safeSend({ type: 'turnComplete' });
                }
                const calls = liveMsg.toolCall?.functionCalls ?? [];
                if (calls.length > 0) {
                  const responses = [];
                  for (const call of calls) {
                    if (call.name === 'search_web') {
                      const q = String((call.args as Record<string, unknown>)?.query || '').trim();
                      let summary = 'No web results found.';
                      if (q) {
                        try {
                          const webHits = await fetchLiveWebResults(q);
                          const webContext = webHits
                            .map((r, i) => `${i + 1}. ${r.title}: ${r.snippet}`)
                            .join('\n');
                          const searchRes = await ai.models.generateContent({
                            model: 'gemini-4-hydrogen',
                            contents: webContext
                              ? `Question: ${q}\n\nWeb results:\n${webContext}\n\nAnswer concisely in 1-2 sentences.`
                              : q,
                            config: {
                              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                            },
                          });
                          summary = (searchRes.text || summary).slice(0, 1500);
                        } catch {
                          summary = 'Web search is temporarily unavailable.';
                        }
                      }
                      responses.push({
                        id: call.id,
                        name: call.name,
                        response: { result: summary },
                      });
                    } else if (call.name === 'fetch_url') {
                      const rawUrl = String((call.args as Record<string, unknown>)?.url || '').trim();
                      let pageSummary = 'Could not read that URL.';
                      if (rawUrl) {
                        try {
                          const pages = await fetchUrlPageContents(rawUrl);
                          if (pages[0]?.snippet) {
                            pageSummary = `${pages[0].title}: ${pages[0].snippet.slice(0, 1800)}`;
                          }
                        } catch {
                          pageSummary = 'URL could not be fetched.';
                        }
                      }
                      responses.push({
                        id: call.id,
                        name: call.name,
                        response: { result: pageSummary },
                      });
                    } else {
                      safeSend({
                        type: 'toolCall',
                        name: call.name,
                        args: call.args || {},
                      });
                      responses.push({
                        id: call.id,
                        name: call.name,
                        response: { ok: true, status: 'executed' },
                      });
                    }
                  }
                  session?.sendToolResponse({
                    functionResponses: responses,
                  });
                }
              },
              onerror: (err) => {
                const { message } = getApiErrorStatus(err);
                safeSend({ type: 'error', message });
              },
              onclose: () => {
                safeSend({ type: 'closed' });
              },
            },
          });
          safeSend({ type: 'ready' });
          return;
        }

        if (!session) return;

        if (msg.type === 'audio' && msg.data) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'video' && msg.data) {
          session.sendRealtimeInput({
            video: { data: msg.data, mimeType: 'image/jpeg' },
          });
        } else if (msg.type === 'text' && msg.text) {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        } else if (msg.type === 'stop') {
          session.close();
          session = null;
        }
      } catch (err) {
        const { message } = getApiErrorStatus(err);
        safeSend({ type: 'error', message });
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // ignore close cleanup errors
      }
      session = null;
    });
  });
}

void startServer();
