import {
  GoogleAuthProvider,
  linkWithPopup,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import {
  auth,
  clearGoogleAccessToken,
  createGoogleContactsProvider,
  getGoogleAccessToken,
  setGoogleAccessToken,
} from '../firebase';
import type { LanguageCode, MemoryItem } from '../types';

export interface GoogleContact {
  id: string;
  name: string;
  phone: string;
  allPhones: string[];
  email?: string;
  photoUrl?: string;
}

export class GoogleContactsAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'GoogleContactsAuthError';
    this.status = status;
  }
}

interface PeopleApiConnection {
  resourceName?: string;
  names?: Array<{ displayName?: string; givenName?: string; familyName?: string }>;
  phoneNumbers?: Array<{ value?: string; canonicalForm?: string }>;
  emailAddresses?: Array<{ value?: string }>;
  photos?: Array<{ url?: string; default?: boolean }>;
}

interface PeopleApiResponse {
  connections?: PeopleApiConnection[];
  nextPageToken?: string;
  totalPeople?: number;
}

function parseConnections(connections: PeopleApiConnection[]): GoogleContact[] {
  const results: GoogleContact[] = [];
  const seen = new Set<string>();

  for (const person of connections) {
    const phones = (person.phoneNumbers || [])
      .map((p) => (p.canonicalForm || p.value || '').trim())
      .filter(Boolean);
    if (phones.length === 0) continue;

    const primaryName =
      person.names?.[0]?.displayName?.trim() ||
      [person.names?.[0]?.givenName, person.names?.[0]?.familyName]
        .filter(Boolean)
        .join(' ')
        .trim() ||
      phones[0];

    const dedupeKey = `${primaryName.toLowerCase()}::${phones[0].replace(/\D/g, '')}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const photo = person.photos?.find((p) => p.url && !p.default)?.url;
    const email = person.emailAddresses?.[0]?.value?.trim();

    results.push({
      id: person.resourceName || dedupeKey,
      name: primaryName,
      phone: phones[0],
      allPhones: Array.from(new Set(phones)),
      email,
      photoUrl: photo,
    });
  }

  return results;
}

export async function fetchGoogleContacts(
  explicitToken?: string | null,
): Promise<GoogleContact[]> {
  const token = explicitToken ?? getGoogleAccessToken();
  if (!token) {
    throw new GoogleContactsAuthError('Google Contacts access token is missing.', 401);
  }

  const allConnections: PeopleApiConnection[] = [];
  let pageToken: string | undefined;
  let pagesFetched = 0;

  while (pagesFetched < 3) {
    const url = new URL('https://people.googleapis.com/v1/people/me/connections');
    url.searchParams.set('personFields', 'names,phoneNumbers,emailAddresses,photos');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('sortOrder', 'FIRST_NAME_ASCENDING');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (res.status === 401 || res.status === 403) {
      clearGoogleAccessToken();
      const body = await res.json().catch(() => ({}));
      const msg =
        (body as { error?: { message?: string } })?.error?.message ||
        'Google Contacts authorization expired or permission was denied.';
      throw new GoogleContactsAuthError(msg, res.status);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(body || `Failed to load Google Contacts (${res.status}).`);
    }

    const data = (await res.json()) as PeopleApiResponse;
    if (Array.isArray(data.connections)) {
      allConnections.push(...data.connections);
    }

    pagesFetched += 1;
    if (!data.nextPageToken || allConnections.length >= 2500) {
      break;
    }
    pageToken = data.nextPageToken;
  }

  return parseConnections(allConnections);
}

/**
 * Triggers a user-initiated popup to grant read-only Google Contacts permission
 * without losing the signed-in Firebase account (handles Google & email/password users).
 */
export async function connectGoogleContactsWithPopup(): Promise<GoogleContact[]> {
  const provider = createGoogleContactsProvider();
  const currentUser = auth.currentUser;
  let accessToken: string | null = null;

  if (currentUser) {
    const hasGoogleProvider = currentUser.providerData.some(
      (p) => p.providerId === GoogleAuthProvider.PROVIDER_ID,
    );
    try {
      const result = hasGoogleProvider
        ? await reauthenticateWithPopup(currentUser, provider)
        : await linkWithPopup(currentUser, provider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      accessToken = cred?.accessToken || null;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      // If linking fails because the Google account is already linked or popup asks for sign-in, retry via signInWithPopup
      if (
        code === 'auth/credential-already-in-use' ||
        code === 'auth/provider-already-linked' ||
        code === 'auth/user-mismatch'
      ) {
        const result = await signInWithPopup(auth, provider);
        const cred = GoogleAuthProvider.credentialFromResult(result);
        accessToken = cred?.accessToken || null;
      } else {
        throw err;
      }
    }
  } else {
    const result = await signInWithPopup(auth, provider);
    const cred = GoogleAuthProvider.credentialFromResult(result);
    accessToken = cred?.accessToken || null;
  }

  if (!accessToken) {
    throw new GoogleContactsAuthError(
      'Could not obtain Google Contacts permission. Please try again and check the Contacts box.',
      401,
    );
  }

  setGoogleAccessToken(accessToken);
  return fetchGoogleContacts(accessToken);
}

export function googleContactsToMemoryItems(
  contacts: GoogleContact[],
  uid: string,
  language: LanguageCode,
): MemoryItem[] {
  return contacts.map((c) => ({
    id: `gcontact:${c.id}`,
    userId: uid,
    title: c.name,
    content: c.phone,
    category: 'contact',
    importance: 'high',
    language,
  }));
}
