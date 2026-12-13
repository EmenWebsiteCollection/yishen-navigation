import React, { useEffect, useState } from "react";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { pageUrl } from "./pageUrl.js";
import { errorMessage } from "./error-message.js";

const time=new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai"});

function NoticeList({ items, navigate }) {
  return <div className="ym-co-queue">{items.map(item=><article className="ym-co-queue-item" key={item.id}>
    <h3>{item.title}</h3>
    <p><time dateTime={item.date}>{time.format(new Date(item.date))}</time></p>
    <a href={pageUrl(item.path)} onClick={event=>{
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button!==0) return;
      event.preventDefault();navigate(item.path,item.id);
    }}>{item.action}</a>
  </article>)}</div>;
}

// 身份审核通知。#315 之后与社区通知共用一个「通知」弹窗，embedded 时只渲染内容，由 NotificationCenter 提供外壳。
export function Notifications({ request, close, navigate, embedded = false }) {
  const [data,setData]=useState(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [revision,reload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");
    request("/api/community/notifications",undefined,controller.signal)
      .then(result=>{if (!controller.signal.aborted) setData(result);})
      .catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));})
      .finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[request,revision]);
  const content = <>
    <div className="ym-co-hero-actions">
      <Button disabled={loading} onClick={()=>reload(value=>value+1)}>刷新通知</Button>
    </div>
    <FormStatus error={error} message={loading ? "正在读取通知…" : ""}/>
    {data && !data.notices.length && !data.pending.length && <p>暂无需要处理的通知。</p>}
    {data && <NoticeList items={data.notices} navigate={navigate}/>}
    {Boolean(data?.pending.length) && <>
      <h2>审核待办</h2>
      <NoticeList items={data.pending} navigate={navigate}/>
    </>}
  </>;
  return embedded ? content : <Dialog title="站内通知" close={close}>{content}</Dialog>;
}
