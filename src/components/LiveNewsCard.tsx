import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Newspaper,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
  ExternalLink,
  Search,
  AlertCircle,
} from 'lucide-react';
import {
  fetchLiveNews,
  speakAssistantReply,
  stopSpeaking,
  unlockAudioPlayback,
} from '../services/aiAssistantService';
import type {
  LanguageCode,
  NewsArticle,
  NewsCategory,
  PendingNewsAction,
} from '../types';

interface LiveNewsCardProps {
  language: LanguageCode;
  action: PendingNewsAction;
  onDismiss: () => void;
}

const CATEGORIES: Array<{ id: NewsCategory; bn: string; en: string }> = [
  { id: 'top', bn: 'শীর্ষ খবর', en: 'Top' },
  { id: 'bangladesh', bn: 'বাংলাদেশ', en: 'Bangladesh' },
  { id: 'world', bn: 'বিশ্ব', en: 'World' },
  { id: 'sports', bn: 'খেলা', en: 'Sports' },
  { id: 'tech', bn: 'প্রযুক্তি', en: 'Tech' },
  { id: 'business', bn: 'ব্যবসা', en: 'Business' },
];

function isSafeHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim());
}

function toBengaliDigits(num: number): string {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(num).replace(/\d/g, (d) => digits[Number(d)] ?? d);
}

