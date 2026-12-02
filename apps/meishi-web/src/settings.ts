// 設定値（この端末のブラウザ内 localStorage に保存）
import { useSyncExternalStore } from 'react';
import { DEFAULT_POLICY, type QualityPolicy } from './core/quality';

export interface Settings {
  autoRegister: boolean;
  retryEnabled: boolean;
  minConfidence: number;
  allowMissingCompany: boolean;
  autoCapture: boolean;
  pairMode: boolean;
  captureSound: boolean;
  lastBackupAt: number;
}

const DEFAULTS: Settings = {
  autoRegister: true, retryEnabled: true, minConfidence: DEFAULT_POLICY.minKeyFieldConfidence, allowMissingCompany: false,
  autoCapture: true, pairMode: false, captureSound: true, lastBackupAt: 0,
};

const KEY = 'meishi.settings';
let current: Settings = { ...DEFAULTS, ...(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })() };
const listeners = new Set<() => void>();

export const getSettings = () => current;
export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* 保存できなくても動作は続ける */ }
  listeners.forEach((l) => l());
}
export function useSettings(): Settings {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getSettings);
}
export const policyFromSettings = (s: Settings): QualityPolicy => ({ minKeyFieldConfidence: s.minConfidence, allowMissingCompany: s.allowMissingCompany });
