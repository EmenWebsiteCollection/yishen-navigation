import React, { useEffect, useRef, useState } from "react";
import { reportReasons, safeWebUrl } from "../shared/content.js";
import {normalizeOtpContact, otpChannels, otpSent, otpUnavailable} from "../../shared/account-otp.js";

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  }, []);
  return <div className="ym-co"><dialog className="ym-co-dialog" ref={ref} aria-label={title}
    onCancel={event => {event.preventDefault(); close();}}>
    <button className="ym-co-close" onClick={close} aria-label="关闭">×</button>
    <h2>{title}</h2>{children}
  </dialog></div>;
}

export function PolicyContext({ policy }) {
  if (!policy) return null;
  const source = safeWebUrl(policy.source,true);
  return <p className="ym-co-policy">
    <strong>适用范围</strong>　{policy.school} · {policy.department} · {policy.cohort}
    {source && <>　<a href={source} rel="noopener noreferrer" target="_blank">查看政策出处 ↗</a></>}
  </p>;
}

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
    } catch (cause) {setError(cause.message||otpUnavailable);}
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
        {notice && <p role="status" className="ym-co-muted">{notice}</p>}
        {error && <p role="alert" className="ym-co-notice">{error}</p>}
        <div className="ym-co-form-actions">
          <button type="button" className={sent?"ym-co-secondary":"ym-co-primary"} disabled={seconds>0}
            onClick={()=>run(null,false)}>{seconds>0?seconds+" 秒后可重发":sent?"重新发送":"发送验证码"}</button>
          {sent && <button className="ym-co-primary" type="submit">验证并登录</button>}
        </div>
        <p className="ym-co-muted">验证码只用于登录已有依门账号。注册和更换联系方式请到依门主站。</p>
      </fieldset>
    </form>}
  </>;
}

function Form({ run, label, inviteActions, children }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget, event.nativeEvent.submitter));
    setBusy(true);
    setError("");
    try { await run(fields); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <form className="ym-co-form" onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy}>{children}
      {error && <p className="ym-co-notice" role="alert">{error}</p>}
      <div className="ym-co-form-actions">
        <button className="ym-co-primary" type="submit">{busy ? "处理中…" : label}</button>
        {inviteActions && <>
          <button className="ym-co-quiet" type="submit" name="action" value="revoke">撤销未用邀请</button>
          <button className="ym-co-quiet" type="submit" name="action" value="suspend">停用成员</button>
        </>}
      </div>
    </fieldset>
  </form>;
}

function RepliesToMe({ state, openPost }) {
  const owner = state.user.id;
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
            onClick={() => openPost(post.id, "reply-" + reply.id)}>
            <strong>{reply.authorName || state.profiles[reply.author]?.name || "社区成员"} 回复了你</strong>
            <small>{reply.date}</small>
            <span className="ym-co-excerpt">{reply.body}</span>
          </button>)}
        </section>)}
  </div> : <p className="ym-co-muted">有同学回复你时，会显示在这里。</p>;
}

export function VerificationDialog({ user, code, close, verify }) {
  const number = useRef(null);
  const [copyStatus,setCopyStatus] = useState("");
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(user.id);
      setCopyStatus("已复制加入编号。");
    } catch {
      number.current.focus();
      number.current.select();
      setCopyStatus("已选中编号，可以手动复制。");
    }
  }
  return <Dialog title="加入试点" close={close}>
    <p>{code ? "确认加入后即可读帖和发言。" : "把加入编号发给邀请人，再填写对方发给你的邀请码。"}</p>
    <label className="ym-co-code">我的加入编号
      <input ref={number} value={user.id} readOnly onFocus={event => event.currentTarget.select()} />
    </label>
    <button type="button" className="ym-co-quiet" onClick={copyNumber}>复制编号</button>
    {copyStatus && <span role="status">{copyStatus}</span>}
    <Form run={verify} label="确认加入">
      <label>邀请码<input name="code" defaultValue={code || ""} autoComplete="one-time-code" autoCapitalize="characters" required maxLength={24}/></label>
    </Form>
  </Dialog>;
}

const stateLabels = {
  allow:"已发布", review:"待审核", revise:"需修改", withdrawn:"已撤回", hidden:"已下架", closed:"原帖或上级回复已撤下",
};

