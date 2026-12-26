export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function isInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

const CUSTOM_SCHEME_RE = /^(?:intent|tel|sms|mailto|geo|market|whatsapp|fb|fb-messenger|vnd\.youtube|instagram|tg|imo|snssdk\d+|spotify|googlegmail|bkash|nagad|twitter|linkedin|zoomus|nflx):/i;

export function isExternalAppScheme(url: string): boolean {
  return CUSTOM_SCHEME_RE.test(url.trim());
}

/**
 * Returns the safest `target` attribute for launching external URLs or OS schemes.
 * - `http(s):` URLs always open in `_blank`.
 * - `tel:`, `intent:`, `whatsapp://`, and other custom app schemes use `_top`
 *   when inside an iframe so Android Chrome / iOS Safari hand them to the OS
 *   Dialer or app instead of blocking navigation inside the subframe.
 */
export function getExternalLinkTarget(url: string): '_blank' | '_top' | undefined {
  const clean = (url || '').trim();
  if (!clean) return undefined;
  if (/^https?:/i.test(clean)) return '_blank';
  if (isExternalAppScheme(clean)) {
    return isInIframe() ? '_top' : undefined;
  }
  return undefined;
}

export function getExternalLinkRel(url: string): string | undefined {
  const target = getExternalLinkTarget(url);
  if (target === '_blank' || target === '_top') {
    return 'noopener noreferrer';
  }
  return undefined;
}

/**
 * Immediately launches an external mobile app, dialer, or Android intent URL.
 *
 * Uses top-level navigation (`window.location.href` when top-level, or
 * `<a target="_top">.click()` when inside an iframe) because Android Chrome
 * and MIUI WebView block `tel:` / `intent://` navigation inside subframes.
 */
export function triggerExternalLaunch(url: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !url) return;
  const cleanUrl = url.trim();
  if (!cleanUrl) return;

  const embedded = isInIframe();
  const isCustom = isExternalAppScheme(cleanUrl);

  try {
    if (isCustom && !embedded) {
      window.location.href = cleanUrl;
      return;
    }

    const anchor = document.createElement('a');
    anchor.href = cleanUrl;
    if (/^https?:/i.test(cleanUrl)) {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    } else if (isCustom && embedded) {
      anchor.target = '_top';
      anchor.rel = 'noopener noreferrer';
    }
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    try {
      const anchor = document.createElement('a');
      anchor.href = cleanUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch {
      // Fallback interactive action card remains pinned at top of viewport.
    }
  }
}

export function pickPreferredLaunchUrl(
  targets: { intentUrl?: string; appUrl?: string; webUrl?: string },
  isAndroid = isAndroidDevice(),
): string {
  if (isAndroid) {
    return targets.intentUrl || targets.appUrl || targets.webUrl || '';
  }
  return targets.webUrl || targets.appUrl || targets.intentUrl || '';
}
