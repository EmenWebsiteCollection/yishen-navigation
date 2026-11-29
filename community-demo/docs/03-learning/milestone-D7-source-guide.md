# D7 · 个人主页与固定侧栏源码导读

受邀成员可编辑昵称、社区 ID 和头像，可从发言打开作者的独立主页。桌面左右侧栏停留在视口内，窄屏的栏目条贴在顶部。

## Architecture Map

- [页面路由](../../ui/CommunityApp.jsx)识别 `/profile` 和 `/u/:id`。[个人主页](../../ui/ProfilePage.jsx)负责展示本人和其他成员，以及提交本人编辑。
- [社区 API](../../server/api.js)验证登录、试点资格和写请求来源。[资料模块](../../server/profiles.js)校验社区 ID、头像和归属。[快照](../../server/storage.js)把显示资料关联到帖子和回复。
- [资料表迁移](../../drizzle/0003_community_profiles.sql)保存后台归属、稳定主页标识、社区 ID、昵称和头像键。[本机对象存储](../../dev/object-store.mjs)保存图片字节。[样式](../../ui/community.css)负责固定侧栏。

## Execution Flow

1. 成员读取快照时，`ownProfile` 为现有账号初始化资料。`owner` 是发言归属，`public_id` 用于主页链接，`handle` 对应页面上的社区 ID。
2. `ProfilePage` 发起本人资料请求。`editProfile` 按当前会话写入，以唯一索引和服务端查询校验重名。帖子和回复用 `owner` 关联当前资料。
3. 浏览器把头像裁成 192 像素方图并编码为 PNG。API 限制格式、大小和像素，保存对象后更新资料指针。旧头像地址在指针换掉后失效，失败时保留已生效的头像。成员经同源接口取头像。
4. 双侧栏和帖子保持原有三栏布局。桌面从 `position: sticky` 的顶部位置继续操作栏目。窄屏独立保留横向栏目条。

## Key Files

| 从这里读 | 关键实现 |
| --- | --- |
| [ProfilePage.jsx](../../ui/ProfilePage.jsx) · [CommunityApp.jsx](../../ui/CommunityApp.jsx) | `ProfilePage`、`thumbnail`、`profilePath`、`saveProfile` |
| [profiles.js](../../server/profiles.js) · [storage.js](../../server/storage.js) | `editProfile`、`saveAvatar`、`readAvatar`、`ownProfile`、`snapshot` |
| [community.css](../../ui/community.css) · [community.test.mjs](../../test/community.test.mjs) | 侧栏断点、唯一 ID、成员隔离、图片更新回归 |

## Why

独立主页可以保存地址、刷新和分享。后台归属用于权限控制，社区 ID 可以随用户修改。头像与资料分开处理，图片更新用新对象键让页面及时换图。侧栏用浏览器自身的布局约束，切栏目继续走原有路由。

## Alternatives

接入主站时，可以把头像读写适配到团队确认的对象存储。使用可编辑社区 ID 作为主页地址时，需要为改名后的旧链接保存别名。本机版使用固定主页标识，避免维护历史别名。[PNG 文件结构](https://www.w3.org/TR/png/) · [固定布局说明](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/position#sticky)

## Recommended Reading Order

先用 10 分钟登录、打开主页和换头像。再用 10 分钟从 `saveProfile` 跟到 `editProfile` 与 `saveAvatar`。最后 10 分钟验证另一个账号从旧帖看到新头像，并在首页滚动后测试栏目切换。
