# 社区附件生命周期与清理策略（#227）

社区帖子与回复的附件存放在私有桶 `yimen-community-private/attachments/<contentId>` 中，数据库 `posts.attachment` / `replies.attachment` 保存脱敏后的文件名与大小元数据。

## 撤回与下架策略

| 操作 | 数据库 `decision` | `attachment` 字段 | 私有桶对象 | 原因与访问控制 |
| --- | --- | --- | --- | --- |
| **作者撤回（`withdraw`）** | `withdrawn` | 立即清空为 `NULL` | 立即删除 | 撤回属于作者主动删除，无恢复路径，立即回收存储避免积累孤儿对象。 |
| **审核员下架（`hide`）** | `hidden` | 保留原元数据 | 保留原对象 | 为后续「审核台恢复误下架内容」留余地；下载接口仅允许 `decision = 'allow'` 访问，下架期间返回 404，不存在越权泄露。 |
| **写入冲突/失败回滚** | 未入库 | 无 | 立即删除 | `api.js` 写入未生效时调用 `discardAttachment()` 清理未关联对象。 |

## 孤儿对象一次性清理脚本

对于历史撤回遗留或上传中断产生的孤儿对象，可使用 `community-demo/scripts/cleanup-orphan-attachments.mjs` 进行盘点与清理：

```bash
# 1. 仅盘点（默认 dry-run，不执行删除）
DATABASE_URL="postgres://..." \
SUPABASE_URL="https://<project>.supabase.co" \
COMMUNITY_STORAGE_SERVICE_KEY="<service-role-key>" \
node community-demo/scripts/cleanup-orphan-attachments.mjs

# 2. 确认清单无误后执行删除
DATABASE_URL="postgres://..." \
SUPABASE_URL="https://<project>.supabase.co" \
COMMUNITY_STORAGE_SERVICE_KEY="<service-role-key>" \
node community-demo/scripts/cleanup-orphan-attachments.mjs --apply
```

- 默认保留处于 `allow`、`review`、`revise`、`hidden` 状态且数据库仍有 `attachment` 引用的对象。
- 若需连同长期下架（`hidden`）内容的附件一并清理，可显式附加 `--include-hidden`（建议先在非生产环境演练）。
