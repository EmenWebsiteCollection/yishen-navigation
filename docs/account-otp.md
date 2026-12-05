# 手机和邮箱验证码 · 功能交接

## 用户怎么进原账号

- 新用户在主站任选大陆手机号（+86）或邮箱，收到 6 位验证码后注册。社区只登录，不另开账号。
- 老用户用原用户名和密码进入个人中心 → 设置 → 账号安全。先验证原密码，再验证可用的手机号或邮箱。成功后退出旧会话，用验证码重新进同一个账号。
- 两种都绑定后，任一种还能用，就能证明自己并更换另一种。不同账号占用同一联系方式时不合并。
- 老号没有已验证渠道，又忘记密码，走站务人工核对。上线前须由产品或站务指定可私下受理的联系入口，不使用公开议题传递个人资料。功能区只指向该入口，不根据旧资料自助改密；人工核对和批准由站务负责。

## 测试交接顺序

只在独立测试项目做完下列步骤后，再决定是否在正式站执行。代码、迁移和开关默认不改变现有站点。

1. 后端数据库组检查并应用 `supabase/migrations/20261130000300_account_otp.sql`。该文件是幂等安装，未启用时旧登录和注册照常。用脱敏测试账号准备一条旧作品、一个收藏以及社区现有账号；不复制正式密码或真实用户联系方式。确认两套原有公开资料触发器兼容。检查现有 Auth Hook，若已经有同类型 Hook，先合并逻辑，不直接覆盖。
2. 运维将主站 Worker 和社区构建部署到独立测试环境。主站与社区的 Auth 指向同一 Supabase 测试项目。只给 Worker 配密钥，主站 VITE_ 前缀都是公开配置。
3. 在 Supabase Auth 启用手机号与邮箱，要求确认后才能登录；邮件、短信均用 6 位、600 秒。保留 Secure Email Change，不启用自动确认。挂接两个发送回调和两个数据库验证回调。用后台提供的签名密钥验证回调源。
4. 配齐两条真实发送通道、站务私下联系人和允许访问的站点地址。仅在测试项目运行下面的激活命令。它会把旧资料表里的联系方式搬进私有表，清空旧密码重置码。账号编号、昵称、作品、收藏和社区记录不变，不把旧联系资料标成已验证。
5. 用两位真实测试者按下方清单验收。两条通道都通过后，才启用正式主站新增入口。正式切换由团队批准后单独执行，不能把测试配置直接复制过去。

| 放在哪里 | 配什么 |
| --- | --- |
| 主站 Worker | SUPABASE_URL、SUPABASE_ANON_KEY、SUPABASE_SERVICE_ROLE_KEY。确保与社区的 Auth 项目一致。 |
| 主站 Worker | ACCOUNT_OTP_ENABLED=1、ACCOUNT_OTP_EMAIL_ENABLED=1、ACCOUNT_OTP_SMS_ENABLED=1、ACCOUNT_OTP_HMAC_SECRET（独立随机密钥，至少 32 字符）。两个渠道可分别关。 |
| 主站 Worker | 邮件复用 ALIYUN_ACCESS_KEY_ID、ALIYUN_ACCESS_KEY_SECRET、EMAIL_FROM。可选 ALIYUN_REGION_ID、EMAIL_FROM_NAME。 |
| 主站 Worker | 国内短信 ALIYUN_SMS_ACCESS_KEY_ID、ALIYUN_SMS_ACCESS_KEY_SECRET、ALIYUN_SMS_SIGN_NAME、ALIYUN_SMS_TEMPLATE_CODE。使用 SendSms，签名和模板须批准，模板变量为 code。不要购买由服务商生成及核验验证码的另一项产品来代替。 |
| 主站 Worker | SUPABASE_SEND_EMAIL_HOOK_SECRET、SUPABASE_SEND_SMS_HOOK_SECRET。两者各自的 v1,whsec_ 值；不放进浏览器。ALLOWED_ORIGINS 包含主站和社区的来源。 |
| Auth 邮件及短信回调 | HTTPS 的 Worker /account-otp-email、/account-otp-sms。邮件回调使用 Aliyun API，不需另外启用邮件 SMTP。短信回调验证 payload 中真正的目标号码 sms.phone 与 user.phone 一致；在测试 Auth 版本确认该字段存在，缺字段拒发。 |
| Auth 数据库回调 | Before User Created 选 public.account_otp_before_create；Custom Access Token 选 public.account_otp_access_token。 |
| 主站构建 | VITE_ACCOUNT_OTP_ENABLED=1、VITE_FUNCTIONS_BASE（Worker 基础地址）、VITE_ACCOUNT_SUPPORT_URL（经批准的 HTTPS 私下联系入口）。 |
| 社区服务端 | COMMUNITY_ACCOUNT_OTP_URL（同一 Worker 的公开 /account-otp 地址，HTTPS）。不配时保留社区原登录界面。 |
| 主站 Worker 和社区服务端 | 可选 ACCOUNT_OTP_OUTCOME_LOG=1：按固定版本输出操作、渠道和结果分类日志，默认关闭。分类与内容见下方「可选的结果日志」。 |

