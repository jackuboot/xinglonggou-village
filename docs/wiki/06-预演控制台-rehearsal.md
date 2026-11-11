# 06 · 预演控制台（rehearsal/）

> 职责范围：`rehearsal/five-role-loop/`、`rehearsal/live-console/`。

## 定位与边界

`rehearsal/` 是设计阶段的端到端预演工程，**不是第三套生产系统**，与 `web/`、`dashboard/` 并列存放但不参与生产部署。

- 目的：用一件蔬菜货物走完「提交 → AI 审核 → 入库上架 → 消费者下单 → AI 派单 → 审计留痕」，验证角色边界、AI 建议、预警规则、事件队列和 CloudBase 部署是否成立；
- 固定五角色演示身份（farmer / keeper / consumer / auditor / admin），未接登录；
- 本地与云端都能跑；云端地址为 `…tcloudbaseapp.com/live/`，API 走云函数 `live-console-api` 的 HTTP 访问服务；
- 数据与规则均为演示数据，不代表真实村务或生产 SLA。

与生产子项目的关系：`live-console` 的本地服务直接复用 `five-role-loop` 的 TypeScript 应用层；云端 `cloudfunctions/live-console-api/` 是同一套业务规则的独立 JS 移植。两边没有共享构建产物，改动状态机或规则阈值时必须同步修改。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `five-role-loop/src/domain/types.ts` | 领域类型（Produce / Batch / Booking / Alert / AuditEvent / Keeper）、`TOOL_ROLES` 工具权限表、`TOOL_INPUTS` zod 输入契约 |
| `five-role-loop/src/application/role-gateway.ts` | `createRoleGateway().invoke(actor, tool, input)`：角色校验、村庄范围（ABAC）、输入校验、审计写入 |
| `five-role-loop/src/application/active-agents.ts` | 主动 Agent：`runAlertSentinel`（预警扫描）、`runDispatcher`（派单建议） |
| `five-role-loop/src/application/alert-rules.ts` | 规则包 `ALERT_RULE_PACK` 与通用评估器 `evaluateAlerts` |
| `five-role-loop/src/application/assistant.ts` | 规则兜底的审核建议 |
| `five-role-loop/src/adapters/in-memory.ts` | 内存存储适配器，供本地服务与测试使用 |
| `five-role-loop/tests/` | 五角色闭环 + 主动 Agent 测试 |
| `live-console/server.ts` | 本地 Express 服务（默认 `127.0.0.1:4310`）：JSON 持久化 `data/state.json`、SSE `/events`、API 路由 |
| `live-console/deepseek.ts` | 本地 DeepSeek 适配器（OpenAI 兼容 `/chat/completions`） |
| `live-console/public/` | 无框架单页 UI：`index.html`、`app.js`、`styles.css`、`config.js` |
| `live-console/cloudfunctions/live-console-api/index.js` | 云函数入口：HTTP 路径/`action` 参数 → 统一 `handle`，CORS 与状态码 |
| `live-console/cloudfunctions/live-console-api/domain.js` | 云端业务动作、审计、预警扫描、固定演示身份 |
| `live-console/cloudfunctions/live-console-api/store.js` | PostgreSQL 存取与事件队列 |
| `live-console/cloudfunctions/live-console-api/alert-rules.js` | 与服务端同 ID/阈值的 JS 规则包 |
| `live-console/shared/stations.json` | 8 个窗口的机器可读 manifest（accepts/requires/rejects/next/SLA/auth） |
| `five-role-loop/src/application/station-contract.ts` | 窗口受理纯函数：一次性校验全部缺口、证据引用、回执 |
| `five-role-loop/src/application/evidence-bundle.ts` | 证据评分（五维加权）、规范化 JSON、HMAC 签名/验签 |
| `live-console/cloudfunctions/live-console-api/station-contract.js` | 同一受理语义的云端 JS 移植 |
| `live-console/cloudfunctions/live-console-api/evidence-bundle.js` | 同一评分/签名语义的云端 JS 移植 |
| `live-console/scripts/` | 冒烟、AI 场景矩阵、云端种子、静态托管构建、DeepSeek 连通性检查 |

## 业务动作

本地 API 与云端 `action` 一一对应：

