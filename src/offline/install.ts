// «Апп суулгах» — Chrome/Edge-ийн beforeinstallprompt-ийг барьж, товчоор дуудна. Вэб биш орчинд no-op.
import { currentWindow, detectInstallPlatform, isStandalone, type InstallPlatform } from './platform';

/** Chrome-ийн BeforeInstallPromptEvent (TS-ийн DOM lib-д байхгүй). */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
let listening = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/** beforeinstallprompt / appinstalled-ийг сонсож эхэлнэ (давхар дуудахад аюулгүй). */
export function initInstallPrompt(): void {
  if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  listening = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // хөтчийн өөрийн мини-баннерыг хойшлуулж, манай товчоор харуулна
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    notify();
  });
}

/** Хөтөч суулгах цонх харуулж чадах эсэх (Android Chrome / desktop Chrome, Edge). */
export function canPromptInstall(): boolean {
  return deferred !== null;
}

/** Хөтчийн «Апп суулгах» цонхыг нээнэ. */
export async function promptInstall(): Promise<InstallOutcome> {
  const ev = deferred;
  if (!ev) return 'unavailable';
  deferred = null; // prompt()-ийг нэг л удаа дуудаж болно
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  if (outcome === 'accepted') installed = true;
  notify();
  return outcome;
}

/** Суулгалтын төлөв өөрчлөгдөхөд дуудагдана; буцаах функц нь сонсохоо зогсооно. */
export function onInstallStateChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export interface InstallState {
  platform: InstallPlatform;
  standalone: boolean;
  canPrompt: boolean;
  installed: boolean;
}

/** Одоогийн төлөв; вэб биш орчинд null. */
export function getInstallState(): InstallState | null {
  const win = currentWindow();
  if (!win) return null;
  return {
    platform: detectInstallPlatform(win.navigator),
    standalone: isStandalone(win),
    canPrompt: deferred !== null,
    installed,
  };
}
