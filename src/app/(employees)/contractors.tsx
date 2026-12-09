/**
 * Туслан гүйцэтгэгч (PRD §6 #7): W, S — компаниар бүлэглэсэн, өрөөнүүдтэй (GET /api/contractors?date).
 * Ажилтан дээр дарвал дэлгэрэнгүй; компани / хүн бүрээр «Ирсэн» / «Явсан» → хөдөлгөөний дэлгэц.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApi } from '@/api';
import { AsyncView } from '@/components/feedback';
import { DateBar } from '@/components/date-bar';
import { EmployeeRow } from '@/components/employees/employee-row';
import { EmployeeSegments, goEmployee, goMovements } from '@/components/employees/nav';
import { ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Spacing } from '@/constants/theme';

export default function ContractorsScreen() {
  const [date, setDate] = useState(ubToday());
  const data = useApi('GET /api/contractors', { query: { date } });

  return (
    <Screen title="Туслан гүйцэтгэгч" subtitle="W, S — компаниар" scroll>
      <EmployeeSegments />
      <DateBar value={date} onChange={setDate} />
      <AsyncView
        state={data}
        isEmpty={(d) => d.companies.length === 0}
        empty={{ title: 'Туслан гүйцэтгэгч алга', hint: 'W, S ангиллын ажилтан бүртгэгдээгүй байна.' }}>
        {(d) => (
          <>
            {d.companies.map((c) => {
              const ids = c.employees.map((e) => e.id);
              const withRoom = c.employees.filter((e) => e.current_room_no).length;
              return (
                <Card key={c.company} style={styles.company}>
                  <View style={styles.head}>
                    <View style={{ flex: 1 }}>
                      <ThemedText type="smallBold" style={styles.title}>
                        {c.company}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {c.employees.length} хүн · өрөөтэй {withRoom}
                        {c.rooms.length ? ` · Өрөө: ${c.rooms.join(', ')}` : ' · Өрөөгүй'}
                      </ThemedText>
                    </View>
                  </View>
                  <View style={styles.actions}>
                    <Button small title="Бүгд ирсэн" onPress={() => goMovements(ids, 'in', date)} />
                    <Button small variant="secondary" title="Бүгд явсан" onPress={() => goMovements(ids, 'out', date)} />
                  </View>
                  {c.employees.map((e) => (
                    <EmployeeRow
                      key={e.id}
                      employee={e}
                      onPress={() => goEmployee(e.id)}
                      right={
                        <View style={styles.right}>
                          <ThemedText type="smallBold" themeColor={e.current_room_no ? 'tint' : 'warning'}>
                            {e.current_room_no ?? 'Өрөөгүй'}
                          </ThemedText>
                          <View style={styles.mini}>
                            <Button small variant="ghost" title="Ирсэн" onPress={() => goMovements([e.id], 'in', date)} />
                            <Button small variant="ghost" title="Явсан" onPress={() => goMovements([e.id], 'out', date)} />
                          </View>
                        </View>
                      }
                    />
                  ))}
                </Card>
              );
            })}
          </>
        )}
      </AsyncView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  company: { gap: Spacing.two },
  head: { flexDirection: 'row', alignItems: 'center' },
  title: { fontSize: 16 },
  actions: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  right: { alignItems: 'flex-end' },
  mini: { flexDirection: 'row' },
});