可选 ACCOUNT_OTP_AUTH_PROXY_KEY 使用 Supabase 服务端 secret key。仅在项目已启用并确认受信任 IP 转发功能时配置。未配时由 Worker 和 Supabase 自身分别限流。Worker 客户端发送入口对已注册和未注册使用同一响应、后台异步发送；Supabase 原生公开接口仍由 Supabase 的项目限流和防滥用设置防护，不把 Worker 的结果一致性当作原生接口的保证。

SQL 命令（确认当前是测试项目）：

    select yimen_account.activate();

迁移含针对 Auth 联系方式的额外守卫。Supabase 管理接口会在同一个事务内分多次更新联系方式和管理员标记，因此数据库是在事务提交时核验整次变更；发布前须用真实测试项目验证管理接口仍按这个方式工作。若该项目版本和回调行为不同，停下处理兼容性，不关闭保护绕过。

官方说明：[Supabase 邮箱验证码](https://supabase.com/docs/guides/auth/auth-email-passwordless)、[发短信回调](https://supabase.com/docs/guides/auth/auth-hooks/send-sms-hook)、[发邮件回调](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook)、[阿里云国内短信接口](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms)。

## 发送和校验的验收责任

| 环节 | 生效来源 | 独立测试环境核对项 |
| --- | --- | --- |
| 发码请求和渠道投递 | 主站 Worker 的入口预算、按渠道的发送预算及对应发信配置 | 邮件、短信各自的开关和回调配置，渠道停用及发送预算耗尽的反馈。 |
| 登录和注册验证码校验 | 独立测试项目的 Supabase Auth | 核验预算、验证码时效、邮箱与短信提供方、主站与社区实际使用的同一项目。 |
| 换绑验证码校验 | 账号绑定数据库迁移与主站 Worker | 单次绑定的尝试限制、过期、会话绑定与重复提交结果。 |

负责人在团队内部记录每项的环境标识、部署提交、设置来源、核对人、时间和结果。登录与注册的核验值在 Supabase 项目实际生效的配置中核对。测试用桩可验证应用收到过期、限频、渠道停用和取消响应后的反馈，实际平台配置由负责人在独立测试项目验收。[Supabase Auth 限流](https://supabase.com/docs/guides/auth/rate-limits) · [Supabase Auth 上线检查](https://supabase.com/docs/guides/security/production-checklist)

## 可选的结果日志

`ACCOUNT_OTP_OUTCOME_LOG=1` 默认关闭，只在测试环境按需开启。开启后，发码请求、发码投递、登录和注册核验、换绑核验各输出一行 JSON（event、version、operation、channel、result），不记录验证码、联系方式、会话或请求正文；写日志失败不影响验证结果。发送入口的「已接收」只表示应用接受了请求，可结合上游发送与投递回调结果判断渠道状态。公开交接只给出分类和结论，保留原有身份验证，渠道不可用时按文末的回退流程处理。

| result | 含义 |
| --- | --- |
| accepted | 200–299，应用已接受请求 |
| limited | 429，触发限频 |
| cancelled | 499，调用方取消 |
| unavailable | 500–599，含上游截止时间超时 |
| rejected | 其余 4xx |
| unknown | 缺少或非法的状态码（含 0），不当作成功 |

## 真实账号验收

- 邮箱、短信各独立注册一个用户。分别绑定第二种方式，两种方式登录主站和社区都必须返回同一账号编号。匿名尝试登录一个从未注册的地址，不能创建账号。
- 老账号 A 加入社区并留下记录，换绑前后核对账号编号、作品、收藏、帖子、成员资格和昵称。分别测先绑短信和先绑邮箱。换绑后旧密码和旧找回入口都不能登录或改密。
- 在另一账号 B 验证已占用地址、错码、重放、过期、跨会话和发码频繁这几种失败。绑定失败后用 A 的原渠道再登录，确认没有误改。确认新联系资料未进入公开档案。
- 用常用邮箱和大陆运营商号码检查实际收到时间；验证通道关闭时另一条仍可登录。人工联系入口可打开且不是公开留言区。

## 暂停和回退

切换后暂停新注册，用授权 SQL 执行以下语句（结果不给出用户资料）：

    update yimen_account.settings set signups_enabled=false where id;

已有用户的验证码登录继续。某条发送通道故障，可关闭它对应的 ACCOUNT_OTP_EMAIL_ENABLED 或 ACCOUNT_OTP_SMS_ENABLED，通知用户使用已验证的另一条，仍无可用方式则联系站务。不要关掉 Auth 验证回调、重新开启旧的找回密码、恢复公开资料表旧列的内容，或回滚为老用户可重设密码的版本。已经切换的账号不会重开旧密码。

生产上线前由运维设置每日清理过期的 send_limits、bindings；这里只留排查所需的最短时间，日志保留操作类型和结果，不记验证码及完整收件地址。旧资料私有留存期限由账号管理负责人决定，迁移不会自动删除历史账号。
