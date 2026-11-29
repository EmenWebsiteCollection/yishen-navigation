# D8 · 发帖与附件源码导读

普通帖子和回复通过规则后直接发布。命中规则时，编辑器保留草稿和已选文件，并提示修改。主帖、回复和追问各可上传一份 PDF、PNG 或 JPG，由试点成员在发言下下载。

## Architecture Map

| 层 | 职责 |
| --- | --- |
| React | 发帖窗和回复编辑器选择附件，帖子页下载，编辑器显示服务端反馈。 |
| 社区 API | 校验成员资格和请求来源，处理限频、表单解码与词表规则。 |
| D1 | 保存帖子、回复和附件文件名与大小，维护发言状态。 |
| 私有对象存储 | `ATTACHMENTS` 保存附件字节，本机对应独立的内存对象存储。 |

## Execution Flow

1. `AttachmentField` 给 `ComposeDialog` 或回复编辑器提供已选文件。发帖走 `POST /api/community/posts`，回复走 `POST /api/community/posts/:id/replies`。两者用同一个 `publicationPayload`，纯文字走 JSON，有附件走 multipart。
2. `api → write → moderate`。校验文本和附件，规则命中返回 422。其他成员可读到状态为 `allow` 的新帖和回复。
3. 有附件时先保存文件，再提交帖子。请求标识约束重复写入，失败或并发重复时清理已确认未被帖子引用的文件。
4. `CommunityThread → AttachmentLink → downloadAttachment`。后台检查成员资格。帖子校验自身状态。回复还经 `publicReplies` 校验整条上级回复链。撤回和下架会让受影响附件的原网址失效。

## Key Files

- `AttachmentField`、`publicationPayload` 和 `AttachmentLink` 分别负责选文件、把文件随发言提交和下载。回复草稿按回复对象保留已选文件，文件只存在于当前打开页面的内存。[附件控件](../../ui/AttachmentField.jsx) · [请求提交](../../ui/CommunityApp.jsx) · [帖子页](../../ui/CommunityThread.jsx)
- `write` 管发言写入和请求去重，`moderate` 返回处理结果和修改提示，`inspectAttachment` 校验附件，`downloadAttachment` 读取已发布帖子的文件。[API](../../server/api.js) · [规则](../../server/moderate.js) · [附件](../../server/attachments.js)
- `snapshot` 只投影可见帖子和回复，`reviewQueue` 查询旧待审和举报。[读取](../../server/storage.js) · [审核](../../server/review.js) · [主帖迁移](../../drizzle/0004_post_attachments.sql) · [回复迁移](../../drizzle/0005_reply_attachments.sql)

## Why

直接发布减少人工逐条处理。服务端对标题、正文、政策字段和文件名执行现有规则，附件校验扩展名、文件头和大小。主帖和回复各加一个可空字段，共用文件选择、校验和对象存储。上传入口放在编辑器里，沿用用户提交发言的动作。[Discourse 上传说明](https://meta.discourse.org/t/understanding-uploads-images-and-attachments/275735) · [OWASP 文件上传](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

## Alternatives

逐条审核适合少量高风险材料，人工成本随发言量增长。文件内嵌预览需要解析和隔离内容，下载附件只需校验访问资格与文件类型。公开存储 URL 便于直链分享，私有下载端点能跟随撤回和下架即时关闭。

## Recommended Reading Order

先用 5 分钟看附件控件和提交逻辑。再用 12 分钟沿 `attachmentPayload → write → moderate` 读一遍。用 8 分钟看 `downloadAttachment`、`publicReplies` 与迁移。最后用 5 分钟看可见性、重复请求和撤回用例。[服务端测试](../../test/community.test.mjs)