function MyPosts({ notices, revise, withdraw, openPost }) {
  if (!notices.length) return <p className="ym-co-muted">你还没有发过帖子或回复。</p>;
  return <div className="ym-co-queue">
      {notices.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h3>{item.title}{item.type === "reply" ? " · 回复" : ""}</h3>
        <p><strong>{stateLabels[item.decision]}</strong>{item.decision === "revise" && <>　{item.reason}</>}</p>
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

export function ActivityDialog({ state, close, openPost, revise, withdraw }) {
  const [view, setView] = useState("replies");
  return <Dialog title="我的动态" close={close}>
    <div className="ym-co-activity-switch" role="group" aria-label="动态类型">
      <button type="button" className="ym-co-secondary" aria-pressed={view === "replies"} onClick={() => setView("replies")}>回复我的</button>
      <button type="button" className="ym-co-secondary" aria-pressed={view === "posts"} onClick={() => setView("posts")}>我的发言</button>
    </div>
    <div className="ym-co-activity-content">
      {view === "replies" ? <RepliesToMe state={state} openPost={openPost}/> :
        <MyPosts notices={state.notices} openPost={openPost} revise={revise} withdraw={withdraw}/>}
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

export function ReviewDialog({ items, close, invite, review, dismiss, hide, error }) {
  const [issued, setIssued] = useState(null);
  const [copyStatus, setCopyStatus] = useState("");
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
  return <Dialog title="审核台" close={close}>
    <details className="ym-co-invite">
      <summary>邀请与成员</summary>
      {items.mentorAccess != null && <section className="ym-co-mentor-access" aria-labelledby="ym-co-mentor-access-title">
        <h3 id="ym-co-mentor-access-title">宗主试点资格</h3>
        <p role="status">{items.mentorAccess ? "已开通。宗主可用原依门账号直接进入，直至停用。" : "预开通后，宗主用原依门账号登录即可加入试点。"}</p>
        <Form label={items.mentorAccess ? "停用宗主资格" : "预开通宗主"} run={() =>
          invite({action:items.mentorAccess ? "stop-mentor" : "open-mentor"})}/>
      </section>}
      <Form label="生成邀请链接" inviteActions run={async fields => {
        setIssued(null);
        setCopyStatus("");
        setIssued(await invite(fields));
      }}>
        <label>对方的加入编号<input name="account" required minLength={64} maxLength={64} autoComplete="off" /></label>
      </Form>
      {inviteUrl && <>
        <label className="ym-co-code">邀请链接<input value={inviteUrl} readOnly onFocus={event => event.currentTarget.select()}/></label>
        <p>请私发给对方。打开链接，用提供编号的依门账号登录后确认加入。7 天内可用一次。</p>
        <button type="button" className="ym-co-quiet" onClick={copyInvite}>复制邀请函</button>
        {copyStatus && <p role="status">{copyStatus}</p>}
      </>}
      {issued?.revoked && <p role="status">未用邀请已撤销。</p>}
      {issued?.suspended && <p role="status">已停用该成员的试点资格。</p>}
    </details>
    {error && <p className="ym-co-notice" role="alert">{error}</p>}
    <h3>待审核发言</h3>
    {!items.pending.length && <p>暂无待审核发言。</p>}
    <div className="ym-co-queue">
      {items.pending.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h4>{item.title}{item.post !== item.id ? " · 回复" : ""}</h4>
        <p className="ym-co-queue-text">{item.body}</p>
        <PolicyContext policy={item.policy}/>
        <small>{item.reason}</small>
        <ReviewDecision item={item} review={review}/>
      </section>)}
    </div>
    <h3>待处理举报</h3>
    {!items.reports.length && <p>暂无待处理举报。</p>}
    <div className="ym-co-queue">
      {items.reports.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h4>{item.title}{item.reply ? " · 回复" : ""}</h4>
        <p className="ym-co-queue-text">{item.body}</p>
        <small>{reportReasons[item.reason]}</small>
        <div className="ym-co-hero-actions">
          <button type="button" className="ym-co-quiet" onClick={() => dismiss(item.id)}>保留内容</button>
          <button type="button" className="ym-co-quiet" onClick={() => hide(item)}>下架</button>
        </div>
      </section>)}
    </div>
  </Dialog>;
}

function ReviewDecision({ item, review }) {
  const [reason, setReason] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function decide(verdict) {
    if (busy) return;
    if (verdict === "revise" && !reason.trim()) { setError("请填写退回原因。"); return; }
    setBusy(true);
    setError("");
    try { await review(item.id,{verdict,reason}); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <div className="ym-co-review-decision">
    <label className="ym-co-code">退回原因<input value={reason} onChange={event => setReason(event.target.value)}
      maxLength={180} disabled={busy}/></label>
    <div className="ym-co-hero-actions">
      <button type="button" className="ym-co-quiet" disabled={busy} onClick={() => decide("allow")}>通过</button>
      <button type="button" className="ym-co-quiet" disabled={busy} onClick={() => decide("revise")}>退回修改</button>
    </div>
    {error && <p className="ym-co-notice" role="alert">{error}</p>}
  </div>;
}

export function ContentDialog({ action, close, submit }) {
  const title = { report:"举报发言", withdraw:"撤回发言", hide:"下架发言" }[action];
  return <Dialog title={title} close={close}>
    <Form run={submit} label={action === "report" ? "提交举报" : "确认" + title.slice(0,2)}>
      {action === "report" && <label>举报原因<select name="reason" required defaultValue="">
        <option value="" disabled>请选择</option>
        {Object.entries(reportReasons).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {action === "withdraw" && <p>撤回后，这条发言及其相关回复将从社区隐藏。</p>}
      {action === "hide" && <label>下架原因<input name="reason" required maxLength={180}/></label>}
    </Form>
  </Dialog>;
}
