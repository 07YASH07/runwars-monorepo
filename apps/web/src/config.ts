/**
 * Public build-time configuration. Every value here ends up in the browser
 * bundle, so it must never contain secrets (see .env.example).
 */
function clean(value: string | undefined): string {
  return (value || '').trim();
}

function httpsUrlOrEmpty(value: string | undefined): string {
  const v = clean(value);
  return /^https:\/\//i.test(v) ? v.replace(/\/+$/, '') : '';
}

const DEFAULT_API_URL = 'https://runwars-v2.onrender.com';
const apiFromEnv = clean(import.meta.env.VITE_API_URL).replace(/\/+$/, '');

export const config = {
  /** Backend base URL. Plain http is only accepted for local development builds. */
  apiUrl: apiFromEnv && (import.meta.env.DEV || /^https:\/\//i.test(apiFromEnv)) ? apiFromEnv : DEFAULT_API_URL,
  /** Monitored support mailbox; empty until the owner provides one. */
  supportEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(import.meta.env.VITE_SUPPORT_EMAIL))
    ? clean(import.meta.env.VITE_SUPPORT_EMAIL)
    : '',
  /** Permanent public Android download link; empty until one exists. */
  androidDownloadUrl: httpsUrlOrEmpty(import.meta.env.VITE_ANDROID_DOWNLOAD_URL),
} as const;
