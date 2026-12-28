import React, { useEffect, useRef, useState } from "react";
import { reportReasons, safeWebUrl } from "../shared/content.js";
import { navigationAccountSettings, navigationPasswordRecovery } from "../shared/routes.js";
import {normalizeOtpContact, otpChannels, otpSent, otpUnavailable} from "../../shared/account-otp.js";
import { formatJoinCode, formatUid, invitationTarget } from "../../shared/account-numbers.js";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { PendingQueue, ProcessedReports, ReportsQueue } from "./ReviewQueues.jsx";
import { IdentityReviewQueue } from "./IdentityApplications.jsx";
import { IdentityMailRequest } from "./IdentityMailStatus.jsx";
import { ServerRepliesToMe } from "./ServerFeed.jsx";
import { BatchInvitations } from "./BatchInvitations.jsx";
import { errorMessage } from "./error-message.js";

export function ResourceLink({ resource, label = "打开官网 ↗" }) {
  const href = safeWebUrl(resource?.url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> : null;
}

export function NavigationLogin({ signIn, otpUrl }) {
  const [method,setMethod]=useState(otpUrl?"phone":"legacy");
  const [contact,setContact]=useState(""), [code,setCode]=useState("");
  const [notice,setNotice]=useState(""), [error,setError]=useState("");
  const [busy,setBusy]=useState(false), [sent,setSent]=useState(false);
  const [until,setUntil]=useState(0), [seconds,setSeconds]=useState(0);
  useEffect(() => {
    if (!until) return;
    const tick=()=>setSeconds(Math.max(0,Math.ceil((until-Date.now())/1000)));
    tick();
    const timer=setInterval(tick,1000);
    return ()=>clearInterval(timer);
  },[until]);
  function change(next) {
    setMethod(next);setContact("");setCode("");setNotice("");setError("");setSent(false);setSeconds(0);setUntil(0);
  }
  async function run(event,verify) {
    event?.preventDefault();
    if (busy || (!verify && seconds>0)) return;
    const address=normalizeOtpContact(method,contact);
    if (!address) {setError("请填写有效的"+otpChannels[method]+"。");return;}
    setBusy(true);setError("");
    try {
      if (verify) await signIn({method:"otp",channel:method,contact:address,code});
      else {
        const response=await fetch(otpUrl,{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"send",mode:"login",channel:method,contact:address})});
        const data=await response.json().catch(()=>({}));
        if (!response.ok) throw new Error(data.error||otpUnavailable);
        setNotice(data.message||otpSent);setSent(true);setCode("");setSeconds(60);setUntil(Date.now()+60_000);
      }
    } catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }
  return <>
    {otpUrl && <div className="ym-co-form-actions" role="group" aria-label="选择登录方式">
      {[["phone","短信验证码"],["email","邮箱验证码"],["legacy","原用户名和密码"]].map(([key,label])=>
        <button type="button" key={key} className="ym-co-secondary" aria-pressed={method===key}
          disabled={busy} onClick={()=>change(key)}>{label}</button>)}
    </div>}
    {method==="legacy" ? <Form label="登录" run={signIn}>
      <label>依门账号<input name="account" required maxLength={254} autoComplete="username"/></label>
      <label>密码<input name="password" type="password" required maxLength={512} autoComplete="current-password"/></label>
      {otpUrl && <p className="ym-co-muted">已在主站绑定手机号或邮箱后，请使用验证码登录。</p>}
    </Form> : <form className="ym-co-form" aria-busy={busy} onSubmit={event=>run(event,sent)}>
      <fieldset disabled={busy}>
        <label>{otpChannels[method]}<input required value={contact} type={method==="phone"?"tel":"email"}
          autoComplete={method==="phone"?"tel":"email"} maxLength={method==="phone"?32:254} onChange={e=>{
            setContact(e.target.value);setCode("");setSent(false);setNotice("");setError("");
          }}/></label>
        {sent && <label>6 位验证码<input name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,""))}/></label>}
        <FormStatus error={error} message={notice}/>
        <div className="ym-co-form-actions">
          <button type="button" className={sent?"ym-co-secondary":"ym-co-primary"} disabled={seconds>0}
            onClick={()=>run(null,false)}>{seconds>0?seconds+" 秒后可重发":sent?"重新发送":"发送验证码"}</button>
          {sent && <button className="ym-co-primary" type="submit">验证并登录</button>}
        </div>
        <p className="ym-co-muted">验证码只用于登录已有依门账号。注册和更换联系方式请到依门主站。</p>
      </fieldset>
    </form>}
    <div className="ym-co-account-links">
      <a href={navigationPasswordRecovery} target="_blank" rel="noreferrer">找回密码</a>
      <a href={navigationAccountSettings} target="_blank" rel="noreferrer">主站账号安全</a>
    </div>
  </>;
}

