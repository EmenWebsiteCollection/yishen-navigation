import React, { useEffect, useId, useMemo, useState } from "react";
import { request } from "./community-client.js";
import { pageUrl } from "./pageUrl.js";
import { questionSuggestions, questionTerms } from "./question-suggestions.js";

export function QuestionSuggestions({ title, posts, serverAvailable }) {
  const heading=useId();
  const [remote,setRemote]=useState(null);
  const terms=useMemo(()=>questionTerms(title),[title]);
  const query=terms[0];
  useEffect(()=>{
    if (!serverAvailable || !query) return;
    const controller=new AbortController();
    const params=new URLSearchParams({view:"question",sort:"replies",limit:"8",q:query});
    const timer=setTimeout(()=>{
      request("/api/community/posts?"+params,undefined,controller.signal)
        .then(result=>{if (!controller.signal.aborted) setRemote({query,posts:result.posts});})
        .catch(()=>{/* The form keeps its locally available suggestions. */});
    },260);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[query,serverAvailable]);
  if (!query) return null;
  const candidates=new Map(posts.map(post=>[post.id,post]));
  if (serverAvailable && remote?.query===query) {
    for (const post of remote.posts) candidates.set(post.id,post);
  }
  const matches=questionSuggestions(candidates.values(),title,terms);
  if (!matches.length) return null;
  return <aside aria-labelledby={heading} className="ym-co-question-suggestions">
    <strong id={heading}>已有问答</strong>
    <ul>{matches.map(post=><li key={post.id}>
      <a href={pageUrl("/forum/"+encodeURIComponent(post.id)+(post.answers ? "#answers" : ""))}
        target="_blank" rel="noreferrer" title="在新标签页打开原帖">
        {post.title}
      </a>
      <span> · {post.answers} 个回答{post.accepted ? " · 已采纳" : ""}</span>
    </li>)}</ul>
  </aside>;
}
