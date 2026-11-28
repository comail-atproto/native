import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import SettingsScreen from '../screens/SettingsScreen';
import type { SettingsTabId } from '../lib/settings-search';

type SettingsStack = {
  SettingsHome: undefined;
  SettingsPage: { tab: SettingsTabId; highlight?: string };
};
const Stack = createNativeStackNavigator<SettingsStack>();

export default function SettingsNavigator({ onLogout }: { onLogout?: () => void }) {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, gestureEnabled: true }}>
      <Stack.Screen name="SettingsHome">
        {({ navigation }) => <SettingsScreen onLogout={onLogout}
          onTabSelect={(tab, highlight) => navigation.push('SettingsPage', { tab, ...(highlight ? { highlight } : {}) })} />}
      </Stack.Screen>
      <Stack.Screen name="SettingsPage">
        {({ navigation, route }) => <SettingsScreen onLogout={onLogout}
          initialTab={route.params.tab} initialHighlight={route.params.highlight}
          onBack={() => navigation.goBack()}
          onTabSelect={(tab, highlight) => navigation.push('SettingsPage', { tab, ...(highlight ? { highlight } : {}) })} />}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
