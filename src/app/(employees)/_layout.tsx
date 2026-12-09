import { Stack } from 'expo-router';

/** Ажилтан табын эхний дэлгэц = жагсаалт (бусад: unassigned, contractors, movements, employee/[id]). */
export const unstable_settings = { initialRouteName: 'employees' };

export default function GroupLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
