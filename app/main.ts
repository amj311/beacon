import PrimeVue from 'primevue/config';
import Aura from '@primeuix/themes/aura';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import 'primeicons/primeicons.css'
import 'primeflex/primeflex.css'
import './assets/main.scss'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ConfirmationService from 'primevue/confirmationservice';
import Tooltip from 'primevue/tooltip';

import App from './App.vue'
import router from './router/router'
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { deviceLog } from '@core/utils/miscUtils';

document.documentElement.classList.toggle('platform-android', Capacitor.getPlatform() === 'android');

// Handle URLs that launch the app (cold start or warm start via Universal Links / custom scheme)
CapacitorApp.addListener('appUrlOpen', ({ url }) => {
  console.log('App opened with:', url);
  try {
    const parsed = new URL(url);
    const shareLinkId = parsed.searchParams.get('shareLinkId');
    if (shareLinkId) {
      void router.replace({ name: 'selectedShare', params: { share_id: shareLinkId } });
    }
  } catch {
    // URL parsing failed — ignore and let the app load normally
    console.warn('Failed to parse incoming URL:', url);
  }
});

const app = createApp(App)

app.use(PrimeVue, {
	// Default theme configuration
	theme: {
		preset: Aura,
		options: {
			prefix: 'p',
			darkModeSelector: '.nothing-ever', // always dark mode
			cssLayer: false,
			ripple: true,
		}
	}
});

CapacitorUpdater.addListener('downloadFailed', (event) => {
  deviceLog('Updater download failed:', event);
});
// Call at startup, before mounting the app or making network requests.
void CapacitorUpdater.notifyAppReady();

app.use(createPinia());
app.use(router);
app.use(ConfirmationService);
app.directive('tooltip', Tooltip);

app.mount('#app');