function Form({ run, label, inviteActions, disabled, children }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (busy || disabled) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget, event.nativeEvent.submitter));
    setBusy(true);
    setError("");
    try { await run(fields); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <form className="ym-co-form" onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy || disabled}>{children}
      <FormStatus error={error}/>
      <div className="ym-co-form-actions">
        <Button variant="primary" type="submit">{busy ? "处理中…" : label}</Button>
        {inviteActions && <>
          <button className="ym-co-quiet" type="submit" name="action" value="revoke">撤销未用邀请</button>
          <button className="ym-co-quiet" type="submit" name="action" value="suspend">停用成员</button>
        </>}
      </div>
    </fieldset>
  </form>;
}

function RepliesToMe({ state, openPost, request }) {
  const owner = state.user.id;
  // #303 与站内通知共用已读状态：服务端标出有未读通知的回复，点开后标为已读。
  const [unread, setUnread] = useState(() => new Set());
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    request("/api/community/feed/replies?limit=50", undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setUnread(new Set(data.items.filter(item => item.unread).map(item => item.id))); })
      .catch(() => {});
    return () => controller.abort();
  }, [request]);
  function open(post, reply) {
    if (unread.has(reply)) request("/api/community/inbox/read", {replies:[reply]}).catch(() => {});
    openPost(post, "reply-" + reply);
  }
  const threads = state.posts.flatMap(post => {
    const ownReplies = new Set(post.replies.filter(reply => reply.owner === owner).map(reply => reply.id));
    const incoming = post.replies.filter(reply => reply.owner !== owner &&
      (reply.parent ? ownReplies.has(reply.parent) : post.owner === owner));
    return incoming.length ? [{ post, incoming: incoming.reverse() }] : [];
  }).sort((a,b) => b.post.lastActivityAt - a.post.lastActivityAt);

  return threads.length ? <div className="ym-co-queue">
        {threads.map(({ post, incoming }) => <section className="ym-co-queue-item" key={post.id}>
          <h3>{post.title}</h3>
          {incoming.map(reply => <button type="button" className="ym-co-related" key={reply.id}
            onClick={() => open(post.id, reply.id)}>
            <strong>{unread.has(reply.id) && <span className="ym-co-unread-dot" aria-label="未读"/>}
              {reply.authorName || state.profiles[reply.author]?.name || "社区成员"} 回复了你</strong>
            <small>{reply.date}</small>
            <span className="ym-co-excerpt">{reply.body}</span>
          </button>)}
        </section>)}
  </div> : <p className="ym-co-muted">有同学回复你时，会显示在这里。</p>;
}

export function JoinIdentity({ user }) {
  const number = useRef(null);
  const [copyStatus,setCopyStatus] = useState("");
  const value = user.joinCode || user.id;
  const label = user.joinCode ? "加入代码" : "加入编号";
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus("已复制" + label + "。");
    } catch {
      number.current.focus();
      number.current.select();
      setCopyStatus("已选中编号，可以手动复制。");
    }
  }
  return <>
    {user.uid && <p>依门 UID <strong>{user.uid}</strong></p>}
    {user.accountNumbersUnavailable && <p>加入代码暂时无法读取，可先使用原加入编号。</p>}
    <label className="ym-co-code">我的{label}
      <input ref={number} value={value} readOnly onFocus={event => event.currentTarget.select()} />
    </label>
    <Button variant="quiet" onClick={copyNumber}>{user.joinCode ? "复制加入代码" : "复制编号"}</Button>
    <FormStatus message={copyStatus}/>
  </>;
}

export function VerificationForm({ user, code, verify, showIdentity = true }) {
  return <>
    <p>{code ? "确认加入后即可读帖和发言。" : "把" + (user.joinCode ? "加入代码" : "加入编号") + "发给邀请人，再填写对方发给你的邀请码。"}</p>
    {showIdentity && <JoinIdentity user={user}/>}
    <Form run={verify} label="确认加入">
      <label>邀请码<input name="code" defaultValue={code || ""} autoComplete="one-time-code" autoCapitalize="characters"
        spellCheck={false} required maxLength={24}/></label>
    </Form>
  </>;
}

