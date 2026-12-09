/**
 * Тохиргоо (PRD §5, §6 #11, §6.2 «Өрөөний тохиргоо»): өрөө · өдрийн код · ээлжийн код · хуваарь · жолооч.
 * GET /api/settings (useSettings кэш), GET /api/rooms, PATCH /api/rooms/:room_no, PUT /api/settings/*.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { useSettings } from '@/api';
import { AdminBack } from '@/components/admin/nav';
import { DriversSection, RoomsSection, ScheduleSection, ShiftCodesSection, StayCodesSection } from '@/components/admin/settings-sections';
import { ErrorState, LoadingState } from '@/components/feedback';
import { Screen } from '@/components/screen';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';

type Tab = 'rooms' | 'stay' | 'shift' | 'schedule' | 'drivers';
const TABS: [Tab, string][] = [
  ['rooms', 'Өрөө'],
  ['stay', 'Өдрийн код'],
  ['shift', 'Ээлжийн код'],
  ['schedule', 'Хуваарь'],
  ['drivers', 'Жолооч'],
];

export default function SettingsScreen() {
  const [tab, setTab] = useState<Tab>('rooms');
  const { settings, error, reload } = useSettings();
  return (
    <Screen title="Тохиргоо" subtitle="Өрөө, код, хуваарь, жолооч" right={<AdminBack />} scroll>
      <ScrollView horizontal style={styles.tabs} contentContainerStyle={styles.tabRow} showsHorizontalScrollIndicator={false}>
        {TABS.map(([k, label]) => (
          <Chip key={k} label={label} selected={tab === k} onPress={() => setTab(k)} />
        ))}
      </ScrollView>
      {tab === 'rooms' ? (
        <RoomsSection />
      ) : !settings ? (
        error ? <ErrorState message={error} onRetry={reload} /> : <LoadingState />
      ) : tab === 'stay' ? (
        <StayCodesSection settings={settings} />
      ) : tab === 'shift' ? (
        <ShiftCodesSection settings={settings} />
      ) : tab === 'schedule' ? (
        <ScheduleSection settings={settings} />
      ) : (
        <DriversSection settings={settings} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabs: { flexGrow: 0 },
  tabRow: { gap: Spacing.two },
});
