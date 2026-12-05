import React, { useEffect, useId, useState } from "react";
import { Badge, Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { IdentityMailButton } from "./IdentityMailStatus.jsx";
import { errorMessage } from "./error-message.js";

const root = "/api/community/identity";
const statuses = {pending:"待审核",changes:"需要补交",approved:"身份已通过",rejected:"申请未通过",revoked:"认证已撤销"};
const time = new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai"});

export function IdentityApplication({ groups, request, readEvidence, admitted }) {
  const [application,setApplication] = useState(undefined);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [reload,setReload] = useState(0);
  const uploadHint = useId();

  useEffect(() => {
    const controller = new AbortController();
    request(root,undefined,controller.signal).then(({application:current}) => {
      if (!controller.signal.aborted) setApplication(current);
    }).catch(problem => {
      if (!controller.signal.aborted) setError(errorMessage(problem));
    });
    return () => controller.abort();
  },[request,reload]);

  async function run(path, fields, joining = false) {
    setBusy(true);
    setError("");
    try {
      const {application:current} = await request(path,fields);
      setApplication(current);
      if (joining) await admitted();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(root,form);
  }

  if (application === undefined) return <>
    <FormStatus error={error} message="正在读取入会申请…"/>
    {error && <Button onClick={() => {setError("");setReload(reload+1);}}>重新读取</Button>}
  </>;

  const canSubmit = !application || ["changes","rejected","revoked"].includes(application.status);
  const invitation = application?.invite;
  const invitePath = root + "/invitations/" + application?.id;
  return <section className="ym-co-identity" aria-label="依门身份核验">
    {application && <div className="ym-co-queue-item">
      <h2>我的入会申请</h2>
      <Badge tone={application.status==="approved" ? "teal" : undefined}>{statuses[application.status]}</Badge>
      <p>{application.groupName} · {application.groupNickname}</p>
      {application.note && <p className="ym-co-queue-text">{application.note}</p>}
      <Evidence key={application.revision} item={application} readEvidence={readEvidence}/>
      {invitation === "available" && <>
        <p>接受后可浏览社区帖子并参与讨论。邀请有效至 {time.format(application.expiresAt)}（北京时间）。</p>
        <Button variant="primary" disabled={busy} onClick={() => run(invitePath+"/accept",{},true)}>
          接受邀请并加入
        </Button>
      </>}
      {invitation === "expired" && <>
        <p>这份邀请已过期，原认证结果仍有效。</p>
        <Button disabled={busy} onClick={() => run(invitePath+"/renew",{})}>重新领取邀请</Button>
      </>}
      {invitation === "revoked" && <p>当前邀请已撤销，请联系审核员重新发放。</p>}
      {invitation === "used" && <p>这份邀请已接受，当前试点资格已到期。请联系审核员。</p>}
      {application.status === "pending" &&
        <Button disabled={busy} onClick={() => {setError("");setReload(reload+1);}}>刷新审核进度</Button>}
    </div>}
    {canSubmit && <form className="ym-co-form" key={application?.revision ?? "new"} onSubmit={submit}>
      <h2>{application?.status === "changes" ? "补交群内截图" : "申请依门身份核验"}</h2>
      <input type="hidden" name="revision" value={application?.revision ?? ""}/>
      <label>所在依门群
        <select name="groupName" required disabled={busy}
          defaultValue={groups.includes(application?.groupName) ? application.groupName : ""}>
          <option value="" disabled>请选择</option>
          {groups.map(group => <option key={group}>{group}</option>)}
        </select>
      </label>
      <label>本人群昵称
        <input name="groupNickname" required maxLength={64} disabled={busy} defaultValue={application?.groupNickname}/>
      </label>
      <label>本人群内截图
        <input type="file" name="evidence" accept=".png,.jpg,.jpeg" multiple required disabled={busy}
          aria-describedby={uploadHint}/>
      </label>
      <small id={uploadHint}>上传 1–2 张 PNG 或 JPG，每张最多 2 MB。请保留群名和本人群昵称，裁掉聊天内容、微信号和二维码。截图仅供本人和审核员查看。</small>
      <Button variant="primary" type="submit" disabled={busy}>
        {busy ? "正在提交…" : application?.status === "changes" ? "提交补充材料" : "提交申请"}
      </Button>
    </form>}
    <FormStatus error={error}/>
  </section>;
}

function Evidence({ item, readEvidence }) {
  const [source,setSource] = useState(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const [controller,setController] = useState(null);
  useEffect(() => () => controller?.abort(),[controller]);

  async function load() {
    const loadController = new AbortController();
    setController(loadController);
    setLoading(true);
    setError("");
    try {
      const images = await Promise.all(Array.from({length:item.evidenceCount},(_,index) =>
        readEvidence(root+"/applications/"+item.id+"/evidence/"+index,loadController.signal)));
      if (!loadController.signal.aborted) setSource(images);
    } catch (problem) {
      if (!loadController.signal.aborted) setError(errorMessage(problem));
    } finally {
      if (!loadController.signal.aborted) setLoading(false);
    }
  }

  if (!item.evidenceCount) return null;
  return <div className="ym-co-identity-evidence">
    {source ? source.map((url,index) => <img key={index} src={url} alt={"群内认证截图 "+(index+1)}/>) :
      <Button disabled={loading} onClick={load}>{loading ? "正在读取截图…" : "查看认证截图"}</Button>}
    <FormStatus error={error}/>
  </div>;
}

const deliveryLabels = {
  available:"已发放，等待接受",expired:"邀请已过期",used:"申请人已接受",
  revoked:"暂无有效站内邀请","already-member":"申请人已加入试点",
};

function InvitationDelivery({ item, request, close }) {
  const path=root+"/applications/"+item.id;
  const [result,setResult]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    request(path,undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setResult(data);})
      .catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[request,path,reload]);

  async function resend() {
    setError("");
    setBusy(true);
    try {
      setResult(await request(path,{action:"retry-invite",revision:result.application.revision}));
    } catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }

  const delivery=result?.delivery;
  return <Dialog title="站内邀请记录" close={close} busy={busy}>
    <p>{item.groupName} · {item.groupNickname}</p>
    {!result && !error && <p role="status">正在读取邀请记录…</p>}
    {result && <p role="status">{delivery ? deliveryLabels[delivery.status] : "当前申请尚未发放邀请"}</p>}
    {delivery && <>
      {["available","expired"].includes(delivery.status) && <p>有效期至 {time.format(new Date(delivery.expiresAt))}（北京时间）</p>}
      {delivery.history.length ? <ul>{delivery.history.map(event=>
        <li key={event.action+event.date}>{event.reason} · <time dateTime={event.date}>{time.format(new Date(event.date))}</time></li>)}</ul>
        : <p>暂无发放或领取流水。</p>}
      {delivery.status==="expired" && <Button variant="primary" disabled={busy} onClick={resend}>
        {busy ? "正在重发…" : "重新发放站内邀请"}
      </Button>}
    </>}
    <FormStatus error={error}/>
    {error && <Button disabled={busy} onClick={()=>{setError("");setReload(value=>value+1);}}>刷新邀请记录</Button>}
  </Dialog>;
}

export function IdentityReviewQueue({ request, readEvidence, applicationId }) {
  const [view,setView] = useState("pending");
  const [reload,setReload] = useState(0);
  const [queue,setQueue] = useState(null);
  const [error,setError] = useState("");
  const [editing,setEditing] = useState(null);
  const [deliveryItem,setDeliveryItem] = useState(null);
  const [action,setAction] = useState("approve");
  const [busy,setBusy] = useState(false);
  const [actionError,setActionError] = useState("");
  const [lookup,setLookup] = useState(null);
  const [lookupError,setLookupError] = useState("");
  const [looking,setLooking] = useState(false);
  const [linkedError,setLinkedError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    request(root+"/queue?view="+view,undefined,controller.signal).then(result => {
      if (!controller.signal.aborted) setQueue({...result,view});
    }).catch(problem => {
      if (!controller.signal.aborted) setError(errorMessage(problem));
    });
    return () => controller.abort();
  },[request,view,reload]);
  useEffect(()=>{
    if (!applicationId) return;
    const controller=new AbortController();
    request(root+"/applications/"+encodeURIComponent(applicationId),undefined,controller.signal).then(({application})=>{
      if (controller.signal.aborted) return;
      setLookup(application);
      if (application.status==="pending") {
        setAction("approve");
        setEditing(application);
      }
    }).catch(problem=>{
      if (!controller.signal.aborted) setLinkedError(problem.message);
    });
    return ()=>controller.abort();
  },[applicationId,request]);

  function changeView(next) {
    if (view === next) return;
    setQueue(null);
    setError("");
    setView(next);
  }

  function open(item) {
    setAction(item.status === "approved" ? "revoke" : "approve");
    setActionError("");
    setEditing(item);
  }

  async function lookupAccount(event) {
    event.preventDefault();
    const account = new FormData(event.currentTarget).get("account");
    setLookup(null);
    setLookupError("");
    setLooking(true);
    try {
      const {application} = await request(root+"/lookup",{account});
      setLookup(application);
    } catch (problem) {
      setLookupError(problem.message);
    } finally {
      setLooking(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    const note = new FormData(event.currentTarget).get("note");
    setBusy(true);
    setActionError("");
    try {
      const {application} = await request(root+"/applications/"+editing.id,{revision:editing.revision,action,note});
      if (lookup?.id===application.id) setLookup(application);
      setQueue(null);
      setError("");
      setReload(reload+1);
      setEditing(null);
    } catch (problem) {
      setActionError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="ym-co-identity">
    <div className="ym-co-hero-actions" aria-label="身份核验队列">
      <Button aria-pressed={view==="pending"} onClick={() => changeView("pending")}>待审核</Button>
      <Button aria-pressed={view==="recent"} onClick={() => changeView("recent")}>最近处理</Button>
      <Button onClick={() => {setError("");setQueue(null);setReload(reload+1);}}>刷新申请</Button>
    </div>
    <form className="ym-co-form" onSubmit={lookupAccount}>
      <label>按 UID、加入代码或旧加入编号查询申请
        <input name="account" type="text" autoComplete="off" required maxLength={80}/>
      </label>
      <Button type="submit" disabled={looking}>{looking ? "正在查询…" : "查询申请"}</Button>
    </form>
    <FormStatus error={lookupError}/>
    <FormStatus error={linkedError}/>
    {lookup && <IdentityReviewItem item={lookup} open={open} openDelivery={setDeliveryItem}/>}
    <FormStatus error={error} message={!queue ? "正在读取申请…" : ""}/>
    {queue?.view===view && <>
      {!queue.items.length && <p>暂时没有{view==="pending" ? "待处理的" : "处理过的"}身份申请。</p>}
      {queue.items.filter(item=>item.id!==lookup?.id).map(item =>
        <IdentityReviewItem key={item.id} item={item} open={open} openDelivery={setDeliveryItem}/>)}
      {queue.hasMore && <p>{view==="pending" ? "还有待审申请。处理当前记录后可继续查看。" : "这里显示最近 30 条处理记录。"}</p>}
    </>}
    {deliveryItem && <InvitationDelivery item={deliveryItem} request={request} close={()=>setDeliveryItem(null)}/>}
    {editing && <Dialog title={editing.status==="approved" ? "撤销依门身份认证" : "核验依门身份申请"}
      close={() => setEditing(null)} busy={busy}>
      <p>{editing.groupName} · {editing.groupNickname}</p>
      {editing.uid && <p>UID {editing.uid} · 加入代码 {editing.joinCode}</p>}
      <Evidence key={editing.id} item={editing} readEvidence={readEvidence}/>
      <form className="ym-co-form" onSubmit={save}>
        {editing.status==="pending" && <label>审核结果
          <select value={action} onChange={event => setAction(event.target.value)} disabled={busy}>
            <option value="approve">通过并邀请</option>
            <option value="changes">要求补交</option>
            <option value="reject">拒绝申请</option>
          </select>
        </label>}
        {action === "revoke" && <p>撤销后，该申请失去认证状态，尚未接受的邀请也会撤销。如需停用已加入的成员，请从「邀请与成员」操作。</p>}
        {action !== "approve" && <label>给申请人的说明
          <textarea name="note" required rows={3} maxLength={180} disabled={busy}/>
        </label>}
        <FormStatus error={actionError}/>
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? "正在保存…" : action==="approve" ? "通过并邀请" : "确认提交"}
        </Button>
      </form>
    </Dialog>}
  </div>;
}

function IdentityReviewItem({ item, open, openDelivery }) {
  return <article className="ym-co-queue-item">
    <h3>{item.groupNickname}</h3>
    <p>{item.groupName} · {statuses[item.status]}</p>
    {item.uid && <p>UID {item.uid} · 加入代码 {item.joinCode}</p>}
    <p>更新于 {time.format(new Date(item.updatedAt))}（北京时间）</p>
    {item.note && <p className="ym-co-queue-text">{item.note}</p>}
    {["pending","approved"].includes(item.status) &&
      <Button onClick={() => open(item)}>{item.status==="pending" ? "核验申请" : "撤销认证"}</Button>}
    {["approved","revoked"].includes(item.status) &&
      <Button onClick={()=>openDelivery(item)}>站内邀请记录</Button>}
    <IdentityMailButton item={item}/>
  </article>;
}