const stateLabels = {
  allow:"已发布", review:"待复核", revise:"需修改", withdrawn:"已撤回", hidden:"已下架", closed:"原帖或上级回复已撤下",
};

function MyPosts({ notices, revise, withdraw, openPost }) {
  if (!notices.length) return <p className="ym-co-muted">你还没有发过帖子或回复。</p>;
  return <div className="ym-co-queue">
      {notices.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h3>{item.title}{item.type === "reply" ? " · 回复" : ""}</h3>
        <p><strong>{stateLabels[item.decision]}</strong></p>
        {["review","revise"].includes(item.decision) && item.reason && <p>{item.reason}</p>}
        <small>{item.date?.split("T")[0]}</small>
        {["review","revise"].includes(item.decision) && <p className="ym-co-queue-text">{item.body}</p>}
        {item.decision === "allow" && <button type="button" className="ym-co-quiet"
          onClick={() => openPost(item.post,item.type === "reply" ? "reply-" + item.id : "")}>查看发言</button>}
        {item.decision === "revise" && <button type="button" className="ym-co-quiet"
          onClick={() => revise(item)}>修改后重提</button>}
        {item.decision === "review" && <button type="button" className="ym-co-quiet"
          onClick={() => withdraw(item)}>撤回</button>}
      </section>)}
    </div>;
}

function MyReports({ request }) {
  const [records,setRecords] = useState(null);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request("/api/community/reports/mine",undefined,controller.signal)
      .then(data => { if (!controller.signal.aborted) setRecords(data.reports); })
      .catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [attempt,request]);
  if (error) return <><FormStatus error={error}/><Button onClick={() => {
    setError(""); setAttempt(attempt+1);
  }}>重试</Button></>;
  if (!records) return <p role="status">正在加载举报记录…</p>;
  if (!records.length) return <p className="ym-co-muted">你还没有提交过举报。</p>;
  return <div className="ym-co-queue">{records.map(item => <section className="ym-co-queue-item" key={item.id}>
    <h3>{reportReasons[item.reason] || "内容举报"}</h3>
    <p>{item.closed ? item.action === "report_hidden" ? "已处理，内容已下架" : "已处理" : "等待审核员处理"}</p>
    <small>提交于 {item.date?.replace("T"," ").slice(0,16)}</small>
    {item.resolvedAt && <p className="ym-co-muted">处理于 {item.resolvedAt.replace("T"," ").slice(0,16)}</p>}
  </section>)}</div>;
}

export function ActivityDialog({ state, close, openPost, revise, withdraw, request, readFeed }) {
  const [view, setView] = useState("replies");
  return <Dialog title="我的动态" close={close}>
    <div className="ym-co-activity-switch" role="group" aria-label="动态类型">
      <button type="button" className="ym-co-secondary" aria-pressed={view === "replies"} onClick={() => setView("replies")}>回复我的</button>
      <button type="button" className="ym-co-secondary" aria-pressed={view === "posts"} onClick={() => setView("posts")}>我的发言</button>
      <button type="button" className="ym-co-secondary" aria-pressed={view === "reports"} onClick={() => setView("reports")}>我的举报</button>
    </div>
    <div className="ym-co-activity-content">
      {view === "replies" && (readFeed ? <ServerRepliesToMe request={readFeed} openPost={openPost}/>
        : <RepliesToMe state={state} openPost={openPost}/>)}
      {view === "posts" && <MyPosts notices={state.notices} openPost={openPost} revise={revise} withdraw={withdraw}/>}
      {view === "reports" && <MyReports request={request}/>}
    </div>
  </Dialog>;
}

export function CircleDialog({ close, create }) {
  return <Dialog title="创建圈子" close={close}>
    <p className="ym-co-muted">可以按课程、科研方向或项目建圈。所有试点成员都能看到，发帖时可选择发布到这个圈子。</p>
    <Form label="创建圈子" run={create}>
      <label>圈子名称<input name="name" required minLength={2} maxLength={30}/></label>
      <label>简介（选填）<textarea name="description" rows={3} maxLength={120}/></label>
    </Form>
  </Dialog>;
}

const inviteStatuses = {
  available:"尚未发放邀请", member:"已加入试点", pending:"等待兑换", inactive:"暂无有效邀请或资格",
  application:"已有站内邀请",
};
const inviteActions = {issue:"生成邀请链接",replace:"换发邀请",revoke:"撤销未用邀请",suspend:"停用成员"};
const inviteEffects = {
  replace:"生成新码后，原邀请码会失效。",
  revoke:"撤销后，此账号将无法接受这份邀请。",
  suspend:"停用后，此账号将失去社区试点资格。",
};

