// 站内通知：按当前申请状态和入会状态派生，只读，不落库。
// 通知内容只有状态文案、跳转路径和更新时间，不含 UID、加入代码和认证截图（#270）。
const noticeFor = {
  changes: {title:"身份申请需要补交",action:"查看补交要求"},
  approved: {title:"身份申请已通过",action:"查看站内邀请"},
  rejected: {title:"身份申请未通过",action:"查看未通过说明"},
  revoked: {title:"身份认证已撤销",action:"查看撤销说明"},
};

export async function identityNotifications(db, actor) {
  const own=db.prepare(`SELECT id,revision,status,updated_at AS "date" FROM identity_applications
    WHERE owner=? AND status IN ('changes','approved','rejected','revoked')`).bind(actor.id);
  const reviews=db.prepare(`SELECT id,revision,updated_at AS "date" FROM identity_applications
    WHERE status='pending' AND owner<>? ORDER BY updated_at,id LIMIT 20`).bind(actor.id);
  // 联查入会状态：接受站内邀请会写入 verified_at，此后的「已通过」通知算已处理，不再返回。
  const invite=db.prepare(`SELECT verified_at AS "verifiedAt" FROM pilot_members WHERE owner=?`).bind(actor.id);
  const results=await db.batch(actor.reviewer ? [own,reviews,invite] : [own,invite]);
  const mine=results[0];
  const queue=actor.reviewer ? results[1] : null;
  const joined=(actor.reviewer ? results[2] : results[1])?.results?.[0];
  const accepted=joined?.verifiedAt != null;
  const notices=mine.results
    .filter(row=>noticeFor[row.status] && !(row.status==="approved" && accepted))
    .map(row=>({kind:row.status,id:row.revision,...noticeFor[row.status],date:row.date,path:"/join"}));
  const pending=(queue?.results ?? []).map(row=>({
    id:row.revision,title:"待核验的依门身份申请",action:"查看申请",
    date:row.date,path:"/review?identity="+encodeURIComponent(row.id),
  }));
  return {notices,pending};
}
