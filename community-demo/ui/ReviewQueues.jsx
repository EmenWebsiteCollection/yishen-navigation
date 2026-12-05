import React, { useState } from "react";
import { reportReasons } from "../shared/content.js";
import { Badge, Button, Dialog, FormStatus, PolicyContext, StatePanel } from "./CommunityUI.jsx";
import { errorMessage } from "./error-message.js";

function QueueFilter({ query, change, count, cursor }) {
  return <>
    <label className="ym-co-code">筛选已加载记录
      <input type="search" value={query} maxLength={100} onChange={event => change(event.target.value)} placeholder="搜索标题或原因"/>
    </label>
    {cursor && <p role="status" className="ym-co-muted">已加载 {count} 条，后面还有待处理记录。</p>}
  </>;
}

function matching(items, query, reasonFor = item => item.reason) {
  const keyword = query.trim().toLowerCase();
  return items.filter(item => [item.title, reasonFor(item)].some(value => value?.toLowerCase().includes(keyword)));
}

function QueueMore({ cursor, load, refreshing }) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(null);
  if (!cursor) return null;
  async function next() {
    setBusy(true);
    setError(null);
    try { await load(cursor); }
    catch (cause) { setError({cursor,message:errorMessage(cause)}); }
    finally { setBusy(false); }
  }
  return <div className="ym-co-form">
    <FormStatus error={error?.cursor === cursor ? error.message : ""}/>
    <Button onClick={next} disabled={busy || refreshing}>{busy ? "正在加载…" : "加载更多"}</Button>
  </div>;
}

function emptyQueueTitle(items, cursor, type) {
  if (items.length) return "已加载记录中没有匹配结果";
  return cursor ? "当前已加载记录已处理" : "暂无" + type;
}

export function PendingQueue({ items, review, cursor, load, refreshing }) {
  const [query, setQuery] = useState("");
  const visible = matching(items, query);
  return <section className="ym-review-workspace" aria-labelledby="ym-review-pending-title">
    <h2 id="ym-review-pending-title">待复核发言</h2>
    <p className="ym-co-muted">优先复核排在前面，同级按提交时间处理。发言通过后才会公开。</p>
    <QueueFilter query={query} change={setQuery} count={items.length} cursor={cursor}/>
    {!visible.length && <StatePanel title={emptyQueueTitle(items,cursor,"待复核发言")}/>}
    {visible.map(item => <article className="ym-co-queue-item" key={item.id}>
      <div className="ym-review-row-head">
        <h3>{item.title}{item.post !== item.id ? " · 回复" : ""}</h3>
        <Badge tone={item.level === "priority" ? "pink" : item.level === "risk" ? "amber" : undefined}>
          {item.level === "priority" ? "优先复核" : item.level === "risk" ? "风险待复核" : "历史待办"}
        </Badge>
      </div>
      <p className="ym-co-queue-text">{item.body}</p>
      <PolicyContext policy={item.policy}/>
      <small>{item.level && item.level !== "legacy" ? item.reason.split(" · ").at(-1) : item.reason}</small>
      <ReviewDecision item={item} review={review}/>
    </article>)}
    <QueueMore cursor={cursor} load={load} refreshing={refreshing}/>
  </section>;
}

