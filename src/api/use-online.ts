/**
 * Сүлжээтэй эсэх (A08-2 синкийн төлөвөөс). Импорт г.м. зөвхөн онлайн үйлдлийн товчийг идэвхгүй болгоход:
 *   const online = useOnline();  <Button disabled={!online} … />
 */
import { useSyncState } from '@/offline/use-sync-state';

export function useOnline(): boolean {
  return useSyncState().online;
}
