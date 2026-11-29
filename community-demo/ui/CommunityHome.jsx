import React, { useEffect, useRef, useState } from "react";
import { feedOrders, orderPosts, replyCount } from "./feedSort.js";

const sections = [
  { id: "all", label: "社区首页", icon: "⌂", description: "聊选课、升学、科研和就业中的亲身经历。" },
  { id: "official", label: "官方发布", icon: "◎" },
  { id: "question", label: "跨校问答", icon: "?", postType: "question", action: "提个问题", description: "遇到具体问题，问问其他学校的同学。" },
  { id: "discussion", label: "自由讨论", icon: "…", postType: "discussion", action: "发起讨论", description: "聊聊课程体验、课题组日常或求职见闻。" },
  { id: "knowledge", label: "经验与资源", icon: "▤" },
];
export const navigation = [...sections, { id: "saved", label: "我的收藏", icon: "☆" }];
const roleNames = { member: "普通成员", mentor: "宗主", dev: "开发组" };

function currentSection(view) {
  return navigation.find(item => item.id === (view === "question-unanswered" ? "question" : view));
}

function Avatar({ name, tone }) {
  return <span className="ym-co-avatar" data-tone={tone} aria-hidden="true">{Array.from(name)[0]}</span>;
}

function ResourceShortcut({ resource, onResource }) {
  if (!resource) return null;
  return <button className="ym-co-resource-link" onClick={() => onResource(resource.id)}>
    关联资源 · {resource.name}
  </button>;
}