| 动作 | 角色 | 结果 |
| --- | --- | --- |
| `farmer.submit` / `produce.submit` | 农户 | 创建货物，状态 `submitted`，写 `produce.submitted` 审计 |
| `keeper.review-ai` / `review.suggest` | 入库员 | 调 DeepSeek 或规则兜底，只写 `review.suggested` 审计，**不改货物状态** |
| `keeper.review` / `produce.review` | 入库员 | 人工拍板：`approve → active`，`reject → rejected` |
| `keeper.batch` / `batch.create` | 入库员 | 为已生效货物创建上架批次；同一货物幂等，重复调用返回已有批次 |
| `consumer.trace` / `trace.query` | 消费者 | 按批次返回货物档案、批次与溯源码 |
| `consumer.buy` / `booking.create` | 消费者 | 创建预约，状态 `booked` |
| `keeper.dispatch-ai` / `dispatch.suggest` | 入库员 | 建议本村入库员承接，输出置信度与理由；仅写审计 |
| `keeper.assign` / `dispatch.assign` | 入库员 | 校验村庄后写入 `assignedTo` |
| `admin.scan` / `alert.scan` | 管理员 | 按规则包评估预警，可传 `asOf` 做时间回放 |
| `station.requirements` / `GET /api/stations/{id}/requirements` | 窗口 | 返回受理条件、材料、拒收码、SLA 与下一站 |
| `station.submit` / `POST /api/stations/{id}/submissions` | 窗口 | 受理返回 `receiptId`/SLA；拒收一次性返回 `missing[]`/`next[]`；`idempotencyKey` 幂等 |
| `GET/POST /api/evidence`、`POST /api/evidence/revoke` | 入库员 / 审计员 | 证据引用列表、添加、撤销；快照返回 `evidence` 与 `stationAttempts` |
| `evidence.bundle` / `GET /api/produces/{id}/evidence-bundle` | 窗口 / 审计员 | 生成带覆盖度评分与 HMAC 签名的证据包 |
| `evidence.verify` / `POST /api/evidence/verify` | 审计员 | 校验证据包签名，篡改即失败 |
| `auditor.ack` / `alert.ack` | 审计员 | 确认预警；已 `resolved` 的预警拒绝再次确认 |
| `worker.drain` | 管理员 | 消费事件队列 |
| `reset` | — | 清空业务数据与队列，保留入库员种子 |

## 两种运行形态

| | 本地 | 云端 |
| --- | --- | --- |
| 服务 | `tsx server.ts`（Express） | 云函数 `live-console-api` + HTTP 访问服务 `/api` |
| 业务实现 | 直接复用 `five-role-loop` TS 应用层 | `domain.js` / `alert-rules.js` 独立 JS 移植 |
| 存储 | `data/state.json` | PostgreSQL `lc_entities` / `lc_events` |
| 推送 | SSE `/events` | 前端每 1.5 秒轮询（HTTP 访问服务不适合长连接） |
| 部署 | 本机 | 静态托管 `/live/` + 云函数；超时需 ≥60 秒 |

云函数按 `path` 映射动作（`/farmer/submit`、`/keeper/review` 等），也支持 `tcb fn invoke` 传 `{ "action": "..." }`。`GET /state` 返回原始快照，其余接口返回 `{ ok, data }` 或 `{ ok: false, error }`。

## 数据与事件队列

- `lc_entities(kind, id, data jsonb, updated_at)`：按 `(kind,id)` 存 produce / batch / booking / alert / audit / keeper；
- `lc_events(id, topic, payload, status, attempts, created_at, processed_at, last_error)`：状态 `pending → processing → done/failed`；
- 至少一次投递：消费者把审计主键写成 `audit-<eventId>`，重复消费不会产生重复审计；
- 失败重试：`attempts` 达到 5 次转 `failed`；`processing` 超过 2 分钟且未达上限会回收为 `pending`；
- 动作完成后内联消费（每次最多 20 条），管理员也可手动触发 `worker.drain`；
- `reset` 清空业务表与队列后重新写入两名入库员种子。

这是预演用的 PostgreSQL outbox/queue，**不是 CKafka/TDMQ 等独立 broker**；接口语义对齐，后续可替换。

## 预警规则包

规则包版本 `2026-10-19.1`，三组规则：

| 规则 | 对象 | 观察期 / 升级 | 责任角色 |
| --- | --- | --- | --- |
| `review.stale` | 待审核货物 | 2 小时提醒 / 8 小时升级 | 入库员 |
| `listing.no_booking` | 已上架批次 | 24 小时提醒 / 72 小时升级 | 入库员 |
| `dispatch.unassigned` | 已下单预约 | 1 小时提醒 / 4 小时升级 | 入库员 |

生命周期：`open → acknowledged → resolved`。达到升级阈值时已确认的预警会重新打开；条件消失（如批次产生订单）自动 `resolved` 并写审计。去重键为 `type:targetId`，因此同一对象不会重复生成同类预警。

扫描可传 `asOf` 做时间回放，不修改系统时间；审计记录 `alert.scanned / raised / escalated / resolved / acknowledged`，带规则版本与 `asOf`。阈值是预演默认值，正式版应接村规与政策配置，目前尚未实现 `strategyRefs`（规则到战略目标的引用）。

## DeepSeek 审核建议

- 通过 OpenAI 兼容接口调用，模型默认 `deepseek-chat`；环境变量为 `DEEPSEEK_API_KEY`、可选 `DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`；
- 返回 `{ recommendation, confidence, summary, approveReasons, rejectReasons, source, model, requiresHumanDecision }`；
- 未配置密钥、超时、HTTP 错误或输出不合法时明确回退规则，界面显示“规则兜底”，不伪装成模型结果；
- AI 只写 `review.suggested` 审计，不改变货物状态；人工点通过/驳回后才生效；
- 界面只主推置信度更高的结论，反方理由折叠为“反方参考”，避免把正反双方摆成等权选项；
- `npm run test:ai` 的四场景矩阵（正常通过、超量驳回、品类不符驳回、未来日期驳回）在本地与云端均 4/4 命中。

