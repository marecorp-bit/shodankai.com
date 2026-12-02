// ハッシュ（#/list など）による簡易ルーター
import { useSyncExternalStore } from 'react';

const subscribe = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };
const get = () => window.location.hash.replace(/^#/, '') || '/';

export function useRoute(): string[] {
  const path = useSyncExternalStore(subscribe, get);
  return path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

export function useQueryParam(name: string): string | null {
  const path = useSyncExternalStore(subscribe, get);
  return new URLSearchParams(path.split('?')[1] ?? '').get(name);
}

export const navigate = (path: string) => { window.location.hash = path; };
export const back = () => { if (window.history.length > 1) window.history.back(); else navigate('/'); };