export function CommunityShell({
  state, view, query, order, onView, onQuery, onOrder, onRole, onCompose, onResource,
  onLogin, onLogout, children, detail = false,
}) {
  const { role, profiles, user, circles, resources } = state;
  const hosted = state.authMode === "sites";
  const profile = profiles[role];
  const name = hosted && !user ? "访客" : role === "member" && user ? user.name : profile.name;
  const circle = circles.find(entry => view === "circle-" + entry.id);
  const projectCircle = circles.find(entry => entry.id === "ai");
  const section = currentSection(view);
  const heading = section?.id === "all" ? "跨校交流" : section?.label;

  return <div className={"ym-co ym-co-standalone" + (detail ? " ym-co-detail-shell" : "")}>
    <header className="ym-co-top">
      <div><span className="ym-co-logo">依</span><strong>依门导航</strong><span className="ym-co-top-label">{hosted ? "社区" : "社区预览"}</span></div>
      <a href="https://yishennav.raicco.cn/" target="_blank" rel="noreferrer">原导航站</a>
    </header>
    <div className={"ym-co-layout" + (detail ? " ym-co-detail-layout" : "")}>
      <aside className="ym-co-left" aria-label="社区入口">
        <nav className="ym-co-panel ym-co-nav" aria-label="社区导航">
          <h2>依门社区</h2>
          {navigation.map(item => <button key={item.id} aria-current={section?.id === item.id && !detail ? "page" : undefined} onClick={() => onView(item.id, "")}>
            <span className="ym-co-nav-icon" aria-hidden="true">{item.icon}</span>{item.label}
          </button>)}
        </nav>
        <nav className="ym-co-panel ym-co-nav" aria-label="圈子">
          <h2>圈子</h2>
          {circles.map(item => <button key={item.id} aria-current={item.id === circle?.id && !detail ? "page" : undefined} onClick={() => onView("circle-" + item.id, "")}>
            <span className="ym-co-icon" data-tone={item.tone}>{item.symbol}</span>{item.name}
          </button>)}
        </nav>
      </aside>
      <section className="ym-co-content" aria-label="社区内容">
        {!detail && <>
          <header className="ym-co-hero">
            <div>
              <span>{circle ? "依门社区 / 圈子" : "依门导航 / 社区"}</span>
              <h1>{circle?.name ?? heading}</h1>
              <p>{circle ? "圈内讨论与共享资料" : section?.description ?? "依门通讯、学习经验与项目协作"}</p>
            </div>
            <button className="ym-co-primary" onClick={onCompose}>＋ {section?.action ?? "发布内容"}</button>
          </header>
          <div className="ym-co-panel ym-co-tools">
            <input type="search" aria-label="搜索社区" placeholder="搜索社区" value={query} onChange={e => onQuery(e.target.value)} />
            <select aria-label="帖子排序" value={order} onChange={e => onOrder(e.target.value)}>
              {Object.entries(feedOrders).map(([id,item]) => <option key={id} value={id}>
                {id === "replies" && section?.id === "question" ? "回答最多" : item.label}
              </option>)}
            </select>
            {section?.id === "question" && <label className="ym-co-check">
              <input type="checkbox" checked={view === "question-unanswered"}
                onChange={e => onView(e.target.checked ? "question-unanswered" : "question")} />还没人回答
            </label>}
          </div>
        </>}
        {children}
      </section>
      <aside className="ym-co-right" aria-label="预览设置与导航资源">
        <section className="ym-co-panel ym-co-aside">
          <h2>{hosted ? "社区身份" : "演示身份"}</h2>
          <div className="ym-co-profile">
            <Avatar name={name} tone={profile.tone} />
            <div><strong>{name}</strong><small>{hosted && !user ? "公开浏览" : profile.label}</small></div>
          </div>
          {!hosted && <label>切换身份<select value={role} onChange={e => onRole(e.target.value)}>
            {Object.entries(roleNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>}
          <p className="ym-co-note ym-community-session">{user
            ? <button className="ym-co-quiet" onClick={onLogout}>退出登录</button>
            : <button className="ym-co-quiet" onClick={onLogin}>登录</button>}</p>
        </section>
        <section className="ym-co-panel ym-co-aside ym-co-links">
          <h2>关联导航资源</h2>
          {resources.map(item => <button key={item.id} onClick={() => onResource(item.id)}>
            <span className="ym-co-icon" data-tone={item.tone}>{item.symbol}</span>
            <span><strong>{item.name}</strong><small>{item.kind}</small></span>
          </button>)}
        </section>
        {projectCircle && <button className="ym-co-project ym-co-panel ym-co-aside" onClick={() => onView("circle-" + projectCircle.id)}>
          <span>项目共创</span><strong>{projectCircle.name}</strong><small>查看圈内经验与项目资料</small>
        </button>}
      </aside>
    </div>
  </div>;
}

function PostCard({ post, matchedReply, state, onPost, onSave, onResource }) {
  const type = state.types[post.type];
  const profile = state.profiles[post.author];
  const authorName = post.authorName || profile?.name || "社区成员";
  const circle = state.circles.find(item => item.id === post.circle);
  const resource = state.resources.find(item => item.id === post.resource);
  const count = replyCount(post);
  const saved = state.saved.includes(post.id);
  const anchor = matchedReply ? "reply-" + matchedReply.id : "";
  return <article className={"ym-co-post" + (post.pinned ? " ym-co-pinned" : "")}>
    <div className="ym-co-badges">
      <span className="ym-co-badge" data-tone={type?.tone}>{type?.label || "自由讨论"}</span>
      {post.pinned && <span>置顶</span>}
      {post.accepted && <span className="ym-co-badge" data-tone="teal">已采纳</span>}
      {circle && <span>{circle.name}</span>}
    </div>
    <h3><a href={"/forum/"+encodeURIComponent(post.id)+(anchor ? "#"+encodeURIComponent(anchor) : "")}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault(); onPost(post.id,anchor);
      }}>{post.title}</a></h3>
    <p className="ym-co-excerpt">{matchedReply ? "回复 · " + matchedReply.body : post.body}</p>
    <ResourceShortcut resource={resource} onResource={onResource} />
    <div className="ym-co-post-end">
      <div className="ym-co-meta">
        <Avatar name={authorName} tone={profile?.tone || "teal"} />
        <strong>{authorName}</strong><span>{post.date}</span>
      </div>
      <div className="ym-co-post-actions">
        <button onClick={() => onPost(post.id, count ? "answers" : "compose")}>{count} {post.type === "question" ? "个回答" : "条回复"}</button>
        <button aria-pressed={saved} onClick={() => onSave(post.id)}>{saved ? "已收藏" : "收藏"}</button>
      </div>
    </div>
  </article>;
}

export function CommunityFeed({ state, view, query, order, onPost, onSave, onResource }) {
  const unanswered = view === "question-unanswered";
  const postType = currentSection(view)?.postType;
  const term = query.trim().toLocaleLowerCase();
  const replyMatches = new Map();
  const matches = values => values.some(value => value?.toLocaleLowerCase().includes(term));
  const posts = state.posts.filter(post => {
    if (view === "official" && !["letter", "release"].includes(post.type)) return false;
    if (view === "knowledge" && !["experience", "resource"].includes(post.type)) return false;
    if (postType && post.type !== postType) return false;
    if (unanswered && replyCount(post)) return false;
    if (view === "saved" && !state.saved.includes(post.id)) return false;
    if (view.startsWith("circle-") && view !== "circle-" + post.circle) return false;
    if (!term) return true;
    const author = post.authorName || state.profiles[post.author]?.name;
    const resource = state.resources.find(item => item.id === post.resource);
    const circle = state.circles.find(item => item.id === post.circle);
    if (matches([post.title, post.body, author, state.types[post.type]?.label, circle?.name, resource?.name])) return true;
    const reply = post.replies?.find(item => matches([item.body, item.authorName || state.profiles[item.author]?.name]));
    if (reply) replyMatches.set(post.id, reply);
    return Boolean(reply);
  });
  return <>
    {orderPosts(posts, order).map(post => <PostCard key={post.id} post={post} matchedReply={replyMatches.get(post.id)} state={state}
      onPost={onPost} onSave={onSave} onResource={onResource} />)}
    {!posts.length && <div className="ym-co-panel ym-co-empty">
      {term || unanswered ? "没有找到符合条件的帖子。" : "这里还没有内容。"}
    </div>}
  </>;
}