## UI 结构

单页无框架，按货物组织：

- 顶部：货物阶段统计（全部 / 待审核 / 待质检 / 待上架 / 待下单 / 已下单 / 已派单 / 已驳回）；
- 左侧：货物清单，显示货物码、当前阶段和下一步动作；可展开新增货物表单；
- 右侧：选中货物的六段旅程「提交 → AI 审核 → 入库 → 上架 → 下单 → 履约/审计」，每段展示沿路生成的数据（货物档案、审核建议、入库单、批次、溯源码、订单、审计）；
- 运维区：预警列表（业务对象标题、中文类型/严重度、建议动作）、扫描时间选择、规则面板、队列与存储状态；
- 底部：全局事件流，展示业务动作、AI 建议和审计留痕；
- 货物自治层：世界地图（提交港、审核站、质检/维修站、入库站、上架站、交易港、履约站、审计灯塔）、自检异常、改道说明与自治日志。

## 货物自治层（模拟）

`public/app.js` 中 `anomalyFlags` 根据数量、采收日期、品类（正则占位）与 AI 驳回建议标记异常；`cargoPosition` 决定当前站、下一站与状态；`renderWorldMap` / `autonomyLog` 负责可视化。异常货物改道质检/维修站等待人工拍板，正常货物走审核站。

这是 **UI 层决策器**，不是分布式货物 Agent：没有站点能力注册、服务请求/受理协议、事件队列中的路由重规划。后端化是已知缺口。

## 部署与验证

```bash
cd rehearsal/live-console
npm run dev              # 本地 4310
npm run smoke:local      # 本地全流程
npm run test:ai          # 真实模型四场景
npm run seed:demo        # 云端演示数据

tcb fn deploy live-console-api --force --yes
tcb service create -p api -f live-console-api
npm run build:hosting
MSYS_NO_PATHCONV=1 tcb hosting deploy hosting /live
npm run smoke:cloud
```

`build:hosting` 把 `public/` 复制到 `hosting/` 并写入 `window.LC_API_BASE`；Git Bash 下部署静态托管必须加 `MSYS_NO_PATHCONV=1`，否则 `/live` 会被改写成 Windows 路径。验证细节见 `rehearsal/live-console/VERIFICATION.md`。

## 窗口 manifest（2026-11-03.1）

- 权威文件：`rehearsal/live-console/shared/stations.json`；云端函数目录保留副本，改动后运行 `npm run sync:stations`；
- 8 个窗口声明 `accepts / requires / optional / rejects / next / slaHours / auth / sideEffects / humanGate / branch / monitor`；
- 本地 `GET /api/stations`、`GET /api/stations/{id}/requirements`；云端 `action=stations` 与 `action=station.requirements`（已部署）；
- `snapshot()` 返回 `stations` 与 `stationManifestVersion`；UI 从快照读取，世界地图标题显示“受理 / 需要 / 下一步”；
- `POST /api/stations/{id}/submissions`（云端 `action=station.submit`）：受理返回 `receiptId`/SLA/下一站；拒收一次性返回 `missing[]`/`next[]`，支持 `idempotencyKey`；
- 证据包：`state.evidence` 存证据引用，`state.stationAttempts` 存受理历史；UI 可添加、撤销证据，并按窗口显示材料满足度与最近 8 次受理记录；
- 证据包 UI 已支持列出/添加/撤销证据、受理历史、覆盖度评分与 HMAC 签名导出/验签；本地 `.env` 与云端使用同一真实签名密钥（keyId `cloud-20261103`，`demoKey: false`）；签发方互认、自动核验未实现。

## 当前边界与缺口

- 无登录、无真实用户授权；五个角色是固定演示身份，`reset` 接口公开；
- 窗口契约完成了 manifest 与本地提交：8 个窗口的受理条件已在本地快照与 UI 生效；`POST submissions` 返回回执或 `missing[]/next[]`，本地 UI 已有受理面板；云端函数已部署并验证，返回 `stations`/`stationManifestVersion`，提交、证据包、评分与签名接口均可用；签发方互认与自动核验未实现；
- 云端用轮询而非 SSE；
- PostgreSQL 事务表承担队列，没有独立 broker 与常驻消费者进程；
- 预警规则是确定性规则，AI 只参与审核建议，不参与告警触发；
- 规则阈值未接战略/村规配置，未实现 `strategyRefs`；
- 品类异常判断是 UI 正则占位，后端尚无品类白名单/蔬菜本体校验；
- 审计证据链的 schema、证据覆盖度评分与评测中心尚未实现，仅有设计文档；
- 个人版 CloudBase 环境不支持 Cloud Run 容器部署，因此采用云函数 + HTTP 访问服务 + 静态托管。

## 同步记录

- 2026-10-27 初始生成，基于 commit 1e011dc。
