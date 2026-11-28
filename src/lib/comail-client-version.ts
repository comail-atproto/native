import Constants from 'expo-constants';

const build = Constants.platform?.ios?.buildNumber ?? Constants.platform?.android?.versionCode ?? 'dev';
export const COMAIL_CLIENT_VERSION = `${Constants.expoConfig?.version ?? '0.0.0'}(${build})+${Constants.expoConfig?.extra?.commit ?? 'dev'}`;
export const COMAIL_UPDATE_REQUIRED_MESSAGE = 'Update Comail to access your PDS mailbox.';
