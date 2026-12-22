import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.saladeleitura.app',
  appName: 'Sala de Leitura',
  webDir: 'dist',
  backgroundColor: '#0f1115',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0f1115',
    allowMixedContent: false,
  },
};

export default config;
