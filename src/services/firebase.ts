import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';

const LOCAL_UID_SESSION_KEY = 'duohq:uid';

export interface FirebaseConfigStatus {
  configured: boolean;
  missingVars: string[];
  errorMessage: string | null;
}

export interface FirebaseEnvValues {
  apiKey?: string;
  authDomain?: string;
  databaseURL?: string;
  projectId?: string;
  appId?: string;
}

function readEnvValues(override?: FirebaseEnvValues): Required<FirebaseEnvValues> {
  return {
    apiKey: (override?.apiKey ?? import.meta.env?.VITE_FIREBASE_API_KEY ?? '').trim(),
    authDomain: (
      override?.authDomain ?? import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN ?? ''
    ).trim(),
    databaseURL: (
      override?.databaseURL ?? import.meta.env?.VITE_FIREBASE_DATABASE_URL ?? ''
    ).trim(),
    projectId: (
      override?.projectId ?? import.meta.env?.VITE_FIREBASE_PROJECT_ID ?? ''
    ).trim(),
    appId: (override?.appId ?? import.meta.env?.VITE_FIREBASE_APP_ID ?? '').trim(),
  };
}

export function getFirebaseConfigStatus(
  override?: FirebaseEnvValues,
): FirebaseConfigStatus {
  const env = readEnvValues(override);
  const missingVars: string[] = [];

  if (!env.databaseURL) missingVars.push('VITE_FIREBASE_DATABASE_URL');
  if (!env.apiKey) missingVars.push('VITE_FIREBASE_API_KEY');
  if (!env.projectId) missingVars.push('VITE_FIREBASE_PROJECT_ID');
  if (!env.appId) missingVars.push('VITE_FIREBASE_APP_ID');

  if (missingVars.length > 0) {
    return {
      configured: false,
      missingVars,
      errorMessage: `Configuração do Firebase ausente (${missingVars.join(', ')}). Configure as variáveis de ambiente para criar ou entrar em salas.`,
    };
  }

  if (!/^https?:\/\/.+/i.test(env.databaseURL)) {
    return {
      configured: false,
      missingVars: [],
      errorMessage:
        'A variável VITE_FIREBASE_DATABASE_URL precisa começar com https:// (ex: https://seu-projeto-default-rtdb.firebaseio.com).',
    };
  }

  return {
    configured: true,
    missingVars: [],
    errorMessage: null,
  };
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseConfigStatus().configured;
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Database | null = null;
let initError: string | null = null;

export function getFirebaseInitError(): string | null {
  return initError;
}

export function getFirebaseDatabase(): Database | null {
  if (cachedDb) return cachedDb;
  const status = getFirebaseConfigStatus();
  if (!status.configured) {
    initError = status.errorMessage;
    return null;
  }

  const env = readEnvValues();
  try {
    cachedApp =
      getApps().length > 0
        ? getApps()[0]
        : initializeApp({
            apiKey: env.apiKey,
            authDomain: env.authDomain || undefined,
            databaseURL: env.databaseURL,
            projectId: env.projectId,
            appId: env.appId,
          });
    cachedDb = getDatabase(cachedApp, env.databaseURL);
    initError = null;
    return cachedDb;
  } catch (err) {
    initError =
      err instanceof Error
        ? `Falha ao inicializar o Firebase: ${err.message}`
        : 'Falha ao inicializar o Firebase Realtime Database.';
    return null;
  }
}

export function getOrCreateLocalUserId(): string {
  try {
    const existing = window.sessionStorage.getItem(LOCAL_UID_SESSION_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim();
    }
  } catch {
    // ignore storage errors
  }

  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `u-${crypto.randomUUID().slice(0, 12)}`
      : `u-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  try {
    window.sessionStorage.setItem(LOCAL_UID_SESSION_KEY, generated);
  } catch {
    // ignore storage errors
  }
  return generated;
}
