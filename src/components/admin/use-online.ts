/**
 * Сүлжээтэй эсэх (импорт зөвхөн онлайн — PRD §6 #14). Вэбд `navigator.onLine` + online/offline үйл явдал;
 * native-д үргэлж true. Офлайн давхарга (src/offline) өөрийн hook гаргавал түүгээр солино.
 */
import { useEffect, useState } from 'react';

const nav = (): Navigator | undefined => (typeof navigator === 'undefined' ? undefined : navigator);

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => nav()?.onLine ?? true);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    setOnline(nav()?.onLine ?? true);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
