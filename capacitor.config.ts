import type { CapacitorConfig } from '@capacitor/cli';

const baseApiUrl = process.env.VITE_API_BASE_URL || '';

const config: CapacitorConfig = {
  appId: 'com.simplyoliveapps.beacon',
  appName: 'Beacon',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
//   capacitor never got over https issues. eery update is now an apk update.
//   plugins: {
//     extConfig: {},
//     CapacitorUpdater: {
//       updateUrl: baseApiUrl + '/updates/check',
//       httpsOnly: !baseApiUrl.includes(':5001'),
// 	  publicKey: '-----BEGIN RSA PUBLIC KEY-----\nMIIBCgKCAQEApF5EtNFxp6S4KClg8DpthTNn/YkvgcsYhlW5iThlxrUCngE67ayx\nRZ3hfMbr08GtPjv9wYqTs4aVkPBwvnyZ7JzM2OIhYuWnUeYTCG5tR6wtH+2n65NR\nfTJOxfeF9saG/Lqh8OHk5qB+AlsvMm95KkaIqvgmCtBY0Hmtt45gGO75+guc72W+\nQObOEA61r8i+3fP9HFxrrhxeUv3jcDvlRiiD2ISD8NTsztEc3/Hi21S2qKM86jWf\nLTlFA9isLaqAltrlkT+hOvnpzjhjpxLHRoSrsEs+B2Pce9SKCDdjtFGpi5t0mDD4\nUMN+gL9tnDuCR8bMb86NoYAmgx2KNcZ8SQIDAQAB\n-----END RSA PUBLIC KEY-----\n',
// 	  autoUpdate: 'onLaunch',
// 	}
//   }
};

export default config;