function InviteLookup({ invite, update }) {
  const [found, setFound] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [acting, setActing] = useState(false);
  function forget() {
    setFound(null);
    update(null);
  }
  async function lookup({account}) {
    forget();
    const result = await invite({account,action:"status"});
    const target = invitationTarget(account);
    const label = target.uid ? "UID " + formatUid(target.uid) : target.joinCode
      ? "加入代码 " + formatJoinCode(target.joinCode) : "原加入编号末八位 " + target.owner.slice(-8);
    setFound({account,label,...result});
  }
  async function act(action) {
    setActing(true);
    try {
      const result = await invite({account:found.account,action:action === "replace" ? "issue" : action});
      setFound({...found,status:result.code ? "pending" : "inactive",expiresAt:result.expiresAt});
      update(result);
      setConfirmation(null);
    } finally {
      setActing(false);
    }
  }
  return <>
    <Form label="查询状态" run={lookup} disabled={acting}>
      <label>加入代码、UID 或旧加入编号
        <input name="account" required maxLength={80} autoComplete="off" spellCheck={false} onChange={forget}/>
      </label>
    </Form>
    {found && <section className="ym-co-queue-item">
      <strong>{found.label}</strong>
      <p role="status">{inviteStatuses[found.status]}</p>
      {["pending","application"].includes(found.status) && <p>兑换截止 {new Intl.DateTimeFormat("zh-CN",{
        timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short",
      }).format(found.expiresAt)}（北京时间）</p>}
      {["available","inactive"].includes(found.status) &&
        <Form label={inviteActions.issue} run={() => act("issue")}/>}
      <div className="ym-co-form-actions">
        {found.status === "pending" && <>
          <Button onClick={() => setConfirmation("replace")}>{inviteActions.replace}</Button>
          <Button onClick={() => setConfirmation("revoke")}>{inviteActions.revoke}</Button>
        </>}
        {found.status === "application" &&
          <Button onClick={() => setConfirmation("revoke")}>{inviteActions.revoke}</Button>}
        {found.status === "member" && !found.mentor &&
          <Button onClick={() => setConfirmation("suspend")}>{inviteActions.suspend}</Button>}
      </div>
    </section>}
    {confirmation && <Dialog title={inviteActions[confirmation]} close={() => setConfirmation(null)} busy={acting}>
      <p>{found.label}</p>
      <p>{inviteEffects[confirmation]}</p>
      <Form label={"确认" + inviteActions[confirmation]} run={() => act(confirmation)}/>
    </Dialog>}
  </>;
}

