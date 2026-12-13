import React, { useLayoutEffect, useRef, useState } from "react";
import { postsForResource, safeWebUrl } from "../shared/content.js";
import { RelatedResourcePosts } from "./ServerFeed.jsx";
import { AttachmentField } from "./AttachmentField.jsx";
import { ResourceLink } from "./PilotDialogs.jsx";
import { PolicyContext } from "./CommunityUI.jsx";
import { TopicThread } from "./TopicCollection.jsx";
import { Avatar, ProfileLink } from "./ProfilePage.jsx";
import { answerOrders, orderAnswers } from "./answerSort.js";
import "./thread.css";
import { errorMessage } from "./error-message.js";

const emptyDraft = { body: "", resource: "", token: "" };

function BodyText({text}) {
  return text.split(/(https?:\/\/[^\s<>"'，。！？、；（）【】]+)/giu).map((part, index) => {
    if (index % 2 === 0) return part;
    const url = safeWebUrl(part);
    if (url) return <a key={index} href={url} target="_blank" rel="noopener noreferrer">{part}</a>;
    return part;
  });
}

function readDrafts(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && typeof saved.entries === "object" && saved.entries) return saved;
  } catch { /* 当前窗口仍可继续输入。 */ }
  return { target: "", entries: {} };
}

function authorName(item, profiles) {
  return item.authorName || profiles[item.author]?.name || "社区成员";
}

function Byline({ item, profiles, onProfile }) {
  const profile = profiles[item.author];
  const name = authorName(item, profiles);
  return <div className="ym-co-meta">
    <Avatar name={name} tone={profile?.tone} src={item.avatarUrl}/>
    <ProfileLink id={item.profileId} onOpen={onProfile}>{name}</ProfileLink>
    {item.school && <span>{item.school}</span>}
    {item.date && <span>{item.date}</span>}
  </div>;
}

// 找到所属的首层回答，保留实际回复对象和原有时间顺序。
function groupReplies(replies) {
  const byId = new Map(replies.map(reply => [reply.id, reply]));
  const groups = new Map();
  for (const reply of replies) {
    let root = reply;
    const seen = new Set([root.id]);
    while (byId.has(root.parent) && !seen.has(root.parent)) {
      root = byId.get(root.parent);
      seen.add(root.id);
    }
    if (!groups.has(root.id)) groups.set(root.id, { root, followups: [] });
    if (root.id !== reply.id) groups.get(root.id).followups.push(reply);
  }
  return { groups: Array.from(groups.values()), byId };
}

function Resource({ item, posts, postId, open, onToggle, onRelated, readFeed }) {
  const panelId = React.useId();
  if (!item) return null;
  const related = open ? postsForResource(posts, item.id, postId) : [];
  return <div className="ym-thread-resource">
    <button type="button" className="ym-co-resource-link" aria-expanded={open} aria-controls={panelId}
      onClick={onToggle}>{item.name} <span aria-hidden="true">{open ? "−" : "＋"}</span></button>
    <div id={panelId} className="ym-thread-document" hidden={!open}>
      {item.body && <p>{item.body}</p>}
      <ResourceLink resource={item}/>
      {open && readFeed && <div><strong>相关帖子</strong><RelatedResourcePosts request={readFeed}
        resource={item.id} exclude={postId} openPost={onRelated}/></div>}
      {!readFeed && related.length > 0 && <div><strong>相关帖子</strong>{related.map(p => {
        const nextAnchor = p.resource === item.id ? "" : "reply-" + p.replies.find(r => r.resource === item.id).id;
        return <button key={p.id} type="button" className="ym-co-related"
          onClick={e => onRelated(p.id, nextAnchor, e.currentTarget)}>{p.title}</button>;
      })}</div>}
    </div>
  </div>;
}

