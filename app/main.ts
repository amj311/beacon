import PrimeVue from 'primevue/config';
import Aura from '@primeuix/themes/aura';
import { Capacitor } from '@capacitor/core';
import 'primeicons/primeicons.css'
import 'primeflex/primeflex.css'
import './assets/main.scss'


import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router/router'
import { AuthService } from './services/authService'

document.documentElement.classList.toggle('platform-android', Capacitor.getPlatform() === 'android');


import ConfirmationService from 'primevue/confirmationservice';
import Tooltip from 'primevue/tooltip';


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

import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { deviceLog } from '@core/utils/miscUtils';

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
