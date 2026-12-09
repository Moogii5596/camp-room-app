/** Ажилтны маягт (нэмэх / засах, PRD §6 #4): ID (сонголттой), овог, нэр, албан тушаал, утас, хэлтэс, ээлж. */
import { StyleSheet, View } from 'react-native';

import { useSettings } from '@/api';
import { ThemedText } from '@/components/themed-text';
import { Chip } from '@/components/ui/chip';
import { TextField } from '@/components/ui/text-field';
import type { EmployeeDto } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';

export interface EmployeeForm {
  emp_code: string;
  surname: string;
  name: string;
  job_position: string;
  shift_code: string;
  phone: string;
  department: string;
}

export const EMPTY_EMPLOYEE_FORM: EmployeeForm = { emp_code: '', surname: '', name: '', job_position: '', shift_code: '', phone: '', department: '' };

export function formFromEmployee(e: EmployeeDto): EmployeeForm {
  return {
    emp_code: e.emp_code ?? '',
    surname: e.surname,
    name: e.name,
    job_position: e.job_position ?? '',
    shift_code: e.shift_code ?? '',
    phone: e.phone ?? '',
    department: e.department ?? '',
  };
}

/** Хоосон мөрийг null болгосон утгууд (API body). */
export function formValues(f: EmployeeForm) {
  const n = (v: string) => v.trim() || null;
  return {
    emp_code: n(f.emp_code),
    surname: f.surname.trim(),
    name: f.name.trim(),
    job_position: n(f.job_position),
    shift_code: f.shift_code || null,
    phone: n(f.phone),
    department: n(f.department),
  };
}

export function EmployeeFormFields({ form, onChange, nameError }: { form: EmployeeForm; onChange: (f: EmployeeForm) => void; nameError?: string | null }) {
  const { settings } = useSettings();
  const set = (k: keyof EmployeeForm) => (v: string) => onChange({ ...form, [k]: v });
  return (
    <>
      <TextField label="ID (сонголттой)" accessibilityLabel="ID (сонголттой)" value={form.emp_code} onChangeText={set('emp_code')} inputMode="numeric" autoCorrect={false} hint="ID-гүй бол хоосон үлдээнэ (дараа нь нэмж болно)." />
      <TextField label="Овог" accessibilityLabel="Овог" value={form.surname} onChangeText={set('surname')} />
      <TextField label="Нэр *" accessibilityLabel="Нэр" value={form.name} onChangeText={set('name')} error={nameError} />
      <TextField label="Албан тушаал" accessibilityLabel="Албан тушаал" value={form.job_position} onChangeText={set('job_position')} />
      <TextField label="Утас" accessibilityLabel="Утас" value={form.phone} onChangeText={set('phone')} inputMode="tel" />
      <TextField label="Хэлтэс / компани" accessibilityLabel="Хэлтэс / компани" value={form.department} onChangeText={set('department')} />
      <ThemedText type="small" themeColor="textSecondary">
        Ээлж / ангилал
      </ThemedText>
      <View style={styles.chips}>
        <Chip label="Ээлжгүй" selected={!form.shift_code} onPress={() => onChange({ ...form, shift_code: '' })} />
        {(settings?.shift_codes ?? [])
          .filter((s) => s.active || s.code === form.shift_code)
          .map((s) => (
            <Chip key={s.code} label={s.code} selected={form.shift_code === s.code} onPress={() => onChange({ ...form, shift_code: s.code })} />
          ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
