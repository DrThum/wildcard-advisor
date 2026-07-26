/**
 * Persistence for the user's provider choice and API key.
 *
 * The key lives in this browser's localStorage and nowhere else. It is never
 * sent anywhere except the provider endpoint the user configured. Anything
 * that would copy it elsewhere -- analytics, error reporting, a share link,
 * a URL parameter -- is a bug, not a feature.
 */

import type { ProviderConfig } from './provider.ts';

const STORAGE_KEY = 'wildcard-advisor.llm';

export function loadSettings(): ProviderConfig | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage disabled (private mode, blocked cookies)
  }
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const c = parsed as Partial<ProviderConfig>;
    if (typeof c.providerId !== 'string' || typeof c.apiKey !== 'string') return null;
    if (typeof c.model !== 'string') return null;
    return {
      providerId: c.providerId,
      apiKey: c.apiKey,
      model: c.model,
      ...(typeof c.baseUrl === 'string' ? { baseUrl: c.baseUrl } : {}),
    };
  } catch {
    return null;
  }
}

export function saveSettings(config: ProviderConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export function clearSettings(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/** Masked form for display, so the UI never renders a full key. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '•'.repeat(key.length);
  return `${key.slice(0, 4)}${'•'.repeat(Math.min(key.length - 8, 24))}${key.slice(-4)}`;
}
