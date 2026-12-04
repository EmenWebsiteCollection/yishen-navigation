export async function identityNotifications(db, actor) {
  const applicant=db.prepare(`SELECT id,revision,status,updated_at AS "date"
    FROM identity_applications WHERE owner=? AND status IN ('changes','approved')`).bind(actor.id);
  const reviews=db.prepare(`SELECT id,revision,updated_at AS "date" FROM identity_applications
    WHERE status='pending' AND owner<>? ORDER BY updated_at,id LIMIT 20`).bind(actor.id);
  const [own,queue]=await db.batch(actor.reviewer ? [applicant,reviews] : [applicant]);
  const notices=own.results.map(row=>({
    id:row.revision,
    title:row.status==="changes" ? "身份申请需要补交" : "身份申请已通过",
    action:row.status==="changes" ? "查看补交要求" : "查看站内邀请",
    date:row.date,path:"/join",
  }));
  const pending=(queue?.results ?? []).map(row=>({
    id:row.revision,title:"待核验的依门身份申请",action:"查看申请",
    date:row.date,path:"/review?identity="+encodeURIComponent(row.id),
  }));
  return {notices,pending};
}
