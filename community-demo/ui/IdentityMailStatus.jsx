import React, { createContext, useContext, useEffect, useState } from "react";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { errorMessage } from "./error-message.js";

const kind={pending:"审核待办",changes:"补交提醒",approved:"批准通知"};
const status={queued:"等待发送",sending:"正在提交",submitted:"发信服务已接收",failed:"发信服务拒绝",
  unknown:"待核对发信结果",skipped:"已跳过"};
const date=new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai"});

export const IdentityMailRequest = createContext(null);

export function IdentityMailButton({ item }) {
  const request=useContext(IdentityMailRequest);
  const [open,setOpen]=useState(false);
  if (!request) return null;
  return <>
    <Button onClick={()=>setOpen(true)}>事务邮件</Button>
    {open && <IdentityMailStatus item={item} request={request} close={()=>setOpen(false)}/>}
  </>;
}

function IdentityMailStatus({ item, request, close }) {
  const path="/api/community/identity/applications/"+encodeURIComponent(item.id)+"/mail";
  const mailPath="/api/community/profile/mail";
  const [data,setData]=useState(null);
  const [preference,setPreference]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    request(path,undefined,controller.signal).then(result=>{
      if (!controller.signal.aborted) setData(result);
    }).catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[path,request,refresh]);
  useEffect(()=>{
    const controller=new AbortController();
    request(mailPath,undefined,controller.signal).then(result=>{
      if (!controller.signal.aborted) setPreference(result);
    }).catch(()=>{ /* 设置读不到不影响查看邮件记录。 */ });
    return ()=>controller.abort();
  },[mailPath,request]);

  async function toggleReminders() {
    setBusy(true);setError("");
    try {setPreference(await request(mailPath,{reminders:!preference.reminders}));}
    catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }

  async function retry(deliveryId) {
    setBusy(true);setError("");
    try {setData(await request(path,{deliveryId}));}
    catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }

  async function requeue(deliveryId) {
    setBusy(true);setError("");
    try {setData(await request(path,{deliveryId,action:"requeue-unknown"}));}
    catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }

  return <Dialog title="事务邮件记录" close={close} busy={busy}>
    <p>{item.groupName} · {item.groupNickname}</p>
    {preference && <article className="ym-co-queue-item">
      <strong>审核待办邮件提醒 · {preference.reminders ? "已开启" : "已关闭"}</strong>
      <p className="ym-co-muted">关闭后不再接收「有身份申请待审核」的提醒邮件；补交要求与批准通知属于事务性邮件，仍会照常发送。</p>
      <Button disabled={busy} onClick={toggleReminders}>{preference.reminders ? "关闭提醒邮件" : "开启提醒邮件"}</Button>
    </article>}
    {!data && !error && <p role="status">正在读取邮件记录…</p>}
    {data?.events.some(event=>event.waiting) && <p role="status">本次通知等待发信任务处理。</p>}
    {data?.items.map(delivery=><article className="ym-co-queue-item" key={delivery.id}>
      <strong>{kind[delivery.kind]} · {status[delivery.state]}</strong>
      <p>{date.format(Number(delivery.updatedAt))} · 已尝试 {delivery.attempts} 次</p>
      {delivery.retryable && <Button disabled={busy} onClick={()=>retry(delivery.id)}>重试发送</Button>}
      {delivery.requeueable && <>
        <p className="ym-co-muted">发送结果不明确：先在阿里云发信控制台核对是否已经投递，确认未投递后再重排。</p>
        <Button disabled={busy} onClick={()=>requeue(delivery.id)}>核对后重排</Button>
      </>}
    </article>)}
    {data && !data.events.some(event=>event.waiting) && !data.items.length && <p>暂无邮件记录。</p>}
    <FormStatus error={error}/>
    <Button disabled={busy} onClick={()=>{setError("");reload(value=>value+1);}}>刷新邮件记录</Button>
  </Dialog>;
}
