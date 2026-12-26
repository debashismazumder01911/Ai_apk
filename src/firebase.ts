import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const GOOGLE_CONTACTS_SCOPES = [
  'https://www.googleapis.com/auth/contacts.readonly',
] as const;

const app = initializeApp(firebaseConfig);
const configWithDb = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};
const resolvedFirestoreDatabaseId =
  configWithDb.firestoreDatabaseId || 'ai-studio-e92867c0-4051-40be-a935-e931b23ff91a';

export const db = getFirestore(app, resolvedFirestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_CONTACTS_SCOPES) {
  googleProvider.addScope(scope);
}

// Separate provider instance used when explicitly connecting/re-authorizing Google Contacts
export function createGoogleContactsProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_CONTACTS_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent select_account' });
  return provider;
}

// Strictly in-memory OAuth access token cache (never stored in localStorage or sessionStorage)
let cachedGoogleAccessToken: string | null = null;

export function setGoogleAccessToken(token: string | null): void {
  cachedGoogleAccessToken = token;
}

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export function clearGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGoogleAccessToken = null;
  }
});

export const activeFirebaseProjectId = firebaseConfig.projectId;
export const activeFirestoreDatabaseId = resolvedFirestoreDatabaseId;

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore appears offline. Please verify firebase-applet-config.json.');
    }
  }
}

void testConnection();
