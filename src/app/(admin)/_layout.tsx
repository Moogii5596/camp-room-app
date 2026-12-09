import { Stack } from 'expo-router';

/** «Бусад» табын эхний дэлгэц = цэс (more); дэд: import, history, settings. */
export const unstable_settings = { initialRouteName: 'more' };

export default function GroupLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
