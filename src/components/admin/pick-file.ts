/**
 * Файл сонгох (вэб): түр `<input type=file>` → { name, data }. Native-д файл сонгогч алга (импорт вэбд — PLAN «Вэбд ажиллахгүй сангууд»).
 * Болиулбал Promise дуусахгүй (UI-г түгжихгүй — сонгохоос өмнө төлөв өөрчлөхгүй).
 */
import { Platform } from 'react-native';

export const canPickFile = Platform.OS === 'web' && typeof document !== 'undefined';

export function pickFile(accept: string): Promise<{ name: string; data: ArrayBuffer } | null> {
  return new Promise((resolve, reject) => {
    if (!canPickFile) return resolve(null);
    // Өмнөх (болиулсан) сонголтын үлдсэн input-ийг цэвэрлэнэ
    document.querySelectorAll('input[data-camp-picker]').forEach((el) => el.remove());
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.setAttribute('data-camp-picker', '1');
    // `cancel`-ийг сонсохгүй: зарим хөтөч (автомат туршилт г.м.) `cancel`-ийн дараа `change` илгээдэг
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      f.arrayBuffer().then((data) => resolve({ name: f.name, data }), reject);
    });
    document.body.appendChild(input);
    input.click();
  });
}
