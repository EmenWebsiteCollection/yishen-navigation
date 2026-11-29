import React, { useEffect, useRef, useState } from "react";
import { reportReasons, safeWebUrl } from "../shared/content.js";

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

function Form({ run, label, children }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try { await run(fields); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <form className="ym-co-form" onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy}>{children}
      {error && <p className="ym-co-notice" role="alert">{error}</p>}
      <button className="ym-co-primary" type="submit">{busy ? "处理中…" : label}</button>
    </fieldset>
  </form>;
}

export function VerificationDialog({ user, close, verify }) {
  return <Dialog title="手机号核验" close={close}>
    <p>把核验编号发给审核员，填写对方发到受邀手机号的核验码。</p>
    <label className="ym-co-code">我的核验编号
      <input value={user.id} readOnly onFocus={event => event.currentTarget.select()} />
    </label>
    <Form run={verify} label="确认核验">
      <label>手机号核验码<input name="code" autoComplete="one-time-code" autoCapitalize="characters" required maxLength={24}/></label>
    </Form>
  </Dialog>;
}

const stateLabels = {
  allow:"已公开", review:"待审核", revise:"需修改", withdrawn:"已撤回", hidden:"已下架", closed:"原帖或上级回复已撤下",
};

export function NoticeDialog({ notices, verified, close, revise, withdraw, openPost }) {
  return <Dialog title="我的发言记录" close={close}>
    <div className="ym-co-queue">
      {notices.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h3>{item.title}{item.type === "reply" ? " · 回复" : ""}</h3>
        <p><strong>{stateLabels[item.decision]}</strong>{item.decision !== "closed" && <>　{item.reason}</>}</p>
        {["review","revise"].includes(item.decision) && <p className="ym-co-queue-text">{item.body}</p>}
        {item.decision === "allow" && <button type="button" className="ym-co-quiet"
          onClick={() => openPost(item.post,item.type === "reply" ? "reply-" + item.id : "")}>查看发言</button>}
        {item.decision === "revise" && verified && <button type="button" className="ym-co-quiet"
          onClick={() => revise(item)}>修改后重提</button>}
        {item.decision === "review" && <button type="button" className="ym-co-quiet"
          onClick={() => withdraw(item)}>撤回</button>}
      </section>)}
    </div>
  </Dialog>;
}

export function ReviewDialog({ items, close, invite, review, dismiss, hide, error }) {
  const [issued, setIssued] = useState(null);
  return <Dialog title="审核台" close={close}>
    <details className="ym-co-invite">
      <summary>给受邀同学发手机号核验码</summary>
      <Form label="生成核验码" run={async fields => {
        setIssued(null);
        setIssued(await invite(fields));
      }}>
        <label>对方的核验编号<input name="account" required minLength={64} maxLength={64} autoComplete="off" /></label>
      </Form>
      {issued && <p role="status">发送到受邀人的手机号。10 分钟内有效。<br/><code>{issued.code}</code></p>}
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
