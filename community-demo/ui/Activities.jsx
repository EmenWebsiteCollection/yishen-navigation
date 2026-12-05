import React, { useEffect, useRef, useState } from "react";
import { navigationAccountSettings } from "../shared/routes.js";
import { Button, Dialog, FormStatus, StatePanel } from "./CommunityUI.jsx";
import { pageUrl } from "./pageUrl.js";
import { errorMessage } from "./error-message.js";

const root="/api/community/activities";
const time=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short"});

function PhoneSettings() {
  return <p>报名和发布活动需要已验证手机号。 <a href={navigationAccountSettings} target="_blank" rel="noreferrer">前往账号安全</a></p>;
}

function NewActivity({ close, publish }) {
  const token=useRef("");
  const running=useRef(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event) {
    event.preventDefault();
    if (running.current) return;
    const data=new FormData(event.currentTarget);
    const startsAt=new Date(data.get("startsAt"));
    if (!Number.isFinite(startsAt.getTime()) || startsAt.getTime()<=Date.now()) {
      setError("请选择尚未开始的活动时间。");
      return;
    }
    const fields={type:"activity",title:data.get("title"),body:data.get("body"),startsAt:startsAt.toISOString(),
      capacity:Number(data.get("capacity"))};
    running.current=true;
    setBusy(true);
    setError("");
    try {
      token.current ||= crypto.randomUUID();
      await publish(fields,token.current);
      close();
    } catch (cause) {setError(errorMessage(cause));}
    finally {running.current=false;setBusy(false);}
  }
  return <Dialog title="发布活动" close={close} busy={busy}>
    <form className="ym-co-form" onSubmit={submit} onChange={()=>{token.current="";}}>
      <label>活动标题<input name="title" required maxLength={90} disabled={busy}/></label>
      <label>活动说明<textarea name="body" required maxLength={4000} rows={5} disabled={busy}/></label>
      <label>开始时间（当前设备时区）<input name="startsAt" type="datetime-local" required disabled={busy}/></label>
      <label>报名名额<input name="capacity" type="number" min={1} max={500} defaultValue={20} required disabled={busy}/></label>
      <FormStatus error={error}/>
      <Button type="submit" variant="primary" disabled={busy}>{busy ? "发布中…" : "确认发布"}</Button>
    </form>
  </Dialog>;
}

function ActivityFacts({ item }) {
  return <p><time dateTime={item.startsAt}>{time.format(new Date(item.startsAt))}</time>（北京时间） · 已报名 {item.registered}/{item.capacity}
    {item.started ? " · 已开始" : item.registered>=item.capacity ? " · 已满" : ""}
    {item.myRegistration && " · 你已报名"}
  </p>;
}

export function ActivityBoard({ request, openPost, publish, back }) {
  const [board,setBoard]=useState(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [compose,setCompose]=useState(false);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setError("");
    request(root,undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setBoard(data);})
      .catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[request,revision]);
  async function more() {
    setLoading(true);
    setError("");
    try {
      const result=await request(root+"?cursor="+encodeURIComponent(board.cursor));
      setBoard(previous=>({...result,items:[...previous.items,...result.items]}));
    } catch (cause) {setError(errorMessage(cause));}
    finally {setLoading(false);}
  }
  return <main className="ym-co-page-stack">
    <Button variant="quiet" className="ym-profile-back" onClick={back}>← 返回社区</Button>
    <section className="ym-co-panel ym-co-aside" aria-labelledby="ym-activities-title">
      <h1 id="ym-activities-title">活动招募</h1>
      {board?.phoneVerified && <Button variant="primary" onClick={()=>setCompose(true)}>发布活动</Button>}
      {board && !board.phoneVerified && <PhoneSettings/>}
      {!board && !error && <p role="status">正在读取活动…</p>}
      {board && !board.items.length && <p>暂无活动。</p>}
      <div className="ym-co-queue">{board?.items.map(item=><article className="ym-co-queue-item" key={item.id}>
        <h2><a href={pageUrl("/forum/"+encodeURIComponent(item.id))} onClick={event=>{
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button!==0) return;
          event.preventDefault();openPost(item.id);
        }}>{item.title}</a></h2>
        <ActivityFacts item={item}/>
        <p>{item.excerpt}</p>
      </article>)}</div>
      <FormStatus error={error}/>
      {error && !board && <Button onClick={()=>refresh(value=>value+1)}>重试</Button>}
      {board?.cursor && <Button disabled={loading} onClick={more}>{loading ? "正在加载…" : "更多活动"}</Button>}
    </section>
    {compose && <NewActivity close={()=>setCompose(false)} publish={publish}/>}
  </main>;
}

export function ActivityRegistration({ id, request }) {
  const path=root+"/"+encodeURIComponent(id);
  const [item,setItem]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    request(path,undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setItem(data);})
      .catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[path,request,revision]);
  async function register(registered) {
    setBusy(true);
    setError("");
    try {setItem(await request(path+"/registration",{registered}));}
    catch (cause) {
      setError(errorMessage(cause));
      refresh(value=>value+1);
    } finally {setBusy(false);}
  }
  if (!item) return <StatePanel title={error ? "活动信息暂不可用" : "正在读取活动信息…"}
    kind={error ? "error" : "loading"} message={error}>
    {error && <Button onClick={()=>{setError("");refresh(value=>value+1);}}>重试</Button>}
  </StatePanel>;
  const canRegister=!item.started && item.registered<item.capacity && item.phoneVerified;
  return <section aria-label="活动报名" className="ym-co-panel ym-co-aside">
    <h2>活动报名</h2>
    <ActivityFacts item={item}/>
    {!item.phoneVerified && !item.myRegistration && !item.started && <PhoneSettings/>}
    {!item.started && (canRegister || item.myRegistration) && <Button variant="primary" disabled={busy}
      onClick={()=>register(!item.myRegistration)}>{item.myRegistration ? "取消报名" : "报名参加"}</Button>}
    <FormStatus error={error}/>
  </section>;
}
