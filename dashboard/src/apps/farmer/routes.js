/**
 * 农户工作台路由（/farmer 区间）——本文件仅管辖农户应用，与其他角色完全独立。
 * 组件全部懒加载：用户进入农户工作台时才下载对应代码，其余角色（含管理后台）代码不会加载。
 */

export default {
  path: '/farmer',
  meta: { role: 'farmer' },
  component: () => import('./FarmerShell.vue'),
  children: [
    { path: '', component: () => import('./pages/FarmerHome.vue'), meta: { title: '我的生产' } },
    { path: 'products', component: () => import('./pages/FarmerProductsPage.vue'), meta: { title: '我的农产' } },
    { path: 'services', component: () => import('./pages/FarmerServicesPage.vue'), meta: { title: '我的服务' } },
    { path: 'account', component: () => import('@/gateway/AccountPage.vue'), meta: { title: '我的' } },
  ],
}
