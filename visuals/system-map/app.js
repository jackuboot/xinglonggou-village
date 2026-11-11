/* 兴隆沟村系统地图
   数据来源：docs/blueprint v0.6、docs/knowledge 架构/规则/评测/治理、rehearsal/live-console。
   页面是设计态示意图：数量为演示种子或设计条目，不代表生产指标。 */
(() => {
  'use strict';

  const CARD_W = 176;
  const CARD_H = 72;

  const ICONS = {
    user: '<circle cx="12" cy="8" r="3.3"></circle><path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6"></path>',
    box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"></path><path d="m4 7.5 8 4.5 8-4.5M12 12v9"></path>',
    spark: '<path d="m12 3 1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3Z"></path><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"></path>',
    shield: '<path d="M12 3 4.5 6v6c0 4.4 3.1 7.6 7.5 9 4.4-1.4 7.5-4.6 7.5-9V6L12 3Z"></path><path d="m9 12 2 2 4-4"></path>',
    file: '<path d="M6 3h8l4 4v14H6z"></path><path d="M14 3v5h5M9 13h6M9 17h4"></path>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"></path><path d="m3 12 9 5 9-5M3 16l9 5 9-5"></path>',
    cart: '<circle cx="9" cy="20" r="1.4"></circle><circle cx="18" cy="20" r="1.4"></circle><path d="M3 4h2l2.4 11h10.8L21 7H6"></path>',
    truck: '<path d="M3 6h11v10H3z"></path><path d="M14 9h4l3 3v4h-7"></path><circle cx="7" cy="18" r="1.5"></circle><circle cx="18" cy="18" r="1.5"></circle>',
    users: '<circle cx="9" cy="8" r="3"></circle><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"></path><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14.5c2.4.4 4 2.3 4 5"></path>',
    radar: '<circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="4"></circle><path d="M12 12 18 6M12 4v2M20 12h-2M12 20v-2M4 12h2"></path>',
    contract: '<path d="M7 3h8l4 4v14H7z"></path><path d="M15 3v5h5M10 12h6M10 16h4"></path><path d="m10 19 1.5 1.5L15 17"></path>',
    scale: '<path d="M12 3v18M5 6h14M7 6l-3 6h6L7 6ZM17 6l-3 6h6l-3-6Z"></path><path d="M8 21h8"></path>',
    eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"></path><circle cx="12" cy="12" r="2.6"></circle>',
    inbox: '<path d="M4 4h16v16H4z"></path><path d="M4 13h5l1.5 2h3L15 13h5"></path>',
    rotate: '<path d="M4 9a8 8 0 0 1 14-3l2 2"></path><path d="M20 4v5h-5"></path><path d="M20 15a8 8 0 0 1-14 3l-2-2"></path><path d="M4 20v-5h5"></path>',
    flask: '<path d="M9 3h6M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3"></path><path d="M8 15h8"></path>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"></path><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"></path>',
    gate: '<path d="M4 21V8l8-5 8 5v13"></path><path d="M8 21v-8h8v8M12 3v5"></path>',
    alert: '<path d="M12 3 2.5 20h19L12 3Z"></path><path d="M12 9v5M12 17.5v.5"></path>'
  };

  const ROLE_LABEL = {
    node: '节点',
    relation: '关系',
    rule: '规则',
    intervention: '干预',
    monitor: '监控',
    agent: 'Agent',
    gate: '闸门'
  };

  const MODES = {
    overview: {
      title: '系统总览',
      question: '系统里有哪些角色、关系和约束？先看主链，再看红色约束边。'
    },
    data: {
      title: '数据流',
      question: '数据从哪来、被谁改写、最后变成什么？青色是数据流，紫色是证据引用。'
    },
    business: {
      title: '业务流',
      question: '谁在什么顺序做什么、经过哪些决策？绿色是业务流，人工闸门是金色。'
    },
    risk: {
      title: '风控约束',
      question: '数据在哪一步会被哪条规则拦住？红色虚线是约束，不是流动。'
    }
  };

  const NODES = [
    {
      id: 'farmer', title: '农户', sub: '提交 / 补件', role: 'node', tone: 'cyan', icon: 'user',
      x: 28, y: 28, count: '1', flows: ['data', 'business'],
      definition: '货物的起点。农户只填最小字段，后续按窗口要求补件；不要求一次交齐所有资料。',
      inputs: ['身份（演示固定 farmer-001）', '品类、数量、采收日期', '村组'],
      outputs: ['produce 档案', 'produce.submitted 审计'],
      rules: ['最小字段可提交', '未来日期 / 超量由审核窗口判断'],
      docs: [
        ['蓝图 3.2 对象模型', '../../docs/blueprint/乡村智能系统蓝图-2026.md'],
        ['需求基线 REQ-2026-009', '../../docs/knowledge/需求与沟通记录/需求基线与决策记录.md']
      ],
      gap: '未接真实登录；公开 reset 仍在。'
    },
    {
      id: 'produce', title: '货物档案', sub: '主档案 / 状态', role: 'node', tone: 'cyan', icon: 'box',
      x: 244, y: 28, count: '3', flows: ['data', 'business', 'risk'],
      definition: '一件货物的主档案，承载状态、属性和证据引用；所有窗口围绕它做受理与拒收。',
      inputs: ['农户提交', '审核结论', '批次 / 订单关联'],
      outputs: ['status: submitted / active / rejected', 'evidenceRefs', 'audit trail'],
      rules: ['状态机只允许合法跃迁', '跨村访问拒绝'],
      docs: [
        ['蓝图 3.2 对象模型', '../../docs/blueprint/乡村智能系统蓝图-2026.md'],
        ['规则设计 5.1 证据字段', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md']
      ],
      gap: '品类仍用正则占位，未接农产品词表 / 本体。'
    },
    {
      id: 'aiReview', title: 'AI 审核建议', sub: '建议 / 置信度', role: 'agent', tone: 'gold', icon: 'spark',
      x: 460, y: 28, count: '3', flows: ['data', 'business'],
      definition: '给结论、置信度和支持 / 反方理由；只写建议审计，不改变货物状态。',
      inputs: ['produce 档案', '提示词与拒绝阈值', 'DeepSeek / 规则兜底'],
      outputs: ['review.suggested 审计', 'recommendation / confidence / reasons'],
      rules: ['只建议不改状态', '密钥缺失或异常时明确规则兜底', '不编造检测结果'],
      docs: [
        ['规则设计 9.5 AI 能做什么', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['蓝图 4.2 Agent 契约卡', '../../docs/blueprint/乡村智能系统蓝图-2026.md']
      ],
      gap: '完整证据链 schema 和评分仍是简化版。'
    },
    {
      id: 'reviewGate', title: '审核闸门', sub: '人工拍板', role: 'gate', tone: 'gold', icon: 'shield',
      x: 676, y: 28, count: '1', flows: ['data', 'business', 'risk'], locked: true,
      definition: '入库员看建议、证据和风险后拍板；高风险、低置信度和价值冲突必须留在这里。',
      inputs: ['AI 建议', 'evidenceRefs', '窗口 requirements'],
      outputs: ['approve / reject 审计', '入库单或驳回 / 补件'],
      rules: ['不能只看模型置信度', '拒收一次性告知全部缺口', '窗口不裁决价值冲突'],
      docs: [
        ['接口规范 4.5 窗口契约', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md'],
        ['战略 OS 3.1.3 人在回路', '../../docs/knowledge/项目治理与路线图/战略操作系统设计.md']
      ],
      gap: '当前 UI 只有一个通过 / 驳回，没有完整证据包视图。'
    },
    {
      id: 'inbound', title: '入库单', sub: '入库 / 称重', role: 'node', tone: 'green', icon: 'file',
      x: 892, y: 28, count: '2', flows: ['data', 'business'],
      definition: '审核通过后生成的入库记录，包含仓库、重量、时间、操作人和质检提示。',
      inputs: ['review.approved', '称重 / 质检结果'],
      outputs: ['inbound 记录', 'batch 创建前置'],
      rules: ['未生效货物不能入库', '写入需幂等'],
      docs: [
        ['蓝图 3.3 业务闭环升级', '../../docs/blueprint/乡村智能系统蓝图-2026.md'],
        ['live-console 货物流转', '../../rehearsal/live-console/README.md']
      ],
      gap: '入库与批次仍由前端串联，不是后端状态机。'
    },
    {
      id: 'inspection', title: '质检 / 维修站', sub: '异常改道', role: 'intervention', tone: 'red', icon: 'flask',
      x: 244, y: 164, count: '1', flows: ['data', 'business', 'risk'], locked: true,
      definition: '处理自检异常、补件和超限货物；能办就办，办不了给下一站，不让人猜。',
      inputs: ['异常货物', '数量 / 品类 / 日期校验'],
      outputs: ['质检结论', '补件 / 驳回 / 转站'],
      rules: ['人工拍板', '证据缺失不能放行', '超限转站'],
      docs: [
        ['接口规范 4.5 窗口契约', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md'],
        ['规则设计 5.5 证据引用', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md']
      ],
      gap: '当前由 UI 的 anomalyFlags 判断，不是后端规则。'
    },
    {
      id: 'evidence', title: '证据 / 凭证', sub: '证据引用', role: 'relation', tone: 'purple', icon: 'link',
      x: 460, y: 164, count: '5', flows: ['data', 'risk'],
      definition: '材料本体存对象存储，货物只带签发方、有效期、摘要和状态；窗口按引用核验。',
      inputs: ['检测报告 / 权属 / 交易凭证', '签发方'],
      outputs: ['evidenceRefs', '核验结果', '审计'],
      rules: ['过期 / 撤销不能默认有效', '只取必要字段', '一次采集、多窗口复用'],
      docs: [
        ['数据资产 8 证据与凭证', '../../docs/knowledge/数据与知识资产/数据资产与许可登记.md'],
        ['规则设计 5.5 证据引用', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md']
      ],
      gap: '证据评分与签名导出已本地落地；签发方互认、自动核验未实现。'
    },
    {
      id: 'batch', title: '批次 / 溯源码', sub: '批次 / 追溯', role: 'node', tone: 'green', icon: 'layers',
      x: 676, y: 164, count: '2', flows: ['data', 'business', 'risk'],
      definition: '上架批次与溯源码的载体，连接货物与消费者；无订单超时会触发滞销规则。',
      inputs: ['入库单', 'productName / 定价规则'],
      outputs: ['batch 记录', 'trace code', 'booking 前置'],
      rules: ['同一货物幂等创建', 'listing.no_booking 24h / 72h'],
      docs: [
        ['规则设计 4.2 规则包', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['蓝图 5.3 事件与主题', '../../docs/blueprint/乡村智能系统蓝图-2026.md']
      ],
      gap: '批次与溯源码是演示生成，未接真实编码规范。'
    },
    {
      id: 'booking', title: '订单 / 预约', sub: '下单 / 触发', role: 'node', tone: 'green', icon: 'cart',
      x: 892, y: 164, count: '1', flows: ['data', 'business'],
      definition: '消费者预约或订单，触发派单与履约；未派单超时会告警。',
      inputs: ['batch 可售', 'consumer 下单'],
      outputs: ['booking 记录', 'dispatch 建议'],
      rules: ['幂等下单', 'dispatch.unassigned 1h / 4h'],
      docs: [
        ['规则设计 4.2 规则包', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['接口规范 booking.create', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md']
      ],
      gap: '无支付 / 库存锁定。'
    },
    {
      id: 'consumer', title: '消费者', sub: '下单 / 溯源', role: 'node', tone: 'cyan', icon: 'users',
      x: 460, y: 300, count: '1', flows: ['data', 'business'],
      definition: '订单的发起者，也是溯源查询者；只能看到公开溯源信息。',
      inputs: ['批次 / 溯源码', '下单动作'],
      outputs: ['booking', 'trace 查询审计'],
      rules: ['只能看公开溯源信息', '下单幂等'],
      docs: [
        ['蓝图 3.1 五大业务域', '../../docs/blueprint/乡村智能系统蓝图-2026.md'],
        ['接口规范 trace.query', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md']
      ],
      gap: '演示消费者是固定身份。'
    },
    {
      id: 'dispatch', title: '派单 / 履约', sub: '建议 / 写入', role: 'node', tone: 'green', icon: 'truck',
      x: 676, y: 300, count: '1', flows: ['data', 'business', 'risk'],
      definition: 'AI 建议履约人并写入预约；只能分配本村入库员，跨村拒绝。',
      inputs: ['booking', '本村入库员能力'],
      outputs: ['dispatch.suggested / assigned 审计', 'assignedTo'],
      rules: ['只能分配本村入库员', '建议需人工确认（当前自动确认是演示）'],
      docs: [
        ['规则设计 9.6 多角色 / 多地区', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['蓝图 4.5 自治等级', '../../docs/blueprint/乡村智能系统蓝图-2026.md']
      ],
      gap: '当前自动确认，生产应保留人工闸门。'
    },
    {
      id: 'audit', title: '审计灯塔', sub: '留痕 / 回放', role: 'monitor', tone: 'indigo', icon: 'eye',
      x: 892, y: 300, count: '12', flows: ['data'],
      definition: '所有业务动作、AI 建议、规则触发和人工改判都留痕；可回放、抽查、复核。',
      inputs: ['业务事件', 'AI 调用', '规则扫描'],
      outputs: ['audit_log', '回放 / 抽查', '证据链'],
      rules: ['只增不改', '幂等消费 audit-<eventId>', '含来源 / 版本 / 时间'],
      docs: [
        ['规则设计 5 证据链', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['数据资产 8 证据与凭证', '../../docs/knowledge/数据与知识资产/数据资产与许可登记.md'],
        ['live-console store.js', '../../rehearsal/live-console/cloudfunctions/live-console-api/store.js']
      ],
      gap: '证据覆盖度评分与评测中心未实现。'
    },
    {
      id: 'reject', title: '驳回 / 补件', sub: '缺口 / 下一步', role: 'intervention', tone: 'red', icon: 'rotate',
      x: 244, y: 300, count: '1', flows: ['business', 'risk'], locked: true,
      definition: '把拒收变成可执行的下一步：缺什么、去哪补、补完找谁；不是死路。',
      inputs: ['审核 / 质检拒收', 'missing[] / next[]'],
      outputs: ['补件任务', '重提', '申诉'],
      rules: ['一次性告知', '拒收码稳定', '高风险可申诉'],
      docs: [
        ['规则设计 9.10 拒收码', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['接口规范 4.5 窗口契约', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md']
      ],
      gap: '当前 UI 只显示驳回，没有补件清单和下一步。'
    },
    {
      id: 'alert', title: '预警哨兵', sub: '时间窗 / 升级', role: 'rule', tone: 'red', icon: 'alert',
      x: 244, y: 436, count: '3', flows: ['risk'], locked: true,
      definition: '按规则包评估时间窗、升级和自动解除；AI 不直接触发高风险告警。',
      inputs: ['货物 / 批次 / 订单状态', 'asOf', '规则版本'],
      outputs: ['alert.raised / escalated / resolved 审计', '待处置列表'],
      rules: ['review.stale 2h / 8h', 'listing.no_booking 24h / 72h', 'dispatch.unassigned 1h / 4h'],
      docs: [
        ['规则设计 4 规则引擎', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md'],
        ['live-console 预警规则', '../../rehearsal/live-console/README.md']
      ],
      gap: '阈值未挂 strategyRefs，规则注册表尚未实现。'
    },
    {
      id: 'contract', title: '窗口契约', sub: '受理条件 / 回执', role: 'rule', tone: 'gold', icon: 'contract',
      x: 460, y: 436, count: '8', flows: ['data', 'risk'], locked: true,
      definition: '窗口公示受理条件、材料、SLA、拒收码和下一步；窗口薄，但不能哑。',
      inputs: ['manifest 版本', '窗口能力', '证据要求'],
      outputs: ['requirements', 'submit 回执', 'missing[] / next[]'],
      rules: ['一次性告知', '窗口不裁决价值冲突', '规则变更版本化'],
      docs: [
        ['接口规范 4.5 窗口契约', '../../docs/knowledge/架构与技术选型/接口规范与业务边界.md'],
        ['蓝图 4.6 服务窗口与办事人', '../../docs/blueprint/乡村智能系统蓝图-2026.md']
      ],
      gap: 'manifest、submissions、证据评分与签名已在本地/云端生效；签发方互认与自动核验未实现。'
    },
    {
      id: 'governance', title: '规则治理', sub: '村委 / 审计', role: 'monitor', tone: 'purple', icon: 'scale',
      x: 676, y: 436, count: '1', flows: ['risk', 'data'], locked: true,
      definition: '定规则、批变更、看回放、处理申诉；AI 可以起草，但不能自批。',
      inputs: ['审计事件', '规则提案', '风险报告'],
      outputs: ['规则版本 / 审批', '复核结论', '申诉处理'],
      rules: ['AI 不能自批', '高风险双签', '规则可回放 / 回滚'],
      docs: [
        ['战略基线 6 治理与决策权', '../../docs/knowledge/项目治理与路线图/兴隆沟村平台战略基线.md'],
        ['战略 OS 3.1 裁量与问责', '../../docs/knowledge/项目治理与路线图/战略操作系统设计.md'],
        ['规则设计 9.4 变更流程', '../../docs/knowledge/架构与技术选型/预警与审计规则设计.md']
      ],
      gap: '治理角色在演示中未真正介入。'
    },
    {
      id: 'queue', title: '事件队列', sub: 'outbox 队列', role: 'monitor', tone: 'indigo', icon: 'inbox',
      x: 892, y: 436, count: '12', flows: ['data'],
      definition: 'PostgreSQL outbox：至少一次投递、失败重试、幂等审计投影；不是独立 broker。',
      inputs: ['业务动作完成后入队'],
      outputs: ['事件消费', '幂等审计投影', '失败重试 / 死信'],
      rules: ['attempts < 5 重试', 'processing 超 2 分钟回收', 'audit-<eventId> 幂等'],
      docs: [
        ['live-console 数据与队列', '../../rehearsal/live-console/README.md'],
        ['live-console store.js', '../../rehearsal/live-console/cloudfunctions/live-console-api/store.js']
      ],
      gap: '无独立 broker / 常驻消费者进程。'
    }
  ];

  const EDGES = [
    { id: 'farmer-produce', from: 'farmer', to: 'produce', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '提交档案', animate: true },
    { id: 'produce-ai', from: 'produce', to: 'aiReview', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '送审', animate: true },
    { id: 'ai-gate', from: 'aiReview', to: 'reviewGate', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '建议 + 置信度', animate: true },
    { id: 'gate-inbound', from: 'reviewGate', to: 'inbound', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '通过 → 入库单', animate: true },
    { id: 'inbound-batch', from: 'inbound', to: 'batch', fromSide: 'bottom', toSide: 'top', via: [[980, 132], [764, 132]], kinds: ['data', 'business'], label: '生成批次 / 溯源码', animate: true },
    { id: 'batch-booking', from: 'batch', to: 'booking', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '上架可售', animate: true },
    { id: 'consumer-booking', from: 'consumer', to: 'booking', fromSide: 'top', toSide: 'left', via: [[548, 252], [892, 252]], kinds: ['data', 'business'], label: '下单', animate: true },
    { id: 'booking-dispatch', from: 'booking', to: 'dispatch', fromSide: 'bottom', toSide: 'top', via: [[980, 268], [764, 268]], kinds: ['data', 'business'], label: '触发派单', animate: true },
    { id: 'dispatch-audit', from: 'dispatch', to: 'audit', fromSide: 'right', toSide: 'left', kinds: ['data', 'business'], label: '留痕', animate: true },
    { id: 'produce-evidence', from: 'produce', to: 'evidence', fromSide: 'bottom', toSide: 'top', via: [[332, 132], [548, 132]], kinds: ['data', 'evidence'], label: '关联证据', animate: true },
    { id: 'evidence-gate', from: 'evidence', to: 'reviewGate', fromSide: 'top', toSide: 'bottom', via: [[548, 120], [764, 120]], kinds: ['data', 'risk', 'evidence'], label: '核验证据', animate: true },
    { id: 'gate-inspection', from: 'reviewGate', to: 'inspection', fromSide: 'bottom', toSide: 'top', via: [[764, 128], [332, 128]], kinds: ['business', 'risk'], label: '异常改道' },
    { id: 'inspection-reject', from: 'inspection', to: 'reject', fromSide: 'bottom', toSide: 'top', kinds: ['business', 'risk'], label: '补件 / 驳回' },
    { id: 'reject-produce', from: 'reject', to: 'produce', fromSide: 'left', toSide: 'left', via: [[212, 336], [212, 64]], kinds: ['business', 'risk'], label: '重提' },
    { id: 'gate-reject', from: 'reviewGate', to: 'reject', fromSide: 'bottom', toSide: 'top', via: [[764, 278], [332, 278]], kinds: ['business', 'risk'], label: '驳回 / 补件' },
    { id: 'contract-inspection', from: 'contract', to: 'inspection', fromSide: 'top', toSide: 'right', via: [[548, 410], [430, 410], [430, 200]], kinds: ['data', 'risk'], label: 'requirements', animate: true },
    { id: 'contract-batch', from: 'contract', to: 'batch', fromSide: 'top', toSide: 'left', via: [[548, 410], [660, 410], [660, 200]], kinds: ['data', 'risk'], label: 'requirements' },
    { id: 'contract-evidence', from: 'contract', to: 'evidence', fromSide: 'left', toSide: 'left', via: [[430, 472], [430, 200]], kinds: ['data', 'risk'], label: '证据要求' },
    { id: 'contract-gate', from: 'contract', to: 'reviewGate', fromSide: 'top', toSide: 'left', via: [[548, 410], [645, 410], [645, 64]], kinds: ['data', 'risk'], label: '受理条件' },
    { id: 'alert-gate', from: 'alert', to: 'reviewGate', fromSide: 'top', toSide: 'bottom', via: [[332, 412], [650, 412], [650, 100]], kinds: ['risk'], label: '待审超时' },
    { id: 'alert-batch', from: 'alert', to: 'batch', fromSide: 'top', toSide: 'bottom', via: [[332, 400], [640, 400], [640, 236]], kinds: ['risk'], label: '批次滞销', animate: true },
    { id: 'alert-dispatch', from: 'alert', to: 'dispatch', fromSide: 'right', toSide: 'bottom', via: [[420, 520], [764, 520]], kinds: ['risk'], label: '未派单' },
    { id: 'governance-alert', from: 'governance', to: 'alert', fromSide: 'bottom', toSide: 'bottom', via: [[764, 536], [332, 536]], kinds: ['risk'], label: '规则版本 / 阈值' },
    { id: 'governance-contract', from: 'governance', to: 'contract', fromSide: 'left', toSide: 'right', kinds: ['risk'], label: '审批契约' },
    { id: 'audit-governance', from: 'audit', to: 'governance', fromSide: 'bottom', toSide: 'top', via: [[980, 404], [764, 404]], kinds: ['data'], label: '回放 / 复核' },
    { id: 'queue-audit', from: 'queue', to: 'audit', fromSide: 'top', toSide: 'bottom', kinds: ['data'], label: '事件消费', animate: true }
  ];

  const NODE_MAP = Object.fromEntries(NODES.map((n) => [n.id, n]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CLOUD_API = 'https://bigfish-2026-d4gixfnab6e09d0f2-1253692163.ap-shanghai.app.tcloudbase.com/api';
  const params = new URLSearchParams(location.search);
  const apiParam = params.get('api');
  const LIVE_API = (
    apiParam === 'local'
      ? 'http://127.0.0.1:4310/api'
      : apiParam || window.LC_API_BASE || CLOUD_API
  ).replace(/\/$/, '');
  let liveTimer = null;
  let liveCountValues = {};

  const canvas = $('#flowCanvas');
  const stage = $('#flowStage');
  const edgeSvg = $('#flowEdges');
  const inspector = $('#inspector');
  const inspectorBody = $('#inspectorBody');
  const scrim = $('#scrim');
  let selected = null;

  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.box}</svg>`;
  }

  function anchor(node, side) {
    const x = node.x;
    const y = node.y;
    if (side === 'right') return [x + CARD_W, y + CARD_H / 2];
    if (side === 'left') return [x, y + CARD_H / 2];
    if (side === 'top') return [x + CARD_W / 2, y];
    return [x + CARD_W / 2, y + CARD_H];
  }

  function buildPoints(edge) {
    const from = NODE_MAP[edge.from];
    const to = NODE_MAP[edge.to];
    const start = anchor(from, edge.fromSide);
    const end = anchor(to, edge.toSide);
    let via = edge.via ? edge.via.slice() : [];
    if (!via.length) {
      const horizontal = (edge.fromSide === 'right' && edge.toSide === 'left') || (edge.fromSide === 'left' && edge.toSide === 'right');
      const vertical = (edge.fromSide === 'bottom' && edge.toSide === 'top') || (edge.fromSide === 'top' && edge.toSide === 'bottom');
      if (horizontal && Math.abs(start[1] - end[1]) > 2) {
        const mx = (start[0] + end[0]) / 2;
        via = [[mx, start[1]], [mx, end[1]]];
      } else if (vertical) {
        const my = (start[1] + end[1]) / 2;
        via = [[start[0], my], [end[0], my]];
      }
    }
    return [start, ...via, end];
  }

  function roundedPath(points, radius = 10) {
    if (!points.length) return '';
    let d = `M ${points[0][0]} ${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [x1, y1] = points[i - 1];
      const [x2, y2] = points[i];
      const [x3, y3] = points[i + 1];
      const l1 = Math.hypot(x2 - x1, y2 - y1);
      const l2 = Math.hypot(x3 - x2, y3 - y2);
      if (!l1 || !l2) { d += ` L ${x2} ${y2}`; continue; }
      const r1 = Math.min(radius, l1 / 2);
      const r2 = Math.min(radius, l2 / 2);
      const p1 = [x2 - ((x2 - x1) / l1) * r1, y2 - ((y2 - y1) / l1) * r1];
      const p2 = [x2 + ((x3 - x2) / l2) * r2, y2 + ((y3 - y2) / l2) * r2];
      d += ` L ${p1[0]} ${p1[1]} Q ${x2} ${y2} ${p2[0]} ${p2[1]}`;
    }
    const last = points[points.length - 1];
    d += ` L ${last[0]} ${last[1]}`;
    return d;
  }

  function primaryKind(edge) {
    if (edge.kinds.includes('risk')) return 'risk';
    if (edge.kinds.includes('evidence')) return 'evidence';
    if (edge.kinds.includes('business')) return 'business';
    return 'data';
  }

  function markerFor(kind) {
    if (kind === 'risk') return 'bar-risk';
    if (kind === 'evidence') return 'arrow-evidence';
    if (kind === 'business') return 'arrow-business';
    return 'arrow-data';
  }

  function renderCards() {
    const html = NODES.map((node) => {
      const role = ROLE_LABEL[node.role] || '节点';
      return `
        <button type="button" class="flow-card" data-node="${node.id}" data-role="${node.role}" data-tone="${node.tone}" data-flows="${node.flows.join(' ')}" style="left:${node.x}px;top:${node.y}px" title="${esc(node.title)} · ${esc(node.sub)}">
          <span class="flow-icon ic-${node.tone}">${icon(node.icon)}</span>
          <span class="flow-text">
            <b>${esc(node.title)}</b>
            <em><i class="role-tag rl-${node.role}">${role}</i>${esc(node.sub)}</em>
          </span>
          <strong>${esc(node.count)}</strong>
          <i class="flow-dot ${node.tone}"></i>
          ${node.locked ? '<span class="flow-lock">受控</span>' : ''}
        </button>`;
    }).join('');
    stage.insertAdjacentHTML('beforeend', html);
  }

  function renderEdges() {
    const defs = `
      <defs>
        <marker id="arrow-data" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0 10 5 0 10Z" fill="#4fd1c5"></path></marker>
        <marker id="arrow-business" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0 10 5 0 10Z" fill="#48d597"></path></marker>
        <marker id="arrow-evidence" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10Z" fill="#b79cff"></path></marker>
        <marker id="bar-risk" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M5 1 5 9" stroke="#f07a70" stroke-width="1.9" stroke-linecap="round"></path></marker>
      </defs>`;
    const paths = EDGES.map((edge) => {
      const kind = primaryKind(edge);
      const d = roundedPath(buildPoints(edge));
      const kinds = edge.kinds.join(' ');
      return `<path id="e-${edge.id}" class="edge ${kind}" data-kinds="${kinds}" data-from="${edge.from}" data-to="${edge.to}" d="${d}" marker-end="url(#${markerFor(kind)})"><title>${esc(NODE_MAP[edge.from].title)} → ${esc(NODE_MAP[edge.to].title)}${edge.label ? ' · ' + esc(edge.label) : ''}</title></path>
        <path class="edge edge-flow ${kind}" data-kinds="${kinds}" data-from="${edge.from}" data-to="${edge.to}" d="${d}"></path>`;
    }).join('');
    const particles = EDGES.filter((e) => e.animate).map((edge, index) => {
      const kind = primaryKind(edge);
      const dur = (3.6 + index * 0.28).toFixed(2);
      return `<circle class="particle ${kind}" r="2.6"><animateMotion dur="${dur}s" begin="-${(index * 0.4).toFixed(1)}s" repeatCount="indefinite"><mpath href="#e-${edge.id}"></mpath></animateMotion></circle>`;
    }).join('');
    edgeSvg.innerHTML = defs + paths + particles;
  }

  function renderMobile(mode) {
    const list = $('#flowMobile');
    const items = NODES.filter((n) => mode === 'overview' || n.flows.includes(mode));
    list.innerHTML = items.map((node) => `
      <button type="button" class="fm-node" data-node="${node.id}">
        <span class="flow-icon ic-${node.tone}">${icon(node.icon)}</span>
        <span class="fm-main">
          <b>${esc(node.title)}</b>
          <em><i class="role-tag rl-${node.role}">${ROLE_LABEL[node.role]}</i>${esc(node.sub)}</em>
        </span>
        <span class="fm-count">${esc(liveCountValues[node.id] ?? node.count)}</span>
      </button>`).join('');
    $$('.fm-node', list).forEach((btn) => btn.addEventListener('click', () => openNode(btn.dataset.node)));
  }

  function applyMode(mode, updateHash = false) {
    const config = MODES[mode] ? mode : 'overview';
    canvas.dataset.mode = config;
    $('#viewTitle').textContent = MODES[config].title;
    $('#viewMeta').textContent = `${NODES.length} 节点 · ${EDGES.length} 关系`;
    $('#viewQuestion').innerHTML = `<span>读法</span><p>${MODES[config].question}</p>`;
    $$('.map-tabs button').forEach((btn) => {
      const active = btn.dataset.mode === config;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $$('.nav a[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === config));
    renderMobile(config);
    if (updateHash) history.replaceState(null, '', '#' + config);
  }

  function clearFocus() {
    canvas.classList.remove('focusing');
    $$('.flow-card', stage).forEach((card) => card.classList.remove('muted', 'connected'));
    $$('.edge', edgeSvg).forEach((edge) => edge.classList.remove('connected'));
  }

  function focusNode(id) {
    const connected = new Set([id]);
    EDGES.forEach((edge) => {
      if (edge.from === id || edge.to === id) {
        connected.add(edge.from);
        connected.add(edge.to);
      }
    });
    canvas.classList.add('focusing');
    $$('.flow-card', stage).forEach((card) => {
      const on = connected.has(card.dataset.node);
      card.classList.toggle('connected', on);
      card.classList.toggle('muted', !on);
    });
    $$('.edge', edgeSvg).forEach((edge) => {
      edge.classList.toggle('connected', edge.dataset.from === id || edge.dataset.to === id);
    });
  }

  function openNode(id) {
    const node = NODE_MAP[id];
    if (!node) return;
    selected = id;
    $$('.flow-card', stage).forEach((card) => card.classList.toggle('selected', card.dataset.node === id));
    focusNode(id);

    const related = EDGES.filter((edge) => edge.from === id || edge.to === id);
    inspectorBody.innerHTML = `
      <div class="inspector-role">
        <span class="role-tag rl-${node.role}">${ROLE_LABEL[node.role]}</span>
        <em>${esc(node.sub)}${node.locked ? ' · 受控' : ''}</em>
      </div>
      <p class="inspector-def">${esc(node.definition)}</p>

      <section class="inspector-section">
        <h3>输入</h3>
        <ul>${node.inputs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </section>
      <section class="inspector-section">
        <h3>输出</h3>
        <ul>${node.outputs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </section>
      <section class="inspector-section">
        <h3>规则 / 约束</h3>
        <div class="pill-row">${node.rules.map((x) => `<span class="pill ${node.role === 'rule' || node.role === 'gate' ? 'gold' : node.flows.includes('risk') ? 'risk' : 'green'}">${esc(x)}</span>`).join('')}</div>
      </section>
      <div class="inspector-gap"><b>当前缺口：</b>${esc(node.gap)}</div>
      <section class="inspector-section">
        <h3>知识中心依据</h3>
        <div class="inspector-links">${node.docs.map(([label, href]) => `<a href="${esc(href)}" target="_blank" rel="noreferrer">${esc(label)}</a>`).join('')}</div>
      </section>
      <section class="inspector-section">
        <h3>上下游关系（${related.length}）</h3>
        <div class="edge-list">${related.map((edge) => {
          const kind = primaryKind(edge);
          return `<div class="edge-item ${kind}"><i></i>${esc(NODE_MAP[edge.from].title)} → ${esc(NODE_MAP[edge.to].title)}${edge.label ? ' · ' + esc(edge.label) : ''}</div>`;
        }).join('')}</div>
      </section>`;
    inspector.classList.add('open');
    inspector.setAttribute('aria-hidden', 'false');
    scrim.hidden = false;
    $('#inspectorTitle').textContent = node.title;
    inspectorBody.scrollTop = 0;
  }

  function closeNode() {
    selected = null;
    inspector.classList.remove('open');
    inspector.setAttribute('aria-hidden', 'true');
    scrim.hidden = true;
    $$('.flow-card', stage).forEach((card) => card.classList.remove('selected'));
    clearFocus();
  }

  function fitStage() {
    const width = canvas.clientWidth;
    if (!width) return;
    const scale = Math.min(1, width / 1200);
    canvas.style.setProperty('--stage-scale', scale.toFixed(4));
    canvas.style.height = `${Math.round(560 * scale)}px`;
    stage.style.left = `${Math.max(0, Math.round((width - 1200 * scale) / 2))}px`;
  }

  function isAnomaly(produce) {
    const today = new Date().toISOString().slice(0, 10);
    const quantity = Number(produce.quantityKg) || 0;
    const name = String(produce.vegetableName || '');
    return quantity > 500 || (produce.harvestDate && produce.harvestDate > today) || /茶|果|粮|肉|蛋|奶|菌|花|苗/.test(name);
  }

  function liveCounts(data) {
    const produces = data.produces || [];
    const batches = data.batches || [];
    const bookings = data.bookings || [];
    const alerts = data.alerts || [];
    const stations = data.stations || [];
    const openAlerts = alerts.filter((a) => a.status === 'open' || a.status === 'acknowledged');
    const pending = produces.filter((p) => p.status === 'submitted');
    const rejected = produces.filter((p) => p.status === 'rejected');
    const anomalies = produces.filter(isAnomaly);
    const assigned = bookings.filter((b) => b.assignedTo);
    const farmers = new Set(produces.map((p) => p.farmerUid).filter(Boolean));
    const consumers = new Set(bookings.map((b) => b.consumerUid).filter(Boolean));
    const counts = {
      farmer: farmers.size || 1,
      produce: produces.length,
      reviewGate: pending.length,
      inspection: anomalies.length,
      inbound: batches.length,
      batch: batches.length,
      booking: bookings.length,
      dispatch: assigned.length,
      consumer: consumers.size || 1,
      alert: openAlerts.length,
      audit: data.stats && data.stats.audit != null ? data.stats.audit : (data.audit || []).length,
      queue: data.queue && data.queue.total != null ? data.queue.total : (data.audit || []).length,
      contract: stations.length || 8,
      governance: 1,
      reject: rejected.length
    };
    if (Array.isArray(data.evidence)) {
      counts.evidence = data.evidence.filter((item) => item.status !== 'revoked').length;
    }
    if (Array.isArray(data.stationAttempts)) {
      counts.reject = data.stationAttempts.filter((item) => item.status === 'rejected').length;
    }
    return counts;
  }

  function updateCounts(counts) {
    liveCountValues = { ...liveCountValues, ...counts };
    Object.entries(counts).forEach(([id, value]) => {
      const node = stage.querySelector(`.flow-card[data-node="${id}"] strong`);
      if (node) {
        node.textContent = String(value);
        node.title = `${value}（live-console 实时）`;
      }
      const mobile = $(`#flowMobile .fm-node[data-node="${id}"] .fm-count`);
      if (mobile) mobile.textContent = String(value);
    });
  }

  async function loadLive(manual = false) {
    const badge = $('#liveBadge');
    const meta = $('#liveMeta');
    if (!badge || !meta) return;
    if (manual) badge.textContent = '刷新中…';
    try {
      const response = await fetch(`${LIVE_API}/state`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data || !Array.isArray(data.produces)) throw new Error('返回不是 state 快照');
      updateCounts(liveCounts(data));
      const count = data.stats && data.stats.produces != null ? data.stats.produces : data.produces.length;
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      badge.className = 'badge badge-live';
      badge.textContent = 'LIVE · 已连接';
      meta.textContent = `最近同步 ${time} · ${count} 件货物 · ${
        data.stationManifestVersion ? `窗口 ${data.stationManifestVersion}` : '窗口 manifest 未返回'
      }`;
    } catch (error) {
      badge.className = 'badge badge-warn';
      badge.textContent = '离线 · 演示数据';
      meta.textContent = `未连接 live-console；显示设计态计数（${error.message || '网络错误'}）`;
    }
  }

  function startLive() {
    loadLive();
    $('#liveRefresh')?.addEventListener('click', () => loadLive(true));
    liveTimer = setInterval(() => loadLive(), 30000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) loadLive();
    });
  }

  function bind() {
    $$('.map-tabs button').forEach((btn) => {
      btn.addEventListener('click', () => applyMode(btn.dataset.mode, true));
    });
    $$('.nav a[data-nav]').forEach((a) => {
      a.addEventListener('click', (event) => {
        const mode = a.dataset.nav;
        if (!MODES[mode]) return;
        event.preventDefault();
        applyMode(mode, true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    $$('.flow-card', stage).forEach((card) => {
      card.addEventListener('click', () => openNode(card.dataset.node));
      card.addEventListener('mouseenter', () => focusNode(card.dataset.node));
      card.addEventListener('mouseleave', () => {
        if (selected) focusNode(selected);
        else clearFocus();
      });
    });
    $('#inspectorClose').addEventListener('click', closeNode);
    scrim.addEventListener('click', closeNode);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeNode();
    });
    window.addEventListener('hashchange', () => applyMode(location.hash.replace('#', '')));
    window.addEventListener('resize', fitStage);
    if ('ResizeObserver' in window) new ResizeObserver(fitStage).observe(canvas);
  }

  function init() {
    renderCards();
    renderEdges();
    bind();
    applyMode(location.hash.replace('#', '') || 'overview');
    fitStage();
    startLive();
    const nodeParam = new URLSearchParams(location.search).get('node');
    if (NODE_MAP[nodeParam]) setTimeout(() => openNode(nodeParam), 80);
  }

  init();
})();