function ReviewDecision({ item, review }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function decide(verdict) {
    if (busy) return;
    if (verdict === "revise" && !reason.trim()) {
      setError("请填写退回原因。");
      return;
    }
    setBusy(true);
    setError("");
    try { await review(item.id, { verdict, reason }); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <div className="ym-co-review-decision">
    <label className="ym-co-code">退回原因<input value={reason} onChange={event => setReason(event.target.value)}
      maxLength={180} disabled={busy}/></label>
    <div className="ym-co-hero-actions">
      <Button variant="quiet" disabled={busy} onClick={() => decide("allow")}>通过</Button>
      <Button variant="quiet" disabled={busy} onClick={() => decide("revise")}>退回修改</Button>
    </div>
    <FormStatus error={error}/>
  </div>;
}

export function ReportsQueue({ items, dismiss, hide, cursor, load, refreshing }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState([]);
  const [confirmation, setConfirmation] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const visible = matching(items, query, item => reportReasons[item.reason] || item.reason);
  const active = visible.filter(item => selected.includes(item.id));
  function ask(records) {
    setError("");
    setConfirmation(records);
  }
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const { done, failed } = await dismiss(confirmation.map(item => item.id));
      setSelected(previous => previous.filter(id => !done.includes(id)));
      const summary = done.length ? "已处理 " + done.length + " 条举报。" : "";
      setMessage(failed.length ? "" : summary);
      setError(failed.length ? summary + failed.length + " 条未处理：" + failed[0].message : "");
      setConfirmation([]);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <section className="ym-review-workspace" aria-labelledby="ym-review-reports-title">
    <h2 id="ym-review-reports-title">待处理举报</h2>
    <QueueFilter query={query} change={value => { setQuery(value); setSelected([]); }}
      count={items.length} cursor={cursor}/>
    {!confirmation.length && <FormStatus error={error} message={message}/>}
    {!visible.length ? <StatePanel title={emptyQueueTitle(items,cursor,"待处理举报")}/> : <>
      <div className="ym-co-hero-actions">
        <label className="ym-co-check"><input type="checkbox" checked={active.length === visible.length}
          onChange={event => setSelected(event.target.checked ? visible.map(item => item.id) : [])}/>选择当前结果</label>
        <Button disabled={!active.length} onClick={() => ask(active)}>批量结案（{active.length}）</Button>
      </div>
      <table className="ym-review-report-table" aria-label="待处理举报" role="table">
        <thead><tr><th scope="col">选择</th><th scope="col">举报内容</th><th scope="col">处理</th></tr></thead>
        <tbody>{visible.map(item => <tr key={item.id}>
          <td><input type="checkbox" aria-label={"选择举报：" + item.title} checked={selected.includes(item.id)}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(previous => checked ? [...previous, item.id] : previous.filter(id => id !== item.id));
            }}/></td>
          <td><strong>{item.title}{item.reply ? " · 回复" : ""}</strong>
            <p className="ym-co-queue-text">{item.body}</p><small>{reportReasons[item.reason] || item.reason}</small>
          </td>
          <td><div className="ym-co-hero-actions">
            <Button variant="quiet" onClick={() => ask([item])}>保留内容</Button>
            <Button variant="quiet" onClick={() => hide(item)}>下架</Button>
          </div></td>
        </tr>)}</tbody>
      </table>
    </>}
    <QueueMore cursor={cursor} load={load} refreshing={refreshing}/>
    {confirmation.length > 0 && <Dialog title="确认结案" close={() => setConfirmation([])} busy={busy}>
      <p>将关闭选中的 {confirmation.length} 条举报。结案会保留这些发言当前的状态。</p>
      <ul className="ym-review-confirm-list">{confirmation.map(item => <li key={item.id}>{item.title}</li>)}</ul>
      <FormStatus error={error}/>
      <div className="ym-co-hero-actions">
        <Button disabled={busy} onClick={() => setConfirmation([])}>取消</Button>
        <Button disabled={busy} variant="primary" onClick={confirm}>{busy ? "处理中…" : "确认结案"}</Button>
      </div>
    </Dialog>}
  </section>;
}

export function ProcessedReports({ items, restore, dismiss, cursor, load, refreshing }) {
  const [query,setQuery] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const visible = matching(items,query,item => reportReasons[item.reason] || item.reason);
  async function closeLegacy(id) {
    setBusy(true);
    setError("");
    try {
      const {failed} = await dismiss([id]);
      if (failed.length) setError(failed[0].message);
    } catch (cause) { setError(errorMessage(cause)); }
    finally {setBusy(false);}
  }
  return <section className="ym-review-workspace" aria-labelledby="ym-review-processed-title">
    <h2 id="ym-review-processed-title">已处理举报</h2>
    <QueueFilter query={query} change={setQuery} count={items.length} cursor={cursor}/>
    <FormStatus error={error}/>
    {!visible.length && <StatePanel title={emptyQueueTitle(items,cursor,"已处理举报")}/>}
    <div className="ym-co-queue">
      {visible.map(item => <section className="ym-co-queue-item" key={item.id}>
        <h3>{item.title}{item.reply ? " · 回复" : ""}</h3>
        <p>{!item.closed ? "内容当前不可见，待补记结案" : item.action === "report_hidden" ? "已下架并结案" : "已结案"}</p>
        <p className="ym-co-muted">{reportReasons[item.reason] || item.reason}</p>
        {item.explanation && <p>{item.explanation}</p>}
        <small>{item.date?.replace("T"," ").slice(0,16)}{item.operator ? " · 处理人 " + item.operator : ""}</small>
        {item.restoredAt && <p className="ym-co-muted">恢复记录 {item.restoredAt.replace("T"," ").slice(0,16)}
          {item.restoredBy ? " · 操作人 " + item.restoredBy : ""}{item.restoreReason ? " · " + item.restoreReason : ""}</p>}
        {!item.closed && <Button variant="quiet" disabled={busy || refreshing} onClick={() => closeLegacy(item.id)}>补记结案</Button>}
        {Boolean(item.closed && item.restorable) && <Button variant="quiet" onClick={() => restore(item)}>恢复发言</Button>}
      </section>)}
    </div>
    <QueueMore cursor={cursor} load={load} refreshing={refreshing}/>
  </section>;
}
