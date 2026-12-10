import { createRouter, createWebHistory } from 'vue-router'
import TaskChoiceView from '../views/TaskChoiceView.vue'

const routes = [
  {
    path: '/',
    name: 'Home',
    component: () => import('../views/HomeView.vue'),
  },
  {
    path: '/login',
    name: 'Login',
    component: () => import('../views/LoginView.vue'),
  },
  {
    path: '/register',
    name: 'Register',
    component: () => import('../views/RegisterView.vue'),
  },
  {
    path: '/upload',
    name: 'Upload',
    component: () => import('../views/UploadView.vue'),
  },
  {
    path: '/tasks',
    name: 'Tasks',
    component: () => import('../views/TasksView.vue'),
  },
  {
    path: '/answer-upload',
    name: 'AnswerUpload',
    component: () => import('../views/AnswerUploadView.vue'),
  },
  {
    path: '/answer',
    name: 'Answer',
    component: () => import('../views/AnswerView.vue'),
  },
  {
    path: '/explanation',
    name: 'QuestionExplanation',
    component: () => import('../views/QuestionExplanationView.vue'),
  },
  {
    path: '/task-choice',
    name: 'TaskChoice',
    component: TaskChoiceView,
  },
  {
    path: '/blind-box',
    name: 'BlindBox',
    component: () => import('../views/BlindBoxView.vue'),
  },
  {
    path: '/progress',
    name: 'Progress',
    component: () => import('../views/ProgressView.vue'),
  },
  {
    path: '/riwayat',
    name: 'Riwayat',
    component: () => import('../views/HistoryView.vue'),
  },
  {
    path: '/premium',
    name: 'Premium',
    component: () => import('../views/PremiumView.vue'),
  },
  {
    path: '/profile',
    name: 'OwnProfile',
    component: () => import('../views/ProfileView.vue'),
  },
  {
    path: '/profile/:id',
    name: 'PublicProfile',
    component: () => import('../views/ProfileView.vue'),
  },
  {
    path: '/history',
    redirect: '/riwayat',
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (to.hash) {
      return { el: to.hash, behavior: 'smooth' }
    }
    if (savedPosition) {
      return savedPosition
    }
    return { top: 0 }
  },
})

export const PROTECTED_ROUTES = [
  '/upload',
  '/tasks',
  '/answer-upload',
  '/answer',
  '/explanation',
  '/task-choice',
  '/blind-box',
  '/progress',
  '/riwayat',
  '/profile',
]

router.beforeEach((to) => {
  const hasUser = Boolean(localStorage.getItem('equestUser'))
  const hasToken = Boolean(localStorage.getItem('equestToken'))
  const isLoggedIn = hasUser && hasToken
  const hadLegacyUserOnly = hasUser && !hasToken

  if (hadLegacyUserOnly) {
    // Hapus hanya penanda sesi lama tanpa menyentuh progres akun
    localStorage.removeItem('equestUser')
  }

  if (PROTECTED_ROUTES.includes(to.path) && !isLoggedIn) {
    return hadLegacyUserOnly ? '/login?reason=legacy_session' : '/login'
  }

  if ((to.path === '/login' || to.path === '/register') && isLoggedIn) {
    return '/'
  }
})

export default router