export function ComposeDialog({ state, view, onClose, onSubmit }) {
  const dialog = useRef(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const allowed = Object.entries(state.types).filter(([, item]) => !item.role || item.role === state.role);
  const defaultType = currentSection(view)?.postType ?? allowed.find(([, item]) => item.role === state.role)?.[0]
    ?? (view === "knowledge" ? "experience" : "question");
  const draftKey = ["ym-co-draft", state.user?.id || "guest", state.role, view].join(":");
  const [fields, setFields] = useState(() => {
    const blank = { type: defaultType, title: "", body: "", circle: view.startsWith("circle-") ? view.slice(7) : "", resource: "", token: "" };
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey));
      if (!saved || typeof saved.title !== "string" || typeof saved.body !== "string") return blank;
      return {
        title: saved.title, body: saved.body, token: typeof saved.token === "string" ? saved.token : "",
        type: allowed.some(([key]) => key === saved.type) ? saved.type : blank.type,
        circle: state.circles.some(item => item.id === saved.circle) ? saved.circle : blank.circle,
        resource: state.resources.some(item => item.id === saved.resource) ? saved.resource : "",
      };
    } catch { return blank; }
  });
  const postText = fields.title + "\n" + fields.body;
  const showPolicyHint = fields.resource === "recommendation" ||
    (/保研|推免|推荐免试|保送研究生/.test(postText) &&
      /政策|规则|办法|细则|规定|通知|方案|简章|公示|名额|指标|资格|排名|成绩|绩点|学分|加分|比例|条件|认定|口径|要求|材料|流程|截止/.test(postText));
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  function saveDraft(next) {
    setFields(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* 私密浏览下仍允许发帖。 */ }
  }

  function change(event) {
    const { name, value } = event.target;
    saveDraft({ ...fields, [name]: value, token: "" });
  }

  async function publish(event) {
    event.preventDefault();
    if (submitting.current) return;
    const title = fields.title.trim();
    const body = fields.body.trim();
    if (!title || !body) {
      setError("请填写标题和正文。");
      return;
    }
    setError("");
    setPending(true);
    submitting.current = true;
    try {
      const token = fields.token || crypto.randomUUID();
      const { type, circle, resource } = fields;
      saveDraft({ ...fields, token });
      await onSubmit({ type, circle, resource, title, body }, token);
      try { sessionStorage.removeItem(draftKey); } catch { /* 草稿存储不可用。 */ }
    } catch (err) {
      setError(err.message || "暂时无法发布，请重试。");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <dialog ref={dialog} className="ym-co-dialog" aria-labelledby="ym-co-compose-title"
    onCancel={event => { event.preventDefault(); if (!submitting.current) onClose(); }}>
    <button className="ym-co-close" type="button" aria-label="关闭" disabled={pending} onClick={onClose}>×</button>
    <h2 id="ym-co-compose-title">发布内容</h2>
    <p className="ym-co-muted">当前身份 · {state.role === "member" && state.user ? state.user.name : state.profiles[state.role].name}</p>
    <form className="ym-co-form" onSubmit={publish} aria-busy={pending}>
      <label>内容类型<select name="type" value={fields.type} onChange={change} disabled={pending}>
        {allowed.map(([key, type]) => <option key={key} value={key}>{type.label}</option>)}
      </select></label>
      <label>标题<input name="title" required maxLength={90} value={fields.title} onChange={change} disabled={pending} /></label>
      <label>正文<textarea name="body" required maxLength={4000} rows={5} value={fields.body} onChange={change} disabled={pending}
        aria-describedby={showPolicyHint ? "ym-co-policy-hint" : undefined} /></label>
      {showPolicyHint && <small id="ym-co-policy-hint" className="ym-co-muted">涉及保研政策，可以注明适用院系、届别，并附通知出处。</small>}
      <div className="ym-co-form-row">
        <label>发布位置<select name="circle" value={fields.circle} onChange={change} disabled={pending}>
          <option value="">全体社区</option>
          {state.circles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>关联导航资源<select name="resource" value={fields.resource} onChange={change} disabled={pending}>
          <option value="">未关联</option>
          {state.resources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
      </div>
      {error && <p role="alert" className="ym-co-notice">{error}</p>}
      <button type="submit" className="ym-co-primary" disabled={pending}>{pending ? "发布中…" : "发布"}</button>
    </form>
  </dialog>;
}
