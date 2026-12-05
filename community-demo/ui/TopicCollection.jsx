import React, { useEffect, useId, useState } from "react";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { pageUrl } from "./pageUrl.js";
import { errorMessage } from "./error-message.js";

const topicApi = "/api/community/topics";
const topicPath = id => topicApi+"/posts/"+encodeURIComponent(id);

function TopicLink({ id, open, children }) {
  return <a href={pageUrl("/forum/"+encodeURIComponent(id))} onClick={event=>{
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button!==0) return;
    event.preventDefault();
    open(id);
  }}>{children}</a>;
}

function RoundDialog({ ending, busy, error, close, submit }) {
  return <Dialog title={ending ? "结束本轮征集" : "新建征集轮次"} close={close} busy={busy}>
    <form className="ym-co-form" onSubmit={event=>{
      event.preventDefault();
      submit(ending ? null : new FormData(event.currentTarget).get("title").trim());
    }}>
      {ending ? <p>本轮将停止接收新议题和支持。成员仍可查看和补充原帖。</p>
        : <label>轮次标题<input name="title" maxLength={60} required disabled={busy}/></label>}
      <FormStatus error={error}/>
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? "正在保存…" : ending ? "确认结束" : "创建轮次"}
      </Button>
    </form>
  </Dialog>;
}

export function TopicBoard({ request, canManage, compose, openPost }) {
  const heading=useId();
  const [board,setBoard]=useState(null);
  const [round,setRound]=useState("");
  const [sort,setSort]=useState("supports");
  const [page,setPage]=useState(1);
  const [revision,refresh]=useState(0);
  const [dialog,setDialog]=useState(null);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState("");
  const [submitError,setSubmitError]=useState("");
  const current=board?.rounds.find(item=>item.id===board.roundId);
  const hasOpen=board?.rounds.some(item=>!item.closed);

  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({sort,page:String(page)});
    if (round) params.set("round",round);
    setLoading(true);
    setLoadError("");
    request(topicApi+"?"+params,undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setBoard(data);})
      .catch(error=>{if (!controller.signal.aborted) setLoadError(errorMessage(error));})
      .finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[request,round,sort,page,revision]);

  async function changeRound(title) {
    setBusy(true);
    setSubmitError("");
    try {
      const result=dialog==="close"
        ? await request(topicApi+"/rounds/"+encodeURIComponent(current.id)+"/close",{})
        : await request(topicApi+"/rounds",{title});
      setRound(result.id);
      setPage(1);
      setDialog(null);
      refresh(value=>value+1);
    } catch (error) { setSubmitError(errorMessage(error)); }
    finally { setBusy(false); }
  }

  return <section className="ym-co-panel ym-topic-board" aria-labelledby={heading}>
    <div className="ym-topic-heading">
      <h2 id={heading}>征集轮次</h2>
      <div className="ym-co-hero-actions">
        {current && !current.closed && <Button variant="primary" disabled={loading || Boolean(loadError)}
          onClick={()=>compose("discussion",{topicRound:current.id,caption:current.title})}>提交议题</Button>}
        {canManage && board && !hasOpen && <Button disabled={loading || Boolean(loadError)}
          onClick={()=>{setSubmitError("");setDialog("open");}}>新建轮次</Button>}
        {canManage && current && !current.closed && <Button disabled={loading || Boolean(loadError)}
          onClick={()=>{setSubmitError("");setDialog("close");}}>结束本轮</Button>}
      </div>
    </div>
    {loading && <p role="status">正在读取征集榜单…</p>}
    {loadError && <><FormStatus error={loadError}/><Button onClick={()=>refresh(value=>value+1)}>重试</Button></>}
    {!loading && !loadError && !current && <p>暂无征集轮次。以往的话题仍可在下方查看。</p>}
    {current && <div className="ym-co-form">
      <div className="ym-topic-heading">
        <label>选择轮次<select value={round || current.id} disabled={loading}
          onChange={event=>{setRound(event.target.value);setPage(1);}}>
          {board.rounds.map(item=><option key={item.id} value={item.id}>{item.title}{item.closed ? "（已结束）" : ""}</option>)}
        </select></label>
        <div className="ym-co-hero-actions" aria-label="榜单排序">
          {[["supports","困惑榜"],["participants","热议榜"]].map(([value,label])=>
            <Button key={value} variant={sort===value ? "primary" : "secondary"} aria-pressed={sort===value}
              disabled={loading} onClick={()=>{setSort(value);setPage(1);}}>{label}</Button>)}
        </div>
      </div>
      {!loading && !loadError && (board.topics.length ? <ol className="ym-topic-list" start={1+(page-1)*20}>
        {board.topics.map(topic=><li key={topic.id}>
          <TopicLink id={topic.id} open={openPost}>{topic.title}</TopicLink>
          {topic.selected && <span className="ym-co-badge">宗主已选题</span>}
          <small>{topic.supports} 人支持 · {topic.participants} 人参与讨论</small>
        </li>)}
      </ol> : <p>这一页暂无议题。</p>)}
      {(page>1 || board.hasNext) && <div className="ym-co-hero-actions">
        <Button disabled={loading || page<=1} onClick={()=>setPage(value=>value-1)}>上一页</Button>
        <Button disabled={loading || !board.hasNext} onClick={()=>setPage(value=>value+1)}>下一页</Button>
      </div>}
    </div>}
    {dialog && <RoundDialog ending={dialog==="close"} busy={busy} error={submitError}
      close={()=>setDialog(null)} submit={changeRound}/>}
  </section>;
}

