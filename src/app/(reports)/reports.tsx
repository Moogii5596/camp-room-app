/** Тайлан (PRD §6 #13, §6.1) — A07-2 (A03-2 web-д орсны дараа). */
import { EmptyState } from '@/components/feedback';
import { Screen } from '@/components/screen';

export default function ReportsScreen() {
  return (
    <Screen title="Тайлан">
      <EmptyState title="Тайлан удахгүй" hint="Сарын хоол, хураангуй, хугацаагаар Excel тайлан энд гарна." />
    </Screen>
  );
}
