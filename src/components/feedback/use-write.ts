/**
 * Бичдэг үйлдлийн нийтлэг урсгал: ачаалж буй төлөв, амжилт/алдааны toast, 409 зөрчил → шинэ утгыг
 * харуулж «Миний утгаар дарах / Болих» (PRD §6.1), 422 over_capacity → «Нэмэлт ор» асуух.
 *
 *   const { run, busy } = useWrite();
 *   const res = await run((o) => apiWrite('POST /api/stays/room-move', { body: { ...b, force: o.force, allow_over_capacity: o.allowOverCapacity } }),
 *                         { success: 'Өрөө солигдлоо' });
 *   if (res) …   // undefined = болиулсан эсвэл алдаа
 *
 * Офлайн (A08-2): дараалалд орох 6 замыг `apiWrite`-аар дуудна → сүлжээгүй бол `{ queued: true }` буцаж,
 * toast «Дараалалд хадгаллаа». Дуудагч үүнийг амжилт гэж үзнэ (`isQueued(res)` — серверийн хариу байхгүй).
 */
import { useCallback, useState } from 'react';

import { ApiError, ConflictError, errorMessage } from '@/api/errors';
import { isQueued } from '@/api/write';

import { useConfirm } from './confirm';
import { useToast } from './toast';

export interface WriteOpts {
  force: boolean;
  allowOverCapacity: boolean;
}

export function useWrite() {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async <T>(fn: (o: WriteOpts) => Promise<T>, msgs: { success?: string } = {}): Promise<T | undefined> => {
      const o: WriteOpts = { force: false, allowOverCapacity: false };
      setBusy(true);
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const res = await fn(o);
            if (isQueued(res)) toast.show('Дараалалд хадгаллаа', 'info');
            else if (msgs.success) toast.success(msgs.success);
            return res;
          } catch (e) {
            if (e instanceof ConflictError && !o.force) {
              const lines = e.conflicts
                .map((c) => `• ${c.date ? `${c.date} ` : ''}${c.field}: одоо «${c.server_value ?? '—'}»${c.server_device ? ` (${c.server_device})` : ''}, таных «${c.your_value ?? '—'}»`)
                .join('\n');
              const ok = await confirm({
                title: 'Өөр төхөөрөмж саяхан өөрчилсөн',
                message: `${e.message}\n${lines}`,
                confirmText: 'Миний утгаар дарах',
                cancelText: 'Болих',
                destructive: true,
              });
              if (!ok) return undefined;
              o.force = true;
              continue;
            }
            if (e instanceof ApiError && e.code === 'over_capacity' && !o.allowOverCapacity) {
              const ok = await confirm({ title: 'Өрөө дүүрсэн', message: `${e.message}\nНэмэлт ор тавьж оруулах уу?`, confirmText: 'Тийм, оруулах' });
              if (!ok) return undefined;
              o.allowOverCapacity = true;
              continue;
            }
            toast.error(errorMessage(e));
            return undefined;
          }
        }
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast, confirm],
  );

  return { run, busy };
}
