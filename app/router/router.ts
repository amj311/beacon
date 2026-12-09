import { createRouter, createWebHistory } from 'vue-router'
import MapView from '../views/MapView.vue'
import HomeView from '@/views/HomeView.vue'
import SelectedView from '@/views/SelectedView.vue'
import GeofenceView from '@/views/GeofenceView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('../components/LoginForm.vue')
    },
	{
      path: '',
      name: 'home',
      component: HomeView,
    },
	{
      path: '/select/:share_id',
      name: 'selectedShare',
      component: SelectedView,
    },
	{
      path: '/fence',
      name: 'fence',
      component: GeofenceView,
    },
  ]
})

export default router
