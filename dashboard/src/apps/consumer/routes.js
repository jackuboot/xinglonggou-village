/**
 * 消费者工作台路由（/consumer 区间）——本文件仅管辖消费者应用，与其他角色完全独立。
 * 组件全部懒加载：用户进入消费者工作台时才下载对应代码，其余角色（含管理后台）代码不会加载。
 */

export default {
  path: '/consumer',
  meta: { role: 'consumer' },
  component: () => import('./ConsumerShell.vue'),
  children: [
    { path: '', component: () => import('./pages/ConsumerHome.vue'), meta: { title: '逛村货' } },
    { path: 'product/:batchId', component: () => import('./pages/ConsumerProductPage.vue'), meta: { title: '村货详情' } },
    { path: 'orders', component: () => import('./pages/ConsumerOrdersPage.vue'), meta: { title: '我的预约' } },
    { path: 'track', component: () => import('./pages/ConsumerTrackPage.vue'), meta: { title: '服务跟踪' } },
    { path: 'account', component: () => import('@/gateway/AccountPage.vue'), meta: { title: '我的' } },
  ],
}
