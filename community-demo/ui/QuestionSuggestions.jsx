import React, { useEffect, useId, useMemo, useState } from "react";
import { request } from "./community-client.js";
import { pageUrl } from "./pageUrl.js";
import { indexSuggestionPosts, questionSuggestions, questionTerms, suggestionCandidates, suggestionQuery } from "./question-suggestions.js";

export function QuestionSuggestions({ title, posts, serverAvailable }) {
  const heading=useId();
  const [remote,setRemote]=useState(null);
  const terms=useMemo(()=>questionTerms(title),[title]);
  // 服务端不可用（state.feedQueryAvailable 为假）时这里返回 null，不会发请求，提示只用本地帖子。
  const params=useMemo(()=>suggestionQuery(serverAvailable,terms),[serverAvailable,terms]);
  const query=params?.toString() ?? "";
  useEffect(()=>{
    if (!params) return undefined;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      request("/api/community/posts?"+params,undefined,controller.signal)
        .then(result=>{if (!controller.signal.aborted) setRemote({query:params.toString(),posts:result.posts ?? []});})
        .catch(()=>{/* 远程失败时保留本地匹配的提示。 */});
    },260);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[params]);
  const candidates=useMemo(()=>suggestionCandidates(posts,remote,query),[posts,remote,query]);
  // 归一化后的标题/正文按帖子缓存；按键只重算打分，不重扫正文。
  const index=useMemo(()=>indexSuggestionPosts(candidates),[candidates]);
  const matches=useMemo(()=>questionSuggestions(candidates,title,terms,index),[candidates,title,terms,index]);
  if (!terms.length || !matches.length) return null;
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
