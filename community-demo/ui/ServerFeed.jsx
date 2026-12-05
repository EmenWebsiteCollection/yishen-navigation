import React, { useCallback, useEffect, useRef, useState } from "react";
import { postsForResource } from "../shared/content.js";
import { Button, FormStatus, StatePanel } from "./CommunityUI.jsx";
import { errorMessage } from "./error-message.js";

export function useCursorPages(request, endpoint, revision, {cache, delay = 0} = {}) {
  const [pages,setPages]=useState(()=>cache?.get(endpoint) ?? []);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const current=useRef(pages), task=useRef(null);
  const refresh=useRef(revision);

  const read=useCallback(async (cursor,replace)=>{
    if (!request || !endpoint || task.current) return;
    const controller=new AbortController();
    task.current=controller;
    setLoading(true);
    setError("");
    try {
      const url=new URL(endpoint,window.location.origin);
      if (cursor) url.searchParams.set("cursor",cursor);
      const data=await request(url.pathname+url.search,undefined,controller.signal);
      if (controller.signal.aborted) return;
      const existing=replace ? current.current.slice(0,-1) : current.current;
      const updated=[...existing,{cursor,data}];
      current.current=updated;
      if (cache) {
        cache.delete(endpoint);
        cache.set(endpoint,updated);
        if (cache.size>8) cache.delete(cache.keys().next().value);
      }
      setPages(updated);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (task.current===controller) {
        task.current=null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  },[request,endpoint,cache]);

  const recheck=useCallback(()=>{
    const active=current.current.at(-1);
    return read(active?.cursor ?? null,Boolean(active));
  },[read]);
  useEffect(()=>{
    const timer=setTimeout(recheck,delay);
    return ()=>{
      clearTimeout(timer);
      task.current?.abort();
      task.current=null;
    };
  },[recheck,delay]);
  useEffect(()=>{
    if (refresh.current===revision) return;
    refresh.current=revision;
    if (current.current.length) recheck();
  },[revision,recheck]);

  const next=pages.at(-1)?.data.cursor;
  return {pages,loading,error,more:next ? ()=>read(next,false) : null,recheck};
}

function collect(pages, field) {
  const items=new Map();
  for (const {data} of pages) for (const item of data[field] ?? []) items.set(item.id,item);
  return [...items.values()];
}

export function ServerFeed({ request, endpoint, revision, cache, query, render }) {
  const feed=useCursorPages(request,endpoint,revision,{cache,delay:query ? 170 : 0});
  const posts=collect(feed.pages,"posts");
  const matches={};
  for (const {data} of feed.pages) for (const post of data.posts) matches[post.id]=data.matches?.[post.id];
  if (!feed.pages.length) return <StatePanel title={feed.error ? "帖子列表暂不可用" : "正在读取帖子…"}
    kind={feed.error ? "error" : "loading"} message={feed.error}>
    {feed.error && <Button onClick={feed.recheck}>重试</Button>}
  </StatePanel>;
  const backToTop=()=>{
    document.getElementById("ym-co-results")?.focus();
    window.scrollTo({top:0,behavior:"smooth"});
  };
  return <>
    {render(posts,{matches,more:Boolean(feed.more)})}
    <div className="ym-co-post-more">
      {/* 服务端分页绕过了 PostResults，这里补回它原有的两处可访问性要素：
          role="status" 的已显示篇数播报，以及「返回列表顶部」。 */}
      <p role="status">{feed.loading ? "正在加载更多帖子…"
        : feed.more ? `已显示 ${posts.length} 篇帖子，还有更早的帖子` : `已显示 ${posts.length} 篇帖子`}</p>
      <FormStatus error={feed.error}/>
      {feed.error && <Button disabled={feed.loading} onClick={feed.recheck}>刷新当前页</Button>}
      {feed.more && <Button disabled={feed.loading} aria-busy={feed.loading || undefined} onClick={feed.more}>
        {feed.loading ? "正在加载…" : posts.length ? "显示更多帖子" : "继续查找"}
      </Button>}
      <Button variant="quiet" onClick={backToTop}>返回列表顶部</Button>
    </div>
  </>;
}

const recentDate=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"long",day:"numeric"});

// 服务端回的是 COALESCE(r.published,r.date)，历史数据里可能为空。
// 直接 new Date(空值) 会得到 1970，非法字符串则得到 Invalid Date 并让 format 抛 RangeError，
// 所以先判空、再确认能解析，最后才交给上面的格式化函数。
function recentDateLabel(value) {
  if (!value) return "";
  const time=new Date(value);
  if (Number.isNaN(time.getTime())) return "";
  return recentDate.format(time);
}

export function ServerRepliesToMe({ request, openPost }) {
  const feed=useCursorPages(request,"/api/community/feed/replies");
  const items=collect(feed.pages,"items");
  return <div className="ym-co-queue">
    {items.map(reply=><section className="ym-co-queue-item" key={reply.id}>
      <h3>{reply.title}</h3>
      <button className="ym-co-related" type="button" onClick={()=>openPost(reply.post,"reply-"+reply.id)}>
        <strong>{reply.authorName} 回复了你</strong>
        <small>{recentDateLabel(reply.date)}</small>
        <span className="ym-co-excerpt">{reply.body}</span>
      </button>
    </section>)}
    {!items.length && !feed.error && <p>{feed.pages.length ? "有同学回复你时，会显示在这里。" : "正在读取回复…"}</p>}
    <FormStatus error={feed.error}/>
    {feed.error && <Button onClick={feed.recheck} disabled={feed.loading}>重试</Button>}
    {feed.more && <Button onClick={feed.more} disabled={feed.loading}>{feed.loading ? "正在加载…" : "加载更多回复"}</Button>}
  </div>;
}

export function RelatedResourcePosts({ request, resource, posts, exclude, openPost }) {
  const endpoint="/api/community/posts?"+new URLSearchParams({view:"all",resource});
  const feed=useCursorPages(request,endpoint);
  const related=postsForResource(request ? collect(feed.pages,"posts") : posts,resource,exclude);
  return <>
    {related.map(post=><button type="button" className="ym-co-related" key={post.id}
      onClick={event=>openPost(post.id,post.resource===resource ? "" : "reply-"+post.replies.find(reply=>reply.resource===resource).id,event.currentTarget)}>
      {post.title}
    </button>)}
    {!related.length && !feed.error && <p>{request && !feed.pages.length ? "正在读取相关讨论…" : "暂无相关帖子。"}</p>}
    <FormStatus error={feed.error}/>
    {feed.error && <Button onClick={feed.recheck} disabled={feed.loading}>重试</Button>}
    {feed.more && <Button onClick={feed.more} disabled={feed.loading}>更多相关讨论</Button>}
  </>;
}