export function ReviewPanel({ items, invite, review, renew, dismiss, hide, restore, error, identity }) {
  const [issued, setIssued] = useState(null);
  const [copyStatus, setCopyStatus] = useState("");
  function updateInvitation(result) {
    setIssued(result);
    setCopyStatus("");
  }
  const inviteUrl = issued?.code ? new URL("/#invite=" + issued.code, window.location.origin).href : "";
  async function copyInvite() {
    try {
      await navigator.clipboard.writeText([
        "依门社区内部试点",inviteUrl,
        "用提供加入编号时的依门账号登录，再确认加入。邀请 7 天内有效，可用一次。",
      ].join("\n"));
      setCopyStatus("邀请函已复制。");
    } catch {
      setCopyStatus("点邀请链接输入框可选中并复制。");
    }
  }
  const [current, setCurrent] = useState(identity?.applicationId ? "identity" : "invites");
  const { refresh, refreshing, loadPage, decide } = review;
  const sections = [["invites","邀请与成员"],["renewals","续期申请"],["pending","风险审核"],["reports","举报队列"],["processed","已处理举报"]];
  if (identity) sections.splice(1,0,["identity","身份核验"]);
  return <section className="ym-co-panel ym-co-aside ym-co-review" aria-labelledby="ym-co-review-title">
    <div className="ym-review-row-head">
      <h1 id="ym-co-review-title">审核台</h1>
      <Button onClick={refresh} disabled={refreshing}>{refreshing ? "正在刷新…" : "刷新队列"}</Button>
    </div>
    <nav className="ym-co-hero-actions" aria-label="审核台版块">
      {sections.map(([id,label]) => <Button key={id} aria-pressed={id===current}
        onClick={() => setCurrent(id)}>{label}</Button>)}
    </nav>
    <FormStatus error={error}/>
    <section className="ym-co-invite" aria-label="邀请与成员" hidden={current!=="invites"}>
      {items.mentorAccess != null && <section className="ym-co-mentor-access" aria-labelledby="ym-co-mentor-access-title">
        <h3 id="ym-co-mentor-access-title">宗主试点资格</h3>
        <p role="status">{items.mentorAccess ? "已开通。宗主可用原依门账号直接进入，直至停用。" : "预开通后，宗主用原依门账号登录即可加入试点。"}</p>
        <Form label={items.mentorAccess ? "停用宗主资格" : "预开通宗主"} run={() =>
          invite({action:items.mentorAccess ? "stop-mentor" : "open-mentor"})}/>
      </section>}
      {items.accountNumbersEnabled ? <InviteLookup invite={invite} update={updateInvitation}/> :
        <Form label="生成邀请链接" inviteActions run={async fields => {
          updateInvitation(null);
          updateInvitation(await invite(fields));
        }}>
          <label>对方的加入编号<input name="account" required minLength={64} maxLength={64} autoComplete="off" /></label>
        </Form>}
      {inviteUrl && <>
        <label className="ym-co-code">邀请链接<input value={inviteUrl} readOnly onFocus={event => event.currentTarget.select()}/></label>
        <p>请私发给对方。打开链接，用提供编号的依门账号登录后确认加入。7 天内可用一次。</p>
        <button type="button" className="ym-co-quiet" onClick={copyInvite}>复制邀请函</button>
        {copyStatus && <p role="status">{copyStatus}</p>}
      </>}
      {issued?.revoked && <p role="status">未用邀请已撤销。</p>}
      {issued?.suspended && <p role="status">已停用该成员的试点资格。</p>}
      {items.accountNumbersEnabled && <BatchInvitations invite={invite}/>}
    </section>
    <section className="ym-co-panel" aria-label="续期申请" hidden={current!=="renewals"}>
      {(items.renewals ?? []).length === 0 ? <p className="ym-co-muted">没有待处理的续期申请。</p> :
        <ul className="ym-co-notifications">
          {(items.renewals ?? []).map(item => <li key={item.owner}>
            <div className="ym-co-review-decision">
              <p><strong>{item.name || "未命名成员"}</strong>
                {item.expiresAt ? ` · 当前到期 ${new Date(Number(item.expiresAt)).getMonth() + 1} 月 ${new Date(Number(item.expiresAt)).getDate()} 日` : " · 无有效资格"}
                {item.requestedAt ? ` · 申请于 ${String(item.requestedAt).slice(0, 10)}` : ""}</p>
              {item.reason && <p className="ym-co-muted">理由：{item.reason}</p>}
              {!renew ? null : <div className="ym-co-hero-actions">
                <Button onClick={() => renew(item.owner, "extend")}>延长 30 天</Button>
                <Button onClick={() => renew(item.owner, "reject")}>拒绝</Button>
              </div>}
            </div>
          </li>)}
        </ul>}
    </section>
    {current==="identity" && identity && <IdentityMailRequest.Provider value={items.identityMailEnabled ? identity.request : null}>
      <IdentityReviewQueue {...identity}/>
    </IdentityMailRequest.Provider>}
    {current==="pending" && <PendingQueue items={items.pending} review={decide}
      cursor={items.cursors?.pending} load={cursor => loadPage("pending",cursor)} refreshing={refreshing}/>}
    {current==="reports" && <ReportsQueue items={items.reports} dismiss={dismiss} hide={hide}
      cursor={items.cursors?.reports} load={cursor => loadPage("reports",cursor)} refreshing={refreshing}/>}
    {current==="processed" && <ProcessedReports items={items.processed ?? []} restore={restore} dismiss={dismiss}
      cursor={items.cursors?.processed} load={cursor => loadPage("processed",cursor)} refreshing={refreshing}/>}
  </section>;
}

export function ContentDialog({ action, close, submit }) {
  const title = { report:"举报发言", withdraw:"撤回发言", hide:"下架发言", restore:"恢复发言" }[action];
  return <Dialog title={title} close={close}>
    <Form run={submit} label={action === "report" ? "提交举报" : "确认" + title.slice(0,2)}>
      {action === "report" && <label>举报原因<select name="reason" required defaultValue="">
        <option value="" disabled>请选择</option>
        {Object.entries(reportReasons).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {action === "withdraw" && <p>撤回后，这条发言及其相关回复将从社区隐藏。</p>}
      {["hide","restore"].includes(action) && <label>{action === "hide" ? "下架原因" : "恢复原因"}<input name="reason" required maxLength={180}/></label>}
    </Form>
  </Dialog>;
}
