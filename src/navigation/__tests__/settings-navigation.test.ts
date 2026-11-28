import React, { type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
vi.mock('@react-navigation/native-stack', () => ({ createNativeStackNavigator: () => ({ Navigator: 'Navigator', Screen: 'Screen' }) }));
vi.mock('../../screens/SettingsScreen', () => ({ default: 'SettingsScreen' }));
import SettingsNavigator from '../SettingsNavigator';

it('pushes settings pages and pops to the prior page through native navigation', () => {
  const stack = SettingsNavigator({ onLogout: vi.fn() });
  expect(stack.props.screenOptions).toMatchObject({ headerShown: false, gestureEnabled: true });
  const screens = React.Children.toArray(stack.props.children) as ReactElement<{ name: string; children: (props: unknown) => ReactElement<any> }>[];
  const navigation = { push: vi.fn(), goBack: vi.fn() };
  const home = screens.find(s => s.props.name === 'SettingsHome')!.props.children({ navigation });
  home.props.onTabSelect('appearance');
  expect(navigation.push).toHaveBeenCalledWith('SettingsPage', { tab: 'appearance' });
  const page = screens.find(s => s.props.name === 'SettingsPage')!.props.children({ navigation, route: { params: { tab: 'appearance' } } });
  expect(page.props.initialTab).toBe('appearance');
  page.props.onTabSelect('themes');
  expect(navigation.push).toHaveBeenLastCalledWith('SettingsPage', { tab: 'themes' });
  page.props.onBack();
  expect(navigation.goBack).toHaveBeenCalledOnce();
});
