import React, { useState } from "react";
import { Button, Dialog } from "./CommunityUI.jsx";
import { Notifications } from "./Notifications.jsx";
import { ForumNotifications } from "./ForumNotifications.jsx";

// #315 统一通知中心：同一个「通知」弹窗内分「社区通知 / 身份审核」两组。
// 之前顶栏是两个入口（「通知」= 身份审核、「社区通知」= 论坛），这里合并成一个。
export function NotificationCenter({ request, close, navigate, openPost, openActivity, updateUnread,
  showForum = false, showIdentity = false }) {
  const initial = showForum ? "forum" : "identity";
  const [tab, setTab] = useState(initial);
  const tabs = [
    showForum && ["forum", "社区通知"],
    showIdentity && ["identity", "身份审核"],
  ].filter(Boolean);
  const current = tabs.some(([id]) => id === tab) ? tab : tabs[0]?.[0];
  return <Dialog title="通知" close={close}>
    {tabs.length > 1 && <div className="ym-co-hero-actions" role="tablist" aria-label="通知分类">
      {tabs.map(([id, label]) => <Button key={id} role="tab" aria-selected={current === id} aria-pressed={current === id}
        onClick={() => setTab(id)}>{label}</Button>)}
    </div>}
    {current === "forum" && <ForumNotifications embedded request={request}
      openPost={openPost} openActivity={openActivity} updateUnread={updateUnread}/>}
    {current === "identity" && <Notifications embedded request={request} navigate={navigate}/>}
  </Dialog>;
}
