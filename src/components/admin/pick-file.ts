/**
 * Файл сонгох (вэб): түр `<input type=file>` → { name, data }. Native-д файл сонгогч алга (импорт вэбд — PLAN «Вэбд ажиллахгүй сангууд»).
 * Болиулбал null (хөтөч `cancel` үйл явдал дэмжихгүй бол Promise дуусахгүй байж болно — UI-г түгжихгүй).
 */
import { Platform } from 'react-native';

export const canPickFile = Platform.OS === 'web' && typeof document !== 'undefined';

export function pickFile(accept: string): Promise<{ name: string; data: ArrayBuffer } | null> {
  return new Promise((resolve, reject) => {
    if (!canPickFile) return resolve(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    const cleanup = () => input.remove();
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      cleanup();
      if (!f) return resolve(null);
      f.arrayBuffer().then((data) => resolve({ name: f.name, data }), reject);
    });
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}
