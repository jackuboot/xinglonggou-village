# 兴隆沟村乡村振兴平台

以「农户内容 D2C · 数字化管理」为核心的乡村振兴平台，由两个独立运行、分别部署的子项目组成。设计源与开发期检查统一维护在仓库根目录，生成资源分别打包，无跨应用运行时依赖：

| 子项目 | 定位 | 技术栈 | 在线地址 |
| --- | --- | --- | --- |
| `web/` | 官网（SEO 静态站，内容驱动：改 `content/site.json` 即上线） | 原生 HTML/CSS/JS + 自研微模板构建脚本 | [CloudBase](https://hushed-lark-d0g1cfkyfceac8151-1253692163.tcloudbaseapp.com/) · [Qoder Sites](https://xinglonggou-it8h6ik8us5.qoder.website) |
| `dashboard/` | 数字工作台（农户/入库员/消费者/审计员/管理后台五角色） | Vue 3 + vue-router(hash) + Vite + 腾讯云 CloudBase | [CloudBase `/app/`](https://hushed-lark-d0g1cfkyfceac8151-1253692163.tcloudbaseapp.com/app/) |

手机外壳预览（iPhone 6s · 375×667）：`https://hushed-lark-d0g1cfkyfceac8151-1253692163.tcloudbaseapp.com/app/preview.html`

## 业务闭环

```
农户生产(farmer) → 入库员入库/代理发布(keeper) → 消费者预约使用(consumer) → 审计员核查(auditor)
                                                      ↑ 所有登录用户默认即消费者
管理后台(admin)：用户授权与系统管理（独立于四角色闭环）
```

## 快速开始

```powershell
# 官网：零依赖，构建 + 本地预览
cd web && node scripts\build.js && node scripts\serve.cjs   # http://localhost:8080

# 工作台：安装依赖后启动开发服务器
cd dashboard && npm install && npm run dev                  # http://localhost:5173
# 手机外壳预览（iPhone 6s 375×667）：http://localhost:5173/preview.html
```

更多本地开发说明见 [GitHub Wiki · 快速开始](https://github.com/jackuboot/xinglonggou-village/wiki)。

## 设计规范与质量检查

颜色、图标、布局、响应式、交互的唯一规范见 [设计系统](design-system/MASTER.md)，可打开 [组件与颜色样本](design-system/catalog.html)，实际检查结果见 [验证记录](design-system/verification.md)。构建请保留完整仓库，两个构建入口都会执行根目录设计门禁。

```sh
npm run design:sync   # 修改 design-system/tokens.json 或 icons.json 后生成资源
npm run check        # 快照/颜色/图标/对比度门禁 + 单元测试 + 两端构建
```

不要手改生成的 tokens.css、图标清单或 dist。角色主题统一登记，但角色导航、权限和业务逻辑仍独立维护。推送与 PR 会触发设计检查；不会自动部署。

## 部署

| 子项目 | 命令 |
| --- | --- |
| 官网 | `powershell -ExecutionPolicy Bypass -File web/deploy.ps1` |
| 工作台 | `powershell -ExecutionPolicy Bypass -File dashboard/deploy.ps1` |

两个子项目部署在同一 CloudBase 环境（`hushed-lark-d0g1cfkyfceac8151`）；前置依赖与故障排查见 [docs/wiki/04-部署与环境.md](docs/wiki/04-部署与环境.md)。

## 设计预演（非生产）

[`rehearsal/live-console/`](rehearsal/live-console/README.md) 以一件货物为主线，演示「提交 → AI 审核 → 自动入库上架 → 消费者下单 → AI 派单 → 审计留痕」的货物流转，并加入世界地图、货物自检与异常改道，验证角色边界、AI 审核、PostgreSQL 事件队列与 CloudBase 部署：[在线控制台](https://hushed-lark-d0g1cfkyfceac8151-1253692163.tcloudbaseapp.com/live/)。固定演示身份，未接登录，不代表生产系统。

## 文档导航

| 位置 | 内容 | 维护方式 |
| --- | --- | --- |
| [docs/wiki/](docs/wiki/README.md) | 项目 Wiki：总览、官网、工作台、角色权限、部署、架构流程、预演控制台 | Qoder 定时任务每小时随提交自动更新 |
| [docs/architecture/](docs/architecture/flow-evidence.md) | 登录/授权流程 PlantUML 时序图、逐段代码证据、风险清单 | 场景分析时更新 |
| [docs/blueprint/](docs/blueprint/乡村智能系统蓝图-2026.md) | 2026—2028 智能系统蓝图（v0.6）：战略层与能力目标、角色化 Agent 契约、服务窗口与证据引用、事件架构、场景优先级与三阶段路线图 | 阶段评审时更新 |
| [visuals/system-map/](visuals/system-map/README.md) | 系统地图：货物流转的数据流、业务流、风控约束；可切换视图、点击节点看依据（本地打开 index.html） | 设计评审/汇报前更新 |
| [蓝图汇报 PPT（v0.6）](docs/blueprint/兴隆沟村智能系统蓝图汇报-v0.6.pptx) | 16 页汇报版：战略基线、优先级与波动、服务窗口与证据包、评分签名、架构与 90 天计划 | 汇报前更新 |
| [docs/knowledge/项目治理与路线图/](docs/knowledge/项目治理与路线图/兴隆沟村平台战略基线.md) | 战略基线、战略操作系统、阶段门禁与业务/战略门禁 | 战略评审时更新 |
| [GitHub Wiki](https://github.com/jackuboot/xinglonggou-village/wiki) | 面向新成员的上手文档：快速开始、部署指南 | 手动维护（与 docs/wiki 互补，不重复深入内容） |

> 深入架构与规则以 `docs/wiki/` 为准；`docs/wiki/` 由自动化任务维护，人工上手教程留在 GitHub Wiki。