function AttachmentLink({ attachment, postId, replyId, onDownload }) {
  if (!attachment) return null;
  const thread = "/api/community/posts/" + encodeURIComponent(postId);
  const path = replyId ? thread + "/replies/" + encodeURIComponent(replyId) : thread;
  const href = path + "/attachment";
  return <a className="ym-thread-attachment" href={href} download={attachment.name} onClick={onDownload && (event => {
    event.preventDefault();
    onDownload(href, attachment.name);
  })}>下载附件 · {attachment.name}</a>;
}

export function CommunityThread(props) {
  const { state, post, revision } = props;
  return <Thread key={JSON.stringify([post.id,state.user?.id,state.role,revision?.key])} {...props}/>;
}

function Thread({ state, post, onBack, onPost, onSave, onLogin, onVerify, onReply, onAccept, onHelpful, onLock, onContent, onEdit, onProfile, onFeature,
  onDownload, anchor, originLabel, revision, request, compose, canManageTopics, readFeed, activityRegistration }) {
  const { user, profiles, types, resources, circles } = state;
  const draftKey = "ym-community-draft:" + JSON.stringify([post.id, user?.id || null, state.role]);
  const [drafts, setDrafts] = useState(() => {
    const draft = readDrafts(draftKey);
    if (revision) {
      const target = revision.parent || "";
      return {...draft,target,entries:{...draft.entries,[target]:{body:revision.body,resource:revision.resource || "",token:""}}};
    }
    const intent = window.history.state?.communityThreadIntent;
    return user && intent?.post === post.id ? { ...draft, target: intent.target } : draft;
  });
  const [message, setMessage] = useState("");
  const [linkNotice, setLinkNotice] = useState("");
  const [error, setError] = useState("");
  const [replyError, setReplyError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const workspace = useRef(null);
  const textarea = useRef(null);
  const editorLabel = React.useId();
  const focusDraft = useRef(false);
  const returnPoint = useRef(window.history.state?.communityThreadReturn);
  const savedView = returnPoint.current?.post === post.id ? returnPoint.current : null;
  const [expanded, setExpanded] = useState(() => savedView?.expanded || []);
  const { groups, byId } = groupReplies(post.replies || []);
  const [answerOrder, setAnswerOrder] = useState("helpful");
  const [helpfulBusy, setHelpfulBusy] = useState("");
  const target = byId.get(drafts.target);
  const targetKey = target?.id || "";
  const draft = drafts.entries[targetKey] || emptyDraft;
  const question = post.type === "question";
  const type = types[post.type];
  const circle = circles.find(c => c.id === post.circle);
  const saved = state.saved.includes(post.id);
  const owns = item => Boolean(user && item.owner === user.id);
  // 作者关闭的帖子作者和审核员都能重开；审核员关闭的只有审核员能重开。
  const locked = post.locked || null;
  const canLock = Boolean(user?.admitted && (owns(post) || state.canReview));
  const canReopen = locked === "reviewer" ? state.canReview : canLock;

  function store(next) {
    setDrafts(next);
    try {
      if (next.target || Object.keys(next.entries).length) {
        sessionStorage.setItem(draftKey, JSON.stringify(next, (key,value) => key === "file" ? undefined : value));
      }
      else sessionStorage.removeItem(draftKey);
    } catch { /* 停用存储时，本页输入保留在内存中。 */ }
  }

  function selectTarget(id) {
    if (writing.current) return;
    focusDraft.current = true;
    setMessage("");
    setError("");
    setReplyError("");
    store({ ...drafts, target: id });
    if (id === targetKey) textarea.current?.focus();
  }

  function editDraft(changes) {
    const next = { ...draft, ...changes, token: "" };
    store({ ...drafts, entries: { ...drafts.entries, [targetKey]: next } });
    setError("");
    setReplyError("");
    setMessage("");
  }

  useLayoutEffect(() => {
    if (focusDraft.current) {
      textarea.current?.focus();
      focusDraft.current = false;
    }
  }, [targetKey]);

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (revision) {
        textarea.current?.focus();
        return;
      }
      if (user && window.history.state?.communityThreadIntent?.post === post.id) {
        window.history.replaceState({ ...window.history.state, communityThreadIntent: null }, "");
        textarea.current?.focus();
        return;
      }
      const previous = returnPoint.current;
      if (previous?.post === post.id) {
        const links = workspace.current?.querySelectorAll(".ym-co-related");
        links?.[previous.index]?.focus({ preventScroll: true });
        window.scrollTo(0, previous.scrollY);
        returnPoint.current = null;
        window.history.replaceState({ ...window.history.state, communityThreadReturn: null }, "");
        return;
      }
      if (anchor === "compose") {
        focusDraft.current = false;
        textarea.current?.focus({ preventScroll: true });
      }
      if (anchor) document.getElementById(anchor)?.scrollIntoView({ block: "start" });
      else window.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [post.id, anchor, revision]);

  function goRelated(id, nextAnchor, button) {
    const position = Array.from(workspace.current.querySelectorAll(".ym-co-related")).indexOf(button);
    window.history.replaceState({ ...window.history.state, communityThreadReturn: {
      post: post.id, expanded, scrollY: window.scrollY, index: position
    } }, "");
    onPost(id, nextAnchor);
  }

  function resourceFor(item, location) {
    return <Resource item={item.navigationWork ?? resources.find(r => r.id === item.resource)} posts={state.posts} postId={post.id} readFeed={readFeed}
      open={expanded.includes(location)} onToggle={() => setExpanded(current =>
        current.includes(location) ? current.filter(key => key !== location) : [...current, location])}
      onRelated={goRelated}/>;
  }

  async function submit(event) {
    event.preventDefault();
    if (!user?.admitted) return;
    if (writing.current) return;
    const body = draft.body.trim();
    if (!body) { setReplyError("请先写下内容。"); textarea.current?.focus(); return; }
    writing.current = true;
    setBusy(true);
    setError("");
    setReplyError("");
    setMessage("");
    const token = draft.token || crypto.randomUUID();
    store({ ...drafts, entries: { ...drafts.entries, [targetKey]: { ...draft, token } } });
    try {
      const result = await onReply({ body, parent: targetKey || null, resource: draft.resource || null }, token, draft.file);
      const remaining = { ...drafts.entries };
      delete remaining[targetKey];
      store({ target: "", entries: remaining });
      if (result.decision !== "allow") setMessage(result.decision === "review"
        ? "已提交复核，通过后显示。可在「我的发言」查看进度。"
        : result.reason || "可在「我的发言」查看处理结果。");
      else {
        setMessage(targetKey ? "跟帖已发布" : question ? "回答已发布" : "回复已发布");
        requestAnimationFrame(() => document.getElementById("reply-" + result.id)?.focus());
      }
    } catch (cause) {
      setReplyError(cause.message || "发布失败，请重试。");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function action(callback, id) {
    setError("");
    setMessage("");
    try { await callback(id); }
    catch (cause) { setError(errorMessage(cause)); }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkNotice("链接已复制");
    } catch {
      setLinkNotice("可从浏览器地址栏复制链接");
    }
  }

  function editor() {
    const title = target ? "回复 " + authorName(target, profiles) : question ? "写回答" : "参与讨论";
    if (locked) return <p id="compose" className="ym-co-muted ym-thread-compose">
      {locked === "reviewer" ? "版务已关闭回复。" : "作者已关闭回复。"}已有内容仍可查看。
    </p>;
    if (!user) return <div id="compose" className="ym-thread-compose">
      <button type="button" className="ym-co-primary" onClick={() => loginForReply(targetKey)}>登录后{target ? "回复" : title}</button>
    </div>;
    if (!user.admitted) return <div id="compose" className="ym-thread-compose">
      <button type="button" className="ym-co-primary" onClick={onVerify}>加入后{target ? "回复" : title}</button>
    </div>;
    return <form id="compose" className="ym-co-form ym-thread-compose" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label><span id={editorLabel}>{title}</span><textarea ref={textarea} name="reply" aria-labelledby={editorLabel}
          value={draft.body} rows={3} maxLength={1200}
          required onChange={e => editDraft({ body: e.target.value })}/></label>
        {replyError && <p className="ym-thread-error" role="alert">{replyError}</p>}
        <div className="ym-thread-editor-actions">
          <AttachmentField file={draft.file} onChange={file => editDraft({ file })} onProblem={setReplyError} disabled={busy}/>
          {target && <button type="button" className="ym-co-quiet" onClick={() => selectTarget("")}>取消回复</button>}
          <button type="submit" className="ym-co-primary">{busy ? "发布中…" : question && !target ? "发布回答" : "发布回复"}</button>
        </div>
      </fieldset>
    </form>;
  }

  function loginForReply(id) {
    window.history.replaceState({ ...window.history.state, communityThreadIntent: { post: post.id, target: id } }, "");
    onLogin(id);
  }

  function contentActions(item) {
    const target = {post:post.id,replyId:item === post ? null : item.id};
    return <>
      {owns(item) && <button type="button" className="ym-co-quiet" onClick={() => onContent("withdraw",target)}>撤回</button>}
      {!owns(item) && user?.admitted && <button type="button" className="ym-co-quiet"
        onClick={() => onContent("report",target)}>举报</button>}
      {state.canReview && <button type="button" className="ym-co-quiet" onClick={() => onContent("hide",target)}>下架</button>}
    </>;
  }

  async function toggleHelpful(reply) {
    if (helpfulBusy) return;
    setHelpfulBusy(reply.id);
    try { await action(id => onHelpful(id, !reply.markedHelpful), reply.id); }
    finally { setHelpfulBusy(""); }
  }

  // #305 问答回答的「有用」：成员可以给别人的回答点或取消，自己的回答和追问只显示计数。
  function helpfulControl(reply, nested) {
    if (!question || nested) return null;
    const count = reply.helpfulCount || 0;
    if (user?.admitted && !owns(reply)) {
      return <button type="button" className="ym-co-quiet ym-thread-helpful" aria-pressed={Boolean(reply.markedHelpful)}
        disabled={helpfulBusy === reply.id} onClick={() => toggleHelpful(reply)}
        aria-label={(reply.markedHelpful ? "取消有用" : "有用") + "，" + count + " 人觉得有用"}>
        {reply.markedHelpful ? "已觉得有用" : "有用"}{count > 0 && " · " + count}
      </button>;
    }
    return count > 0 ? <span className="ym-co-muted ym-thread-helpful-count">{count} 人觉得有用</span> : null;
  }

  function replyCard(reply, nested) {
    const recipient = byId.get(reply.parent);
    const accepted = question && post.accepted === reply.id;
    const canAccept = question && !nested && !accepted && owns(post) && !owns(reply);
    const canUnaccept = question && !nested && accepted && owns(post);
    return <article id={"reply-" + reply.id} key={reply.id} tabIndex={-1}
      className={nested ? "ym-thread-followup" : "ym-co-reply ym-thread-answer"}>
      <Byline item={reply} profiles={profiles} onProfile={onProfile}/>
      {reply.example && <span className="ym-co-badge">示例回复</span>}
      {accepted && <span className="ym-co-badge" data-tone="teal">提问者已采纳</span>}
      <p>{recipient && <span className="ym-thread-recipient">回复 {authorName(recipient, profiles)}　</span>}<BodyText text={reply.body}/></p>
      {resourceFor(reply, reply.id)}
      <AttachmentLink attachment={reply.attachment} postId={post.id} replyId={reply.id} onDownload={onDownload}/>
      <div className="ym-thread-reply-actions">
        {helpfulControl(reply, nested)}
        {!locked && <button type="button" className="ym-co-quiet" disabled={busy} onClick={() => selectTarget(reply.id)}>
          {question && !nested ? "追问" : "回复"}
        </button>}
        {canAccept && <button type="button" className="ym-co-quiet"
          onClick={() => action(onAccept, reply.id)}>采纳回答</button>}
        {canUnaccept && <button type="button" className="ym-co-quiet"
          onClick={() => action(onAccept, "")}>取消采纳</button>}
        {contentActions(reply)}
      </div>
      {targetKey === reply.id && editor()}
    </article>;
  }

  return <main ref={workspace} className="ym-co ym-thread-page" aria-labelledby="community-thread-title">
    <button className="ym-co-quiet ym-thread-back" type="button" onClick={onBack}>← 返回{originLabel || circle?.name || "社区首页"}</button>
    <article className="ym-co-panel ym-thread-post">
      <div className="ym-thread-crumb">
        {type && <span className="ym-co-badge" data-tone={type.tone}>{type.label}</span>}
        {post.example && <span className="ym-co-badge">示例</span>}
        {circle && <span>{circle.name}</span>}
        {post.pinned && <span>置顶</span>}
        {post.featured && <span>精选</span>}
      </div>
      <h1 id="community-thread-title">{post.title}</h1>
      <Byline item={post} profiles={profiles} onProfile={onProfile}/>
      <p className="ym-co-thread"><BodyText text={post.body}/></p>
      <PolicyContext policy={post.policy}/>
      {resourceFor(post, "post")}
      <AttachmentLink attachment={post.attachment} postId={post.id} onDownload={onDownload}/>
      <button className="ym-co-quiet ym-thread-save" aria-pressed={saved} type="button"
        onClick={() => action(onSave, post.id)}>{saved ? "已收藏" : "收藏"}</button>
      <button type="button" className="ym-co-quiet" onClick={copyLink}>复制链接</button>
      {owns(post) && <button type="button" className="ym-co-quiet" onClick={() => onEdit(post)}>编辑帖子</button>}
      {!locked && canLock && <button type="button" className="ym-co-quiet" onClick={() => action(onLock, true)}>关闭回复</button>}
      {locked && canReopen && <button type="button" className="ym-co-quiet" onClick={() => action(onLock, false)}>重新开放</button>}
      {state.canFeature && <button type="button" className="ym-co-quiet" aria-pressed={Boolean(post.featured)}
        onClick={() => onFeature(post.id, !post.featured)}>{post.featured ? "取消精选" : "设为精选"}</button>}
      {contentActions(post)}
      {linkNotice && <small role="status" className="ym-co-muted">{linkNotice}</small>}
      {/* 征集议题面板：帖子若某轮议题的来源或答疑帖，显示支持数与选题操作（此前这里引用了未定义的 topicPanel）。 */}
      {request && <TopicThread postId={post.id} request={request} canManage={canManageTopics} compose={compose} openPost={onPost}/>}
    </article>
    {activityRegistration}
    <section id="answers" tabIndex={-1} className="ym-co-panel ym-thread-conversation" aria-labelledby="community-reply-title">
      <div className="ym-co-discuss"><h2 id="community-reply-title">{question ? "回答" : "讨论"} · {question ? groups.length : byId.size}</h2>
        {!locked && <button className="ym-co-quiet" type="button" disabled={busy} onClick={() => {
          if (!user) loginForReply("");
          else if (!user.admitted) onVerify();
          else { selectTarget(""); if (targetKey === "") textarea.current?.scrollIntoView({ block: "center" }); }
        }}>{question ? "写回答" : "参与讨论"}</button>}
      </div>
      {question && groups.length > 1 && <div className="ym-thread-order" role="group" aria-label="回答排序">
        {Object.entries(answerOrders).map(([key, label]) => <button key={key} type="button" className="ym-co-quiet"
          aria-pressed={answerOrder === key} onClick={() => setAnswerOrder(key)}>{label}</button>)}
      </div>}
      {(question ? orderAnswers(groups, post.accepted, answerOrder) : groups).map(({ root, followups }) => <div key={root.id} className="ym-thread-group">
        {replyCard(root, false)}
        {followups.length > 0 && <div className="ym-thread-followups">{followups.map(r => replyCard(r, true))}</div>}
      </div>)}
      {!targetKey && editor()}
      {message && <p className="ym-co-notice" role="status">{message}</p>}
      {error && <p className="ym-thread-error" role="alert">{error}</p>}
    </section>
  </main>;
}
