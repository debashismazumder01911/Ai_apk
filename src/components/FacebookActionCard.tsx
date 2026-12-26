import { ExternalLink, Globe, Smartphone, X } from 'lucide-react';
import type { LanguageCode, PendingFacebookAction } from '../types';
import { getPreferredFacebookLaunchUrl } from '../utils/facebook';
import {
  getExternalLinkRel,
  getExternalLinkTarget,
  isAndroidDevice,
} from '../utils/launcher';

interface FacebookActionCardProps {
  language: LanguageCode;
  action: PendingFacebookAction;
  onDismiss: () => void;
  onBeforeExternalLaunch?: () => void;
}

export function FacebookActionCard({
  language,
  action,
  onDismiss,
  onBeforeExternalLaunch,
}: FacebookActionCardProps) {
  const isBn = language === 'bn';
  const isAndroid = isAndroidDevice();
  const primaryHref = getPreferredFacebookLaunchUrl(action, isAndroid);

  return (
    <div className="rounded-2xl border border-blue-300 dark:border-blue-900/60 bg-blue-50/75 dark:bg-blue-950/30 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">
              Facebook
            </p>
            <p className="text-xs text-blue-700 dark:text-blue-300 truncate">
              {action.query
                ? isBn
                  ? `সরাসরি চালু হচ্ছে: ${action.query}`
                  : `Opening now: ${action.query}`
                : isBn
                  ? 'Facebook অ্যাপ সরাসরি চালু হচ্ছে...'
                  : 'Launching Facebook app now...'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <a
          href={primaryHref}
          target={getExternalLinkTarget(primaryHref)}
          rel={getExternalLinkRel(primaryHref)}
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
        >
          <Smartphone className="w-4 h-4" />
          <span>{isBn ? 'Facebook অ্যাপ চালু করুন' : 'Open Facebook App'}</span>
        </a>
        <a
          href={action.webUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-blue-600/40 bg-white dark:bg-[#11182B] text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-[#17203A] text-sm font-semibold inline-flex items-center gap-2 transition-colors"
        >
          <ExternalLink className="w-4 h-4" />
          <span>{isBn ? 'ওয়েবে খুলুন' : 'Open in Browser'}</span>
        </a>
      </div>

      <p className="text-[11px] text-slate-600 dark:text-slate-400">
        {isBn
          ? 'ব্রাউজার অটো-লঞ্চ আটকে রাখলে উপরের "Facebook অ্যাপ চালু করুন" বাটনে একবার ট্যাপ করুন।'
          : 'If your browser blocks auto-launch, tap "Open Facebook App" above.'}
      </p>
    </div>
  );
}
