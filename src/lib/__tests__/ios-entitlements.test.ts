import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);

it('generates Comail iOS with one Expo scene and no APNs capability', () => {
  const config = JSON.parse(execFileSync(process.execPath, [
    require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json',
  ], {
    encoding: 'utf8',
    env: { ...process.env, EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
    timeout: 15_000,
  }));

  const { entitlements, infoPlist } = config._internal.modResults.ios;
  expect(entitlements).not.toHaveProperty('aps-environment');
  expect(infoPlist.UIApplicationSceneManifest).toMatchObject({
    UIApplicationSupportsMultipleScenes: false,
    UISceneConfigurations: {
      UIWindowSceneSessionRoleApplication: [{ UISceneDelegateClassName: 'EXExpoAppSceneDelegate' }],
    },
  });
}, 20_000);
