/**
 * 审计工作台路由（/auditor 区间）——本文件仅管辖审计应用，与其他角色完全独立。
 * 组件全部懒加载：用户进入审计工作台时才下载对应代码，其余角色（含管理后台）代码不会加载。
 */

export default {
  path: '/auditor',
  meta: { role: 'auditor' },
  component: () => import('./AuditorShell.vue'),
  children: [
    { path: '', component: () => import('./pages/AuditorHome.vue'), meta: { title: '审计工作台' } },
    { path: 'intake-audit', component: () => import('./pages/AuditorIntakePage.vue'), meta: { title: '入库审计' } },
    { path: 'logs', component: () => import('./pages/AuditorLogsPage.vue'), meta: { title: '审计日志' } },
    { path: 'account', component: () => import('@/gateway/AccountPage.vue'), meta: { title: '我的' } },
  ],
}
