# 数据库迁移（dashboard/migrations）

## 文件约定

| 文件 | 说明 |
| --- | --- |
| `001_init.up.sql` | 初始化生产数据模型（幂等，可重复执行） |
| `001_init.down.sql` | 回滚 001（仅测试/空库使用） |

- 已应用的迁移不再修改；新增变更另起 `002_xxx.up.sql` / `002_xxx.down.sql`。
- 每个文件自带 `BEGIN/COMMIT`，执行时使用 `ON_ERROR_STOP=1`。
- 不写任何密钥、连接串或真实手机号。

## 执行

```bash
# staging 先执行
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f dashboard/migrations/001_init.up.sql

# 回滚（确认无人使用、已备份）
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f dashboard/migrations/001_init.down.sql
```

> `down` 会删除业务表。`user_roles` 是 `roles-admin` 云函数维护的表，只撤掉本次新增的 `village_id` 列，不删表。

## 本地验证（Docker）

```bash
docker run --rm -d --name xlg-m1-pg \
  -e POSTGRES_PASSWORD=testpass -e POSTGRES_DB=xlg \
  -p 55432:5432 postgres:16-alpine

# Git Bash 需要 MSYS_NO_PATHCONV=1，避免 /migrations 被改写成 Windows 路径
MSYS_NO_PATHCONV=1 docker exec xlg-m1-pg mkdir -p /migrations
MSYS_NO_PATHCONV=1 docker cp dashboard/migrations/001_init.up.sql xlg-m1-pg:/migrations/001_init.up.sql
MSYS_NO_PATHCONV=1 docker cp dashboard/migrations/001_init.down.sql xlg-m1-pg:/migrations/001_init.down.sql

MSYS_NO_PATHCONV=1 docker exec -e PGPASSWORD=testpass xlg-m1-pg \
  psql -U postgres -d xlg -v ON_ERROR_STOP=1 -f /migrations/001_init.up.sql

# 表数量应为 14
MSYS_NO_PATHCONV=1 docker exec -e PGPASSWORD=testpass xlg-m1-pg \
  psql -U postgres -d xlg -At -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'"

# 回滚 → 再执行
MSYS_NO_PATHCONV=1 docker exec -e PGPASSWORD=testpass xlg-m1-pg \
  psql -U postgres -d xlg -v ON_ERROR_STOP=1 -f /migrations/001_init.down.sql
MSYS_NO_PATHCONV=1 docker exec -e PGPASSWORD=testpass xlg-m1-pg \
  psql -U postgres -d xlg -v ON_ERROR_STOP=1 -f /migrations/001_init.up.sql

docker rm -f xlg-m1-pg
```

## 已验证（2026-12-07，PostgreSQL 16-alpine）

- 空库 `up → down → up` 通过；
- 重复执行 `up` 通过（幂等）；
- `idempotency_keys` 主键重复插入被拒；
- 同一 `goods_id` 第二个批次被拒；
- 批次库存改为负数被拒；
- `updated_at` 触发器生效；
- 同一窗口第二个启用版本被拒。

## 与预演的差异

`rehearsal/live-console` 使用 `lc_entities` / `lc_events` 宽表；生产工作台使用显式业务表。两者不共库、不共享表结构。
