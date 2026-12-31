import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: '{{APP_ID}}',
  appName: '{{APP_NAME}}',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0b0f19',
  },
};

export default config;
