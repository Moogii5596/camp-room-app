/**
 * Өрөөгүй ажилтан (PRD §2.4, §6.2): GET /api/employees/unassigned?date → «Өрөө оноох» (санал + room-move).
 */
import { useState } from 'react';

import { useApi } from '@/api';
import { AsyncView } from '@/components/feedback';
import { DateBar } from '@/components/date-bar';
import { EmployeeRow } from '@/components/employees/employee-row';
import { EmployeeSegments, goEmployee } from '@/components/employees/nav';
import { RoomMoveSheet } from '@/components/employees/room-move-sheet';
import { ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import type { EmployeeDto } from '@/domain/types/api';

export default function UnassignedScreen() {
  const [date, setDate] = useState(ubToday());
  const data = useApi('GET /api/employees/unassigned', { query: { date } });
  const [assigning, setAssigning] = useState<EmployeeDto | null>(null);

  return (
    <Screen title="Өрөөгүй ажилтан" subtitle="Өрөө оноох шаардлагатай" scroll>
      <EmployeeSegments />
      <DateBar value={date} onChange={setDate} />
      <AsyncView
        state={data}
        isEmpty={(d) => d.employees.length === 0}
        empty={{ title: 'Өрөөгүй ажилтан алга', hint: 'Энэ өдөр бүх ажилтан өрөөтэй байна.' }}>
        {(d) => (
          <>
            <ThemedText type="small" themeColor="textSecondary">
              {d.employees.length} ажилтан өрөөгүй
            </ThemedText>
            {d.employees.map((e) => (
              <EmployeeRow key={e.id} employee={e} onPress={() => goEmployee(e.id)} right={<Button small title="Өрөө оноох" onPress={() => setAssigning(e)} />} />
            ))}
          </>
        )}
      </AsyncView>
      <RoomMoveSheet
        employee={assigning}
        date={date}
        title="Өрөө оноох"
        onClose={() => setAssigning(null)}
        onDone={() => {
          setAssigning(null);
          data.reload();
        }}
      />
    </Screen>
  );
}
