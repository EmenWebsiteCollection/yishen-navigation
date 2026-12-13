import React, { useEffect, useRef, useState } from "react";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { pageUrl } from "./pageUrl.js";

// #303 社区站内通知：回答、追问、采纳和版务处理。点通知回到对应回复并标为已读。
// #315 之后与身份审核通知共用「通知」弹窗；embedded 时只渲染内容，外壳由 NotificationCenter 提供。
const time = new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai"});
const inbox = "/api/community/inbox";

function threadPath(item) {
  return "/forum/" + encodeURIComponent(item.post) + (item.anchor ? "#" + encodeURIComponent(item.anchor) : "");
}

export function ForumNotifications({ request, close, openPost, openActivity, updateUnread: update, embedded = false }) {
  const [items,setItems] = useState(null);
  const [cursor,setCursor] = useState(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  // 父组件每次渲染都会给出新的回调，放进 ref，避免列表因此重新读取。
  const latest = useRef(update);
  latest.current = update;
  const updateUnread = count => latest.current(count);

  useEffect(() => {
    const controller = new AbortController();
    request(inbox,undefined,controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setItems(data.items);setCursor(data.cursor);updateUnread(data.unread);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  },[request]);

  async function more() {
    setLoading(true);setError("");
    try {
      const data = await request(inbox + "?cursor=" + encodeURIComponent(cursor));
      setItems(current => [...current,...data.items]);setCursor(data.cursor);updateUnread(data.unread);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }
  async function markRead(fields) {
    const {unread} = await request(inbox + "/read",fields);
    updateUnread(unread);
    return unread;
  }
  async function readAll() {
    setError("");
    try {
      await markRead({all:true});
      setItems(current => current.map(item => ({...item,read:true})));
    } catch (cause) {
      setError(cause.message);
    }
  }
  function open(event, item) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    // 先跳转，标记已读失败不影响阅读；下次打开通知时仍显示未读。
    if (!item.read) markRead({ids:item.ids}).catch(() => {});
    // 被下架的帖子已看不到，转到「我的动态」查看处理结果和修改入口。
    if (item.kind === "hidden" && !item.reply) openActivity();
    else openPost(item.post,item.anchor);
  }

  const unread = items?.some(item => !item.read);
  const content = <>
    {unread && <div className="ym-co-hero-actions">
      <Button onClick={readAll}>全部标为已读</Button>
    </div>}
    <FormStatus error={error} message={loading && !items ? "正在读取通知…" : ""}/>
    {items && !items.length && <p className="ym-co-muted">有人回答、追问或采纳你的发言时，会显示在这里。</p>}
    {Boolean(items?.length) && <ul className="ym-co-notifications">
      {items.map(item => <li key={item.id} className={item.read ? "" : "ym-co-unread"}>
        <a href={pageUrl(threadPath(item))} onClick={event => open(event,item)}>
          <strong>{!item.read && <span className="ym-co-unread-dot" aria-label="未读"/>}{item.text}</strong>
          <span className="ym-co-excerpt">{item.title ?? "帖子不可查看"}</span>
          {item.reason && <small>处理理由：{item.reason}</small>}
          <small><time dateTime={item.date}>{time.format(new Date(item.date))}</time></small>
        </a>
      </li>)}
    </ul>}
    {cursor && <Button disabled={loading} onClick={more}>{loading ? "正在读取…" : "查看更早的通知"}</Button>}
  </>;
  return embedded ? content : <Dialog title="通知" close={close}>{content}</Dialog>;
}
