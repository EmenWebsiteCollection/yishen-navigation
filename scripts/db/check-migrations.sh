#!/usr/bin/env bash
# ============================================================================
# scripts/db/check-migrations.sh
# 在空 Postgres 上回放两条迁移链，任何一个文件报错即失败（CI 与本地共用）。
#
#   A. sql/          000_bootstrap → 001 → …（按 sql/README.md 顺序）
#   B. supabase/migrations/  按文件名排序从空库顺跑
#   C. 用 A 建好的库再按文件名顺跑一遍 supabase/migrations/
#      （老库/按 sql/ 建的库补跑 supabase 迁移，覆盖返回类型冲突、重复建角色等问题）
#
# 依赖：psql；连接参数走标准 PG* 环境变量（PGHOST / PGPORT / PGUSER / PGPASSWORD）。
# 需要 vector 扩展（007_yili_ai_v3），CI 用 pgvector/pgvector 镜像。
# 每条链用独立数据库，先装 scripts/db/supabase-stub.sql 模拟 Supabase 平台对象。
# ============================================================================
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"

cd "$(dirname "$0")/../.."

# sql/ 链：数字开头的文件按 C 语言字典序即 sql/README.md 的执行顺序
# （008 < 008a < 008b，002/007/014 同号文件按名字排）；000_diagnose 只读诊断，不参与。
mapfile -t SQL_CHAIN < <(LC_ALL=C ls sql/[0-9]*.sql | grep -v '/000_diagnose\.sql$' | LC_ALL=C sort)

mapfile -t SUPABASE_CHAIN < <(LC_ALL=C ls supabase/migrations/*.sql | LC_ALL=C sort)

fresh_db() {
  local db=$1
  psql -X -q -d postgres -v ON_ERROR_STOP=1 \
    -c "drop database if exists \"$db\"" -c "create database \"$db\"" >/dev/null
  psql -X -q -d "$db" -v ON_ERROR_STOP=1 -f scripts/db/supabase-stub.sql >/dev/null
}

apply() {
  local db=$1; shift
  local f
  for f in "$@"; do
    echo "  $f"
    if ! psql -X -q -d "$db" -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>/tmp/migration-err.log; then
      echo "::error file=$f::迁移在库 $db 上执行失败"
      cat /tmp/migration-err.log
      exit 1
    fi
  done
}

echo "== A. sql/ 链：空库 000 → 014"
fresh_db mig_sql
apply mig_sql "${SQL_CHAIN[@]}"

echo "== B. supabase/migrations：空库按文件名顺跑"
fresh_db mig_supabase
apply mig_supabase "${SUPABASE_CHAIN[@]}"

echo "== C. sql/ 链建好的库上补跑 supabase/migrations"
apply mig_sql "${SUPABASE_CHAIN[@]}"

echo "全部迁移链通过"