function formatRelativeTime(publishedAt: string, language: LanguageCode): string {
  if (!publishedAt) return '';
  const ts = Date.parse(publishedAt);
  if (Number.isNaN(ts)) return publishedAt;

  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    return language === 'bn' ? 'এইমাত্র' : 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return language === 'bn' ? `${toBengaliDigits(diffMin)} মিনিট আগে` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return language === 'bn' ? `${toBengaliDigits(diffHr)} ঘণ্টা আগে` : `${diffHr}h ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    return language === 'bn' ? `${toBengaliDigits(diffDay)} দিন আগে` : `${diffDay}d ago`;
  }
  try {
    return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return publishedAt.slice(0, 16);
  }
}

export function LiveNewsCard({ language, action, onDismiss }: LiveNewsCardProps) {
  const [category, setCategory] = useState<NewsCategory>(action.category);
  const [activeQuery, setActiveQuery] = useState<string>(action.query || '');
  const [searchInput, setSearchInput] = useState<string>(action.query || '');
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState<boolean>(false);

  const loadNews = useCallback(
    async (cat: NewsCategory, q: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchLiveNews({
          category: cat,
          lang: language,
          query: q.trim() || undefined,
        });
        setArticles(res.items);
        setUpdatedAt(res.updatedAt);
      } catch (err) {
        setArticles([]);
        setError(
          err instanceof Error
            ? err.message
            : language === 'bn'
              ? 'সংবাদ লোড করা যায়নি। পুনরায় চেষ্টা করুন।'
              : 'Could not load live news. Please retry.',
        );
      } finally {
        setLoading(false);
      }
    },
    [language],
  );

  useEffect(() => {
    void loadNews(category, activeQuery);
  }, [category, activeQuery, loadNews]);

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const handleToggleSpeak = async () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (articles.length === 0) return;

    unlockAudioPlayback();
    setSpeaking(true);
    const topHeadlines = articles
      .slice(0, 5)
      .map((item, idx) =>
        language === 'bn'
          ? `${toBengaliDigits(idx + 1)}। ${item.title}`
          : `${idx + 1}. ${item.title}`,
      )
      .join('. ');
    const intro =
      language === 'bn' ? 'এখনকার শীর্ষ সংবাদগুলো হলো: ' : 'Here are the latest headlines: ';

    try {
      await speakAssistantReply(`${intro}${topHeadlines}`);
    } catch {
      // Ignore TTS playback rejection gracefully
    } finally {
      setSpeaking(false);
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveQuery('');
  };

  const handleSelectCategory = (nextCat: NewsCategory) => {
    setCategory(nextCat);
    if (activeQuery) {
      setSearchInput('');
      setActiveQuery('');
    }
  };

  const handleClose = () => {
    stopSpeaking();
    setSpeaking(false);
    onDismiss();
  };

  const updatedLabel = updatedAt ? formatRelativeTime(updatedAt, language) : '';

  return (
    <section
      aria-label={language === 'bn' ? 'চলমান সংবাদ' : 'Live News'}
      className="rounded-3xl border border-cyan-300/70 dark:border-cyan-500/40 bg-white dark:bg-[#11182B] p-4 sm:p-5 shadow-md space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-2xl bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-500/35 text-cyan-600 dark:text-cyan-300 flex items-center justify-center shrink-0">
            <Newspaper className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 truncate">
              {language === 'bn' ? 'চলমান সংবাদ' : 'Live News'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {activeQuery
                ? language === 'bn'
                  ? `অনুসন্ধান: "${activeQuery}"`
                  : `Topic: "${activeQuery}"`
                : language === 'bn'
                  ? updatedLabel
                    ? `Google News · আপডেট: ${updatedLabel}`
                    : 'Google News · রিয়েল-টাইম শিরোনাম'
                  : updatedLabel
                    ? `Google News · Updated ${updatedLabel}`
                    : 'Google News · Real-time headlines'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || articles.length === 0}
            onClick={() => void handleToggleSpeak()}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap ${
              speaking
                ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200'
                : 'border-cyan-300 dark:border-cyan-600/60 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-200 hover:bg-cyan-100 dark:hover:bg-cyan-900/50'
            }`}
          >
            {speaking ? <VolumeX className="w-4 h-4 shrink-0" /> : <Volume2 className="w-4 h-4 shrink-0" />}
            <span>
              {speaking
                ? language === 'bn'
                  ? 'থামান'
                  : 'Stop'
                : language === 'bn'
                  ? 'পড়ে শোনাও'
                  : 'Listen'}
            </span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadNews(category, activeQuery)}
            aria-label={language === 'bn' ? 'রিফ্রেশ করুন' : 'Refresh news'}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-700 dark:text-slate-200 hover:border-cyan-400 flex items-center justify-center transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Close news'}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-600 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Category tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {CATEGORIES.map((cat) => {
          const isSelected = !activeQuery && category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelectCategory(cat.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isSelected
                  ? 'border-cyan-500 bg-cyan-600 text-white'
                  : 'border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-slate-700 dark:text-slate-200 hover:border-cyan-400'
              }`}
            >
              {language === 'bn' ? cat.bn : cat.en}
            </button>
          );
        })}
      </div>

      {/* Topic search */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            maxLength={120}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              language === 'bn'
                ? 'যেকোনো বিষয় খুঁজুন (যেমন: ক্রিকেট, ঢাকা, AI)...'
                : 'Search topic (e.g., cricket, Dhaka, AI)...'
            }
            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>
        {activeQuery && (
          <button
            type="button"
            onClick={handleClearSearch}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-slate-400 whitespace-nowrap shrink-0"
          >
            {language === 'bn' ? 'মুছুন' : 'Clear'}
          </button>
        )}
        <button
          type="submit"
          disabled={loading}
          className="min-h-[42px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {language === 'bn' ? 'খুঁজুন' : 'Search'}
        </button>
      </form>

      {/* Body states */}
      {loading ? (
        <div className="space-y-2.5" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] p-3.5 animate-pulse space-y-2"
            >
              <div className="h-4 w-11/12 rounded bg-slate-200 dark:bg-slate-700/60" />
              <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-700/40" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-700 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadNews(category, activeQuery)}
            className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
          </button>
        </div>
      ) : articles.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-[#1E2947] bg-slate-50 dark:bg-[#17203A] p-6 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {language === 'bn' ? 'এই বিষয়ে কোনো সংবাদ পাওয়া যায়নি' : 'No articles found for this topic'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {language === 'bn'
              ? 'অন্য বিভাগ বা শব্দ দিয়ে আবার চেষ্টা করুন।'
              : 'Try a different category or search keyword.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-[#1E2947] max-h-[420px] overflow-y-auto pr-1">
          {articles.map((article, idx) => {
            const safeUrl = isSafeHttpUrl(article.url) ? article.url : '';
            const relTime = formatRelativeTime(article.publishedAt, language);
            const content = (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {article.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {article.source && (
                      <span className="font-medium text-cyan-700 dark:text-cyan-300">
                        {article.source}
                      </span>
                    )}
                    {article.source && relTime && (
                      <span className="mx-1.5" aria-hidden="true">·</span>
                    )}
                    {relTime && <span>{relTime}</span>}
                  </p>
                </div>
                {safeUrl && (
                  <ExternalLink className="w-4 h-4 text-slate-400 group-hover:text-cyan-500 mt-1 shrink-0 transition-colors" />
                )}
              </div>
            );

            return (
              <li key={`${safeUrl || article.title}-${idx}`} className="py-3 first:pt-1 last:pb-1">
                {safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group block rounded-xl p-2 -mx-2 hover:bg-slate-50 dark:hover:bg-[#17203A] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                  >
                    {content}
                  </a>
                ) : (
                  <div className="p-2 -mx-2">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
