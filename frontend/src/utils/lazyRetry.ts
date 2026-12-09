import React, { ComponentType, LazyExoticComponent } from 'react';

const CHUNK_RELOAD_AT_KEY = 'squadpipe_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'failed to load module script',
  'loading chunk',
  'chunkloaderror',
  'unable to preload css',
];

/**
 * Returns true when an error indicates a stale or interrupted dynamic JS/CSS chunk fetch.
 */
export function isChunkLoadError(error: unknown): boolean {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name || '')
      : '';
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : String(error || '');
  const combined = `${name} ${message}`.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => combined.includes(pattern));
}

/**
 * Triggers at most one hard reload within CHUNK_RELOAD_COOLDOWN_MS to pick up fresh
 * post-deployment bundle hashes without risking a reload loop when offline.
 */
export function attemptChunkRecoveryReload(
  cooldownMs: number = CHUNK_RELOAD_COOLDOWN_MS
): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  const now = Date.now();
  try {
    const rawPrev = window.sessionStorage.getItem(CHUNK_RELOAD_AT_KEY);
    const prevMs = rawPrev ? Number(rawPrev) : 0;
    if (Number.isFinite(prevMs) && prevMs > 0 && now - prevMs < cooldownMs) {
      return false;
    }
    // Require persistent cooldown stamp before reloading so sandboxed storage cannot loop.
    window.sessionStorage.setItem(CHUNK_RELOAD_AT_KEY, String(now));
  } catch {
    return false;
  }

  window.location.reload();
  return true;
}

/**
 * Registers Vite's global preload-error recovery listener for CSS/script chunk 404s.
 */
export function registerVitePreloadRecovery(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('vite:preloadError', (event) => {
    if (attemptChunkRecoveryReload()) {
      event.preventDefault();
    }
  });
}

/**
 * Wraps React.lazy so a stale post-deploy chunk triggers one clean page reload instead of crashing.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await loader();
    } catch (error) {
      if (isChunkLoadError(error) && attemptChunkRecoveryReload()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}

/**
 * Convenience wrapper for named module exports used with React.lazy.
 */
export function lazyNamed<
  TModule extends Record<string, any>,
  TKey extends keyof TModule,
>(
  loader: () => Promise<TModule>,
  exportName: TKey
): LazyExoticComponent<TModule[TKey]> {
  return lazyWithRetry(async () => {
    const mod = await loader();
    return { default: mod[exportName] };
  });
}
