/**
 * Төхөөрөмжийн нэр (PRD §4.1 «хэн зассан»): бичдэг хүсэлт бүрийн `device`. localStorage-д.
 * Тохиргооны дэлгэц (A05-4) хүртэл «Бусад» таб дээрээс засна.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'camp.device';
const listeners = new Set<() => void>();

function defaultName(): string {
  if (typeof navigator === 'undefined') return 'Төхөөрөмж';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android утас';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  return 'Компьютер';
}

export function getDevice(): string {
  try {
    return globalThis.localStorage?.getItem(KEY) || defaultName();
  } catch {
    return defaultName();
  }
}

export function setDevice(name: string) {
  try {
    globalThis.localStorage?.setItem(KEY, name.trim());
  } catch {}
  listeners.forEach((fn) => fn());
}

export function useDevice(): string {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getDevice,
    () => 'Төхөөрөмж',
  );
}