export function TopicThread({ postId, request, canManage, compose, openPost }) {
  const [context,setContext]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    request(topicPath(postId),undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setContext(data);})
      .catch(cause=>{if (!controller.signal.aborted) setError(errorMessage(cause));});
    return ()=>controller.abort();
  },[postId,request,revision]);

  async function change(action, fields) {
    setError("");
    setBusy(true);
    try {
      await request(topicPath(postId)+"/"+action,fields);
      setContext(await request(topicPath(postId)));
    } catch (cause) {setError(errorMessage(cause));}
    finally {setBusy(false);}
  }

  // 帖子页的议题面板是被动信息块：与征集无关、或接口不可用（例如静态试玩没有该接口）时不占位，
  // 而不是渲染一个空 section——否则帖子页会多出一条没有内容的框。
  if (error || (!context?.topic && !context?.source)) return null;
  const topic=context?.topic;
  return <section className="ym-topic-context" aria-label="相关征集议题">
    {context?.source && <p>原议题 · <TopicLink id={context.source.id} open={openPost}>{context.source.title}</TopicLink></p>}
    {topic && <>
      <p>{topic.supports} 人支持{topic.selected && " · 宗主已选题"}{topic.closed && " · 本轮已结束"}</p>
      <div className="ym-co-hero-actions">
        {!topic.closed && <Button disabled={busy} aria-pressed={topic.supported}
          onClick={()=>change("support",{supported:!topic.supported})}>{topic.supported ? "取消支持" : "支持议题"}</Button>}
        {canManage && !topic.selected && <Button disabled={busy} onClick={()=>change("select",{})}>标记为宗主选题</Button>}
        {canManage && topic.selected && !topic.answerId && <Button disabled={busy}
          onClick={()=>compose("letter",{answersTopic:postId,caption:topic.title})}>发布答疑</Button>}
        {topic.answerId && <TopicLink id={topic.answerId} open={openPost}>查看宗主答疑 · {topic.answerTitle}</TopicLink>}
      </div>
    </>}
    {error && <><FormStatus error={error}/><Button disabled={busy} onClick={()=>{setError("");refresh(value=>value+1);}}>刷新议题</Button></>}
  </section>;
}
