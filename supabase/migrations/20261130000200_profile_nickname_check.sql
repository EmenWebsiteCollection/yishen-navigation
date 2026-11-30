-- ═══════════════════════════════════════════════
-- 依神导航 · #191 展示昵称服务端兜底校验
-- 2026-11-29（待数据库组审核）
--
-- 背景：登录凭据是 Auth 邮箱（用户名@nav.local），profiles.username 只用于站内署名，
--       本人已可通过 profiles_update_own 修改。#191 在个人中心开放「展示昵称」编辑，
--       前端按 shared/nickname.js 校验，但登录用户仍可直连 REST PATCH 任意值。
--
-- 规则：与 shared/nickname.js 一致（导航站和社区共用的昵称规则），改一处时两处一起改：
--   1. 去掉首尾空白，Unicode NFC 编码统一，再去一次首尾空白，存规范化后的值
--   2. 不能为空
--   3. 不超过 30 个字（char_length 按字符计数，与 JS 的 [...s].length 一致）
--   4. 不含控制字符和格式字符。PostgreSQL 正则不支持 \p{Cf}，这里列出 Cf 类的全部字符，
--      用 chr() 拼出，源码里不出现隐形字符
--
-- 方案：BEFORE UPDATE OF username 触发器，仅在 username 实际变化时校验。
--   其他列、未改昵称的更新和 INSERT 均不受影响，因此注册时自动生成、
--   可能超过 30 字的历史用户名照常可用。
--   不用 CHECK 约束：NOT VALID 的 CHECK 仍会在该行任何列更新时检查，
--   会让历史长用户名的账号无法保存头像、简介等资料。
--
-- 依赖：normalize() 需要 PostgreSQL 13+ 且数据库编码为 UTF8（Supabase 满足）。
-- 幂等：create or replace function + drop trigger if exists + create trigger。
-- ═══════════════════════════════════════════════

create or replace function public.validate_profile_nickname_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- 首尾可去掉的空白：空格、制表、换行、回车、不换行空格、各类宽度空格、全角空格
  v_space text := ' ' || chr(9) || chr(10) || chr(13) || chr(160)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197)
    || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202)
    || chr(8239) || chr(8287) || chr(12288) || chr(65279);
  -- Unicode Cf（格式字符）全集 + [:cntrl:]（Cc 控制字符）
  v_invisible text := '[[:cntrl:]'
    || chr(173)                                   -- U+00AD 软连字符
    || chr(1536) || '-' || chr(1541)              -- U+0600–0605
    || chr(1564)                                  -- U+061C 阿拉伯字母标记
    || chr(1757) || chr(1807) || chr(2192) || chr(2193) || chr(2274)  -- U+06DD U+070F U+0890 U+0891 U+08E2
    || chr(6158)                                  -- U+180E 蒙古文元音分隔符
    || chr(8203) || '-' || chr(8207)              -- U+200B–200F 零宽字符、方向标记
    || chr(8234) || '-' || chr(8238)              -- U+202A–202E 方向嵌入和覆盖
    || chr(8288) || '-' || chr(8292)              -- U+2060–2064
    || chr(8294) || '-' || chr(8303)              -- U+2066–206F 方向隔离等
    || chr(65279)                                 -- U+FEFF 字节序标记
    || chr(65529) || '-' || chr(65531)            -- U+FFF9–FFFB
    || chr(69821) || chr(69837)                   -- U+110BD U+110CD
    || chr(78896) || '-' || chr(78911)            -- U+13430–1343F
    || chr(113824) || '-' || chr(113827)          -- U+1BCA0–1BCA3
    || chr(119155) || '-' || chr(119162)          -- U+1D173–1D17A
    || chr(917505)                                -- U+E0001
    || chr(917536) || '-' || chr(917631)          -- U+E0020–E007F 标签字符
    || ']';
  v_name text;
begin
  if new.username is not distinct from old.username then
    return new;
  end if;

  v_name := btrim(normalize(btrim(coalesce(new.username, ''), v_space), NFC), v_space);
  if v_name = '' then
    raise exception '昵称不能为空' using errcode = '22000';
  end if;
  if char_length(v_name) > 30 then
    raise exception '昵称最多 30 个字' using errcode = '22000';
  end if;
  if v_name ~ v_invisible then
    raise exception '昵称不能包含不可见字符' using errcode = '22000';
  end if;

  new.username := v_name;
  return new;
end;
$$;

drop trigger if exists trg_validate_profile_nickname on public.profiles;
create trigger trg_validate_profile_nickname
  before update of username on public.profiles
  for each row execute function public.validate_profile_nickname_update();

-- ═══════════════════════════════════════════════
-- 验证（登录用户，用 anon key + 本人会话直连 REST）：
--   PATCH 自己 {"username":"依门小白"}          → 204，署名变为「依门小白」✅
--   PATCH 自己 {"username":"   "}              → 400 22000 ✅
--   PATCH 自己 {"username":"（31 个汉字）"}      → 400 22000 ✅
--   PATCH 自己 {"username":"管理<零宽空格>员"}   → 400 22000 ✅
--   PATCH 自己 {"bio":"新简介"}                → 204（历史长用户名账号也不受影响）✅
--   用原用户名 + 密码登录                        → 成功（Auth 邮箱未改）✅
--
-- 回滚：
--   drop trigger if exists trg_validate_profile_nickname on public.profiles;
--   drop function if exists public.validate_profile_nickname_update();
-- ═══════════════════════════════════════════════
