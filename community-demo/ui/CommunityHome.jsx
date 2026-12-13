import React, { useCallback, useEffect, useRef, useState } from "react";
import { matchFeedPost, searchKeywords, searchText } from "../shared/feed-search.js";
import { postsForResource, safeWebUrl } from "../shared/content.js";
import { navigationSite } from "../shared/routes.js";
import { AttachmentField } from "./AttachmentField.jsx";
import { Badge, Button, Dialog, FormStatus, StatePanel } from "./CommunityUI.jsx";
import { feedOrders, orderPosts, replyCount } from "./feedSort.js";
import { expiryLabel, membershipLabel } from "./membership-label.js";
import { ResourceLink } from "./PilotDialogs.jsx";
import { Avatar, ProfileLink } from "./ProfilePage.jsx";
import { pageUrl } from "./pageUrl.js";
import { QuestionSuggestions } from "./QuestionSuggestions.jsx";
import { errorMessage } from "./error-message.js";

const sections = [
  { id: "all", label: "社区首页", icon: "⌂", description: "聊选课、升学、科研和就业中的亲身经历。" },
  { id: "official", label: "官方发布", icon: "◎" },
  { id: "question", label: "跨校问答", icon: "?", postType: "question", action: "提个问题", description: "遇到具体问题，问问其他学校的同学。" },
  { id: "discussion", label: "话题征集", icon: "…", postType: "discussion", action: "发起话题", description: "提一个希望老师讲的话题，也可以补充你遇到的困惑。" },
  { id: "activities", label: "活动招募", icon: "◇" },
  { id: "knowledge", label: "经验与资源", icon: "▤", description: "看同学的亲身经验，找到可直接打开的资料。" },
];
export const navigation = [...sections, { id: "saved", label: "我的收藏", icon: "☆" }];
export const materialsView = "knowledge-materials";
const officialTypes = ["letter", "release"];

function currentSection(view) {
  if (view === materialsView) return navigation.find(item => item.id === "knowledge");
  return navigation.find(item => item.id === (view === "question-unanswered" ? "question" : view));
}

function ResourceShortcut({ resource, onResource }) {
  if (!resource) return null;
  return <button className="ym-co-resource-link" onClick={() => onResource(resource.id)}>
    关联资源 · {resource.name}
  </button>;
}

function PostLink({ post, anchor = "", onPost, tabIndex }) {
  const href = "/forum/" + encodeURIComponent(post.id) + (anchor ? "#" + encodeURIComponent(anchor) : "");
  return <a href={pageUrl(href)} tabIndex={tabIndex} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onPost(post.id,anchor);
  }}>{post.title}</a>;
}

function HomeHighlights({ posts, onPost }) {
  const track = useRef(null);
  const titleId = React.useId();
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [hovered, setHovered] = useState(false);
  const count = posts.length;
  const active = Math.min(position, count - 1);
  const trackId = titleId + "-track";
  const move = useCallback(direction => {
    const viewport = track.current;
    if (!viewport) return;
    const next = (active + direction + count) % count;
    viewport.scrollTo({ left: next * viewport.clientWidth });
  }, [active, count]);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pauseForReducedMotion = event => { if (event.matches) setPlaying(false); };
    preference.addEventListener("change", pauseForReducedMotion);
    return () => preference.removeEventListener("change", pauseForReducedMotion);
  }, []);

  useEffect(() => {
    if (!playing || hovered || count < 2) return;
    const timer = window.setInterval(() => { if (!document.hidden) move(1); }, 7000);
    return () => window.clearInterval(timer);
  }, [playing, hovered, count, move]);

  if (!count) return null;
  const playbackAction = playing ? "暂停重点帖子" : "播放重点帖子";
  function moveManually(direction) {
    setPlaying(false);
    move(direction);
  }

  return <section className="ym-co-highlights" aria-labelledby={titleId} aria-roledescription="轮播"
    onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true); }}
    onPointerLeave={event => { if (event.pointerType === "mouse") setHovered(false); }}
    onFocus={event => { if (event.target.matches(":focus-visible")) setPlaying(false); }}>
    <div className="ym-co-highlights-bar">
      <h2 id={titleId}>重点帖子</h2>
      {count > 1 && <div className="ym-co-highlights-controls">
        <button type="button" className="ym-co-highlight-toggle" aria-label={playbackAction} title={playbackAction}
          aria-controls={trackId} onClick={() => setPlaying(value => !value)}>{playing ? "❚❚" : "▶"}</button>
        <button type="button" aria-label="上一条重点帖子" aria-controls={trackId} onClick={() => moveManually(-1)}>‹</button>
        <button type="button" aria-label="下一条重点帖子" aria-controls={trackId} onClick={() => moveManually(1)}>›</button>
      </div>}
    </div>
    <div className="ym-co-highlights-track" ref={track} id={trackId} aria-live={playing ? "off" : "polite"}
      onPointerDown={event => { if (event.pointerType !== "mouse") setPlaying(false); }} onScroll={event => {
      const {scrollLeft,clientWidth} = event.currentTarget;
      if (clientWidth) setPosition(Math.round(scrollLeft / clientWidth));
    }}>
      {posts.map((post,index) => <article className="ym-co-highlight-post" key={post.id} aria-hidden={index !== active || undefined}>
        <div className="ym-co-highlight-tags">
          <span className="ym-co-badge" data-tone={post.type === "letter" ? "pink" : "teal"}>
            {post.type === "letter" ? "依力老师" : "热门选题"}
          </span>
          {post.example && <span className="ym-co-badge">示例</span>}
        </div>
        <PostLink post={post} onPost={onPost} tabIndex={index === active ? undefined : -1}/>
        <p>{post.body}</p>
      </article>)}
    </div>
  </section>;
}

function CommunitySearch({ query, detail, inSection, onQuery, onSearch }) {
  const [draft, setDraft] = useState("");
  const value = detail ? draft : query;
  const update = detail ? setDraft : onQuery;
  return <form className="ym-co-search" role="search" onSubmit={event => {
    event.preventDefault();
    onSearch(value);
  }}>
    <input type="search" aria-label="搜索社区" placeholder={inSection ? "搜索本栏目" : "搜索社区内容"}
      value={value} maxLength={100} onChange={event => update(event.target.value)}/>
    <button type="submit" className="ym-co-secondary">搜索</button>
  </form>;
}

// #304 续期入口：未申请时给按钮，提交后显示状态；审核员处理完刷新即可看到新的到期日。
function RenewalAction({ membership, onRenew }) {
  const renewal = membership?.renewal;
  if (!onRenew) return null;
  if (renewal?.state === "pending") return <p className="ym-co-muted">续期申请已提交，等审核员处理。</p>;
  if (renewal?.state === "extended") return <p className="ym-co-muted">已完成续期，刷新后显示新的到期日。</p>;
  if (renewal?.state === "rejected") return <p className="ym-co-muted">续期申请未通过，请联系邀请人。</p>;
  return <div className="ym-co-hero-actions">
    <button type="button" className="ym-co-secondary" onClick={onRenew}>申请续期</button>
  </div>;
}
export function CommunityShell({
  state, view, query, order, highlights, onView, onQuery, onSearch, onOrder, onCompose,
  onPost, onLogin, onAccount, onActivity, onCreateCircle, onVerify, onReview, onNotifications,
  onForumNotifications, unreadNotifications = 0, onRenew,
  children, status, postId, profileScreen, standalonePage, topicBoard,
}) {
  const { role, profiles, user, circles } = state;
  const admitted = Boolean(user?.admitted);
  const [mobileCirclesOpen, setMobileCirclesOpen] = useState(false);
  const detail = Boolean(postId || profileScreen);
  const profile = profiles[role];
  const name = user ? user.name || "社区成员" : "访客";
  const circle = circles.find(entry => view === "circle-" + entry.id);
  const section = currentSection(view);
  const home = section?.id === "all";
  const official = view === "official";
  const officialType = officialTypes.find(key => state.types[key]?.role === role);
  return <div className={"ym-co ym-co-standalone" + (detail ? " ym-co-detail-shell" : "")}>
    <header className={"ym-co-top" + (admitted && !standalonePage ? "" : " ym-co-top-welcome")}>
      <div className="ym-co-brand">
        <span className="ym-co-logo" aria-hidden="true">依</span>
        <div><strong><a href={pageUrl("/")} className="ym-co-brand-home" onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          onView("all", "");
        }}>依门社区</a></strong>
          <a href={navigationSite} target="_blank" rel="noreferrer">原导航站 ↗</a></div>
      </div>
      {admitted && !standalonePage && <CommunitySearch key={postId ?? "list"} query={query} detail={detail} inSection={!home && !detail}
        onQuery={onQuery} onSearch={onSearch}/>}
      <div className="ym-co-account" role="group" aria-label="账号入口">
        {user ? <>
          {onNotifications && <Button aria-haspopup="dialog" onClick={onNotifications}>通知</Button>}
          {admitted && onForumNotifications && <button type="button" className="ym-co-secondary ym-co-activity-button"
            onClick={onForumNotifications} aria-haspopup="dialog"
            aria-label={unreadNotifications ? `社区通知，${unreadNotifications} 条未读` : "社区通知"}>
            社区通知{unreadNotifications > 0 && <span className="ym-co-count" aria-hidden="true">
              {unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
          </button>}
          {admitted && <button type="button" className="ym-co-secondary ym-co-activity-button" onClick={onActivity}
            aria-haspopup="dialog">我的动态</button>}
          <button type="button" className="ym-co-secondary ym-co-account-button" onClick={onAccount}
            aria-label={"个人主页 · " + name} title="个人主页">
            <Avatar name={name} tone={profile.tone} src={user.profile?.avatarUrl}/><span className="ym-co-account-name">{name}</span><span aria-hidden="true">›</span>
          </button>
        </> : <button type="button" className="ym-co-secondary" onClick={onLogin}>登录</button>}
      </div>
    </header>
    {status && <div className="ym-co-page-notice">{status}</div>}
    {standalonePage ? <div className="ym-co-admission" id="ym-co-screen" tabIndex={-1}>{children}</div> :
    admitted ? <div className={"ym-co-layout" + (detail ? " ym-co-detail-layout" : "")}>
      <aside className="ym-co-left" aria-label="社区入口">
        <nav className="ym-co-panel ym-co-nav" aria-label="社区导航">
          <h2>依门社区</h2>
          {navigation.map(item => <button key={item.id} aria-current={section?.id === item.id && !detail ? "page" : undefined} onClick={() => onView(item.id, "")}>
            <span className="ym-co-nav-icon" aria-hidden="true">{item.icon}</span>{item.label}
          </button>)}
        </nav>
        <Button className="ym-co-mobile-circles" aria-controls="ym-co-circles-panel" aria-expanded={mobileCirclesOpen}
          onClick={() => setMobileCirclesOpen(open => !open)}>圈子</Button>
      </aside>
      <aside id="ym-co-circles-panel" className={"ym-co-right" + (mobileCirclesOpen ? " ym-co-right-open" : "")}
        aria-label="社区身份与圈子">
        <section className="ym-co-panel ym-co-aside ym-co-identity" aria-labelledby="ym-co-identity-title">
          <h2 id="ym-co-identity-title">社区身份</h2>
          <div className="ym-co-profile">
            <Avatar name={name} tone={profile.tone} src={user.profile?.avatarUrl}/>
            <div><strong>{name}</strong><small>{profile.label}</small><small>{membershipLabel(state.membership)}</small></div>
          </div>
        </section>
        <nav className="ym-co-panel ym-co-nav ym-co-circles" aria-label="圈子">
          <div className="ym-co-circle-heading">
            <h2>圈子</h2>
            <button type="button" className="ym-co-circle-create" onClick={onCreateCircle} aria-haspopup="dialog">创建圈子</button>
          </div>
          {circles.map(item => <button key={item.id} aria-current={item.id === circle?.id && !detail ? "page" : undefined} onClick={() => {
            onView("circle-" + item.id, "");
            setMobileCirclesOpen(false);
          }}>
            <span className="ym-co-icon" data-tone={item.tone} aria-hidden="true">{item.symbol}</span><span className="ym-co-circle-name">{item.name}</span>
            {item.example && <span className="ym-co-badge ym-co-circle-example">示例</span>}
          </button>)}
        </nav>
      </aside>
      <section className="ym-co-content" aria-label="社区内容">
        {!detail && <>
          {home ? <header className="ym-co-hero ym-co-home">
            <div className="ym-co-home-intro">
              <h1>跨校经验交流</h1>
              <p>各校大学生在这里交流选课、教师评价、保研、课题组和实习就业经验。</p>
              <p>先搜帖子。有具体问题就提问，想请老师讲的话题发到「话题征集」。</p>
            </div>
            <button className="ym-co-primary" onClick={() => onCompose("question")}>提个问题</button>
            <p className="ym-co-participation">试点成员可浏览和发言</p>
          </header> : <header className="ym-co-hero">
            <div>
              <span>{circle ? "依门社区 / 圈子" : "依门导航 / 社区"}</span>
              <h1>{circle?.name ?? section?.label}</h1>
              {!official && <p>{circle ? circle.description || "圈内讨论与共享资料" : section?.description ?? "依门通讯、学习经验与项目协作"}</p>}
            </div>
            {official ? officialType && <button className="ym-co-primary" onClick={() => onCompose(officialType)}>
              发布{state.types[officialType].label}
            </button> : <button className="ym-co-primary" onClick={() => onCompose(view === materialsView ? "resource" : section?.postType)}>
              {view === materialsView ? "分享资料" : section?.action ?? "发布内容"}
            </button>}
          </header>}
          {home && state.membership?.state === "active" && state.membership.daysLeft <= 7 &&
            <section className="ym-co-panel ym-co-expiry" role="status">
              <p><strong>社区资格还有 {state.membership.daysLeft} 天到期</strong>（{expiryLabel(state.membership.expiresAt)}）。
                到期前可申请续期，避免读帖和发言中断。</p>
              <RenewalAction membership={state.membership} onRenew={onRenew}/>
            </section>}
          {home && <HomeHighlights posts={highlights} onPost={onPost}/>}
          {topicBoard}
          <div id="ym-co-results" tabIndex={-1} className="ym-co-tools" role="group" aria-label="帖子列表选项">
            {section?.id === "knowledge" && <div className="ym-co-knowledge-views" role="group" aria-label="经验与资源视图">
              <button type="button" className="ym-co-secondary" aria-pressed={view === "knowledge"}
                onClick={() => onView("knowledge")}>帖子</button>
              <button type="button" className="ym-co-secondary" aria-pressed={view === materialsView}
                onClick={() => onView(materialsView)}>资料</button>
            </div>}
            {section?.id === "question" && <label className="ym-co-check">
              <input type="checkbox" checked={view === "question-unanswered"}
                onChange={e => onView(e.target.checked ? "question-unanswered" : "question")} />还没人回答
            </label>}
            <select aria-label="帖子排序" value={order} onChange={e => onOrder(e.target.value)}>
              {Object.entries(feedOrders).map(([id,item]) => <option key={id} value={id}>
                {id === "replies" && section?.id === "question" ? "回答最多" : item.label}
              </option>)}
            </select>
          </div>
        </>}
        {children}
      </section>
    </div> : <main className="ym-co-admission">
      <header className="ym-co-hero">
        <div><h1>跨校经验交流</h1>
          <p>各校大学生在这里交流选课、保研、科研和实习就业经验。</p></div>
      </header>
      <section className="ym-co-panel ym-co-aside">
        <h2>加入内部试点</h2>
        <p>{user ? (state.membership?.state === "expired"
          ? `社区资格已于 ${expiryLabel(state.membership.expiresAt)} 到期。续期请联系邀请人，或由审核员在「邀请与成员」里延长；已停用的账号无法通过续期恢复。`
          : state.membership?.state === "suspended"
            ? "该账号的社区资格已被停用，需要审核员恢复后才能继续使用。"
            : "当前账号暂无有效社区资格。打开邀请链接或填写邀请码，已过期或停用时请联系邀请人。") :
          "用依门账号登录，再打开收到的邀请链接或填写邀请码。没收到邀请，请联系邀请人。"}</p>
        <div className="ym-co-hero-actions">
          {user && state.membership?.state === "expired" &&
            <RenewalAction membership={state.membership} onRenew={onRenew}/>}
          <button type="button" className="ym-co-primary" onClick={user ? onVerify : onLogin}>{user ? "填写邀请码" : "登录加入"}</button>
          {state.canReview && <button type="button" className="ym-co-quiet" onClick={onReview}>审核台</button>}
        </div>
      </section>
    </main>}
  </div>;
}

function PostCard({ post, matchedReply, state, onPost, onSave, onResource, onProfile, showType }) {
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
      {showType && <span className="ym-co-badge" data-tone={type?.tone}>{type?.label || "话题征集"}</span>}
      {post.example && <span className="ym-co-badge">示例</span>}
      {post.pinned && <span>置顶</span>}
      {post.featured && <span>精选</span>}
      {post.accepted && <span className="ym-co-badge" data-tone="teal">已采纳</span>}
      {post.authorSchool && <span className="ym-co-muted">{post.authorSchool}</span>}
      {circle && <span>{circle.name}</span>}
    </div>
    <h3><PostLink post={post} anchor={anchor} onPost={onPost}/></h3>
    <p className="ym-co-excerpt">{matchedReply ? "回复 · " + matchedReply.body : post.body}</p>
    <ResourceShortcut resource={resource} onResource={onResource} />
    <div className="ym-co-post-end">
      <div className="ym-co-meta">
        <Avatar name={authorName} tone={profile?.tone} src={post.avatarUrl}/>
        <ProfileLink id={post.profileId} onOpen={onProfile}>{authorName}</ProfileLink><span>{post.date}</span>
      </div>
      <div className="ym-co-post-actions">
        <button onClick={() => onPost(post.id, count ? "answers" : "compose")}>{count} {post.type === "question" ? "个回答" : "条回复"}</button>
        <button aria-pressed={saved} onClick={() => onSave(post.id)}>{saved ? "已收藏" : "收藏"}</button>
      </div>
    </div>
  </article>;
}

function Materials({ state, posts, keywords, topic, onTopic, onPost, onResource, onSearchAll, replyMatches, serverPage }) {
  const official = state.resources.filter(item => safeWebUrl(item.url) &&
    keywords.every(keyword => searchText([item.name,item.body]).includes(keyword)));
  const circleIds = new Set(state.posts.filter(post => post.type === "resource").map(post => post.circle || "community"));
  const circles = state.circles.filter(circle => serverPage || circle.id === topic || circleIds.has(circle.id));

  return <>
    {official.length > 0 && <section className="ym-co-panel ym-co-aside" aria-labelledby="ym-co-resources-title">
      <h2 id="ym-co-resources-title">官方入口</h2>
      {official.map(item => <div className="ym-co-source" key={item.id}>
        <div className="ym-co-hero-actions">
          <strong><ResourceLink resource={item} label={`${item.name} ↗`}/></strong>
          {(serverPage || postsForResource(state.posts, item.id).length > 0) &&
            <button type="button" className="ym-co-quiet" onClick={() => onResource(item.id)}>相关讨论</button>}
        </div>
        <p>{item.body}</p>
      </div>)}
    </section>}
    <section className="ym-co-panel ym-co-aside ym-co-materials" aria-labelledby="ym-co-materials-title">
      <div className="ym-co-materials-heading">
        <h2 id="ym-co-materials-title">成员资料</h2>
        {(serverPage || circles.length > 0 || circleIds.has("community") || topic === "community") &&
          <select aria-label="资料主题" value={topic} onChange={event => onTopic(event.target.value)}>
            <option value="">全部主题</option>
            {(serverPage || circleIds.has("community") || topic === "community") && <option value="community">全社区</option>}
            {circles.map(circle => <option key={circle.id} value={circle.id}>{circle.name}</option>)}
          </select>}
      </div>
      {posts.map(post => {
        const circle = state.circles.find(item => item.id === post.circle);
        const names = [post,...(post.replies ?? [])].map(item => item.attachment?.name).filter(Boolean);
        const reply = replyMatches.get(post.id);
        return <article className="ym-co-source" key={post.id}>
          <h3><PostLink post={post} anchor={reply ? "reply-" + reply.id : ""} onPost={onPost}/></h3>
          <div className="ym-co-badges">
            {post.example && <span className="ym-co-badge">示例</span>}
            <span>{circle?.name ?? "全社区"}</span>
            {names.length > 0 && <span>{names[0]}{names.length > 1 ? ` 等 ${names.length} 个附件` : ""}</span>}
          </div>
          <p className="ym-co-excerpt">{reply ? "回复 · " + reply.body : post.body}</p>
        </article>;
      })}
      {!posts.length && <p className="ym-co-muted">{serverPage?.more ? "当前页没有匹配的成员资料。"
        : keywords.length || topic ? "没有找到相关成员资料。" : "还没有成员分享资料。"}</p>}
      {!serverPage?.more && !posts.length && !official.length && keywords.length > 0 &&
        <button type="button" className="ym-co-quiet" onClick={onSearchAll}>搜索全社区</button>}
    </section>
  </>;
}

export function CommunityFeed({ state, view, query, topic, order, highlights, older, serverPage, onTopic, onPost, onSave, onResource, onProfile, onSearchAll }) {
  // #195 同校筛选：按作者资料里的学校过滤当前已加载的帖子。
  const mySchool = state.user?.profile?.school ?? "";
  const [sameSchool, setSameSchool] = useState(false);
  const unanswered = view === "question-unanswered";
  const postType = currentSection(view)?.postType;
  const materials = view === materialsView;
  const selectedTopic = materials && (topic === "community" || state.circles.some(circle => circle.id === topic)) ? topic : "";
  const keywords = searchKeywords(query);
  const replyMatches = new Map();
  const resourceNames = new Map(state.resources.map(item => [item.id,item.name]));
  // 匹配规则（全角半角、推免同义词、回复定位）只在 shared/feed-search.js 实现一份。
  const matchContext = {types: state.types, profiles: state.profiles, resources: resourceNames,
    circles: new Map(state.circles.map(item => [item.id,item.name]))};
  const highlightedIds = new Set(highlights.map(post => post.id));
  const posts = state.posts.filter(post => {
    if (sameSchool && mySchool && post.authorSchool !== mySchool) return false;
    if (highlightedIds.has(post.id)) return false;
    if (serverPage) {
      if (view==="saved" && !state.saved.includes(post.id)) return false;
      const found=post.replies.find(reply=>reply.id===serverPage.matches[post.id]);
      if (found) replyMatches.set(post.id,found);
      return true;
    }
    if (view === "official" && !officialTypes.includes(post.type)) return false;
    if (view === "knowledge" && !["experience", "resource"].includes(post.type)) return false;
    if (materials && (post.type !== "resource" || (selectedTopic && (post.circle || "community") !== selectedTopic))) return false;
    if (postType && post.type !== postType) return false;
    if (unanswered && replyCount(post)) return false;
    if (view === "saved" && !state.saved.includes(post.id)) return false;
    if (view.startsWith("circle-") && view !== "circle-" + post.circle) return false;
    if (!keywords.length) return true;
    const match = matchFeedPost(post, keywords, matchContext);
    if (!match) return false;
    if (match.replyId) replyMatches.set(post.id, post.replies.find(reply => reply.id === match.replyId));
    return true;
  });
  const ordered = serverPage ? posts : orderPosts(posts, order);
  if (materials) return <>{schoolToggle}<Materials state={state} posts={ordered} keywords={keywords} topic={selectedTopic} replyMatches={replyMatches}
    onTopic={onTopic} onPost={onPost} onResource={onResource} onSearchAll={onSearchAll} serverPage={serverPage}/></>;
  const schoolToggle = mySchool ? <div className="ym-co-hero-actions" role="group" aria-label="同校筛选">
    <button type="button" className="ym-co-quiet" aria-pressed={sameSchool}
      onClick={() => setSameSchool(value => !value)}>只看同校（{mySchool}）</button>
  </div> : null;
  const renderCard = (post, showType = true) => <PostCard key={post.id} post={post}
    matchedReply={replyMatches.get(post.id)} state={state} showType={showType}
    onPost={onPost} onSave={onSave} onResource={onResource} onProfile={onProfile}/>;

  if (view === "official" && (ordered.length || !keywords.length)) return <>{schoolToggle}{officialTypes.map(key => {
    const type = state.types[key];
    const group = ordered.filter(post => post.type === key);
    const titleId = `ym-co-official-${key}`;
    return <section key={key} className="ym-co-official-group" aria-labelledby={titleId}>
      <header className="ym-co-official-heading">
        <h2 id={titleId}>{type.label}</h2>
        <span className="ym-co-badge" data-tone={type.tone}>{state.profiles[type.role].name}发布</span>
      </header>
      {group.length ? group.map(post => renderCard(post, false)) : <p className="ym-co-muted">暂无{type.label}。</p>}
    </section>;
  })}</>;
  const listKey = JSON.stringify([view, query, order]);
  if (serverPage && ordered.length) return <>{schoolToggle}{ordered.map(post=>renderCard(post))}</>;
  if (serverPage?.more) return <StatePanel title="当前页没有匹配的帖子"/>;
  if (ordered.length) return <>{schoolToggle}<PostResults key={listKey} listKey={listKey} posts={ordered} renderCard={renderCard} older={older}/></>;
  if (highlights.length) return null;
  return <StatePanel title={keywords.length ? "未找到匹配的帖子" : "暂无帖子"}
    message={keywords.length ? "试试更短的关键词。" : unanswered ? "当前没有待回答的问题。" : undefined}>
    {keywords.length > 0 && view !== "all" && <Button variant="quiet" onClick={onSearchAll}>搜索全社区</Button>}
  </StatePanel>;
}

const postsPerPage = 20;

// older：服务端还有更早的帖子时，列表到底后用它按游标再取一页（#228）。
function PostResults({ listKey, posts, renderCard, older }) {
  const [loadingOlder, setLoadingOlder] = useState(false), [olderError, setOlderError] = useState("");
  const [limit, setLimit] = useState(() => {
    const previous = window.history.state?.communityPostLimit;
    return previous?.listKey === listKey ? previous.limit : postsPerPage;
  });
  function rememberLimit(next) {
    setLimit(next);
    window.history.replaceState({ ...window.history.state, communityPostLimit: { listKey, limit: next } }, "");
  }
  async function loadOlder() {
    setLoadingOlder(true); setOlderError("");
    try {
      await older();
      rememberLimit(limit + postsPerPage);
    } catch (err) {
      setOlderError(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  }
  const shown = Math.min(limit, posts.length);
  return <>
    {posts.slice(0, limit).map(post => renderCard(post))}
    {(posts.length > postsPerPage || older) && <div className="ym-co-post-more">
      <p role="status">{older ? `已显示 ${shown} 篇帖子，还有更早的帖子` : `已显示 ${shown} / ${posts.length} 篇帖子`}</p>
      {limit < posts.length ? <Button onClick={() => rememberLimit(limit + postsPerPage)}>显示更多帖子</Button>
        : older ? <Button disabled={loadingOlder} onClick={loadOlder}>{loadingOlder ? "正在加载…" : "加载更早的帖子"}</Button>
        : <Button onClick={() => {
          rememberLimit(postsPerPage);
          document.getElementById("ym-co-results")?.focus();
        }}>返回列表顶部</Button>}
      {olderError && <p role="alert">{olderError}</p>}
    </div>}
  </>;
}

export function WorkDiscussion({ id, request, onPost, onCompose }) {
  const [result,setResult] = useState(null);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request("/api/community/works/"+encodeURIComponent(id),undefined,controller.signal)
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  },[id,attempt,request]);
  if (!result) return <main><StatePanel heading="h1" title={error ? "暂时无法查看作品讨论" : "正在加载作品讨论…"}
    kind={error ? "error" : "loading"} message={error}>
    {error && <Button onClick={() => {setError(""); setAttempt(attempt+1);}}>重试</Button>}
  </StatePanel></main>;
  return <main className="ym-co-page-stack">
    <section className="ym-co-panel ym-co-aside">
      <h1>{result.work.name} · 社区讨论</h1>
      <div className="ym-co-hero-actions">
        <ResourceLink resource={result.work} label="返回导航作品 ↗"/>
        <Button variant="primary" onClick={() => onCompose(result.work)}>发起讨论</Button>
      </div>
    </section>
    <section className="ym-co-panel ym-co-aside" aria-label="作品相关帖子">
      <h2>相关帖子</h2>
      {result.posts.length ? <ul>{result.posts.map(post => <li key={post.id}><PostLink post={post} onPost={onPost}/></li>)}</ul> :
        <p className="ym-co-muted">还没有关联的讨论。</p>}
    </section>
  </main>;
}

export function ComposeDialog({ state, view, postType, initial, work, editing = false, topicPublication, onClose, onSubmit }) {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState(null);
  const requestedType = postType ?? initial?.type ?? currentSection(view)?.postType;
  const entry = sections.find(item => item.postType && item.postType === requestedType);
  const sharingMaterial = view === materialsView && requestedType === "resource";
  const officialEntry = officialTypes.includes(requestedType) && state.types[requestedType]?.role === state.role
    ? state.types[requestedType] : null;
  const fixedType = editing ? initial.type : entry?.postType ?? (officialEntry || sharingMaterial ? requestedType : undefined);
  const allowed = Object.entries(state.types).filter(([key, item]) =>
    key !== "activity" && (!item.role || item.role === state.role) && (key !== "discussion" || fixedType === "discussion"));
  const defaultType = fixedType ?? allowed.find(([, item]) => item.role === state.role)?.[0]
    ?? (view === "knowledge" ? "experience" : "question");
  const draftKey = editing ? ["ym-co-edit",state.user.id,initial.id].join(":") :
    ["ym-co-draft", state.user.id, state.role, view,
      topicPublication?.topicRound || topicPublication?.answersTopic || initial?.id || work?.id || postType || ""].join(":");
  const editBase = editing ? JSON.stringify([initial.title,initial.body,initial.policy]) : null;
  const policyBlank = { school:"", department:"", cohort:"", source:"" };
  const [fields, setFields] = useState(() => {
    const blank = { type: defaultType, title: "", body: "", circle: view.startsWith("circle-") ? view.slice(7) : "",
      resource: work?.id || "", token: "", policy:null };
    if (initial) Object.assign(blank,{
      type:allowed.some(([key]) => key === initial.type) ? initial.type : defaultType,
      title:initial.title, body:initial.body, circle:initial.circle || "", resource:initial.resource || "", policy:initial.policy,
    });
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey));
      if (!saved || typeof saved.title !== "string" || typeof saved.body !== "string") return blank;
      if (editing && saved.editBase !== editBase) return blank;
      const type = fixedType ?? (allowed.some(([key]) => key === saved.type) ? saved.type : blank.type);
      return {
        title: saved.title, body: saved.body, type,
        token: saved.type === type && typeof saved.token === "string" ? saved.token : "",
        circle: state.circles.some(item => item.id === saved.circle) ? saved.circle : blank.circle,
        resource: work?.id || (state.resources.some(item => item.id === saved.resource) ? saved.resource : ""),
        policy: saved.policy ? Object.fromEntries(Object.entries(policyBlank).map(([key]) =>
          [key,typeof saved.policy[key] === "string" ? saved.policy[key] : ""])) : null,
      };
    } catch { return blank; }
  });
  const postText = fields.title + "\n" + fields.body;
  const policyEnabled = !state.types[fields.type]?.role;
  const showPolicyHint = policyEnabled && (["recommendation", "postgrad-exam"].includes(fields.resource) ||
    (/保研|推免|推荐免试|保送研究生|考研|研究生统考|硕士研究生招生考试/.test(postText) &&
      /政策|规则|办法|细则|规定|通知|方案|简章|公示|名额|指标|资格|排名|成绩|绩点|学分|加分|比例|条件|认定|口径|要求|材料|流程|截止/.test(postText)));
  function saveDraft(next) {
    setFields(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify({...next,editBase})); } catch { /* 私密浏览下仍允许发帖。 */ }
  }

  function change(event) {
    const { name, value } = event.target;
    saveDraft({ ...fields, [name]: value, token: "" });
  }

  function selectAttachment(selected) {
    setFile(selected);
    setError("");
    saveDraft({ ...fields, token: "" });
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
      const { type, circle, resource, policy } = fields;
      saveDraft({ ...fields, token });
      const publication = {type,circle,resource,title,body,policy:policyEnabled ? policy : initial?.policy ?? null};
      if (topicPublication?.topicRound) publication.topicRound=topicPublication.topicRound;
      if (topicPublication?.answersTopic) publication.answersTopic=topicPublication.answersTopic;
      await onSubmit(publication,token,file);
      try { sessionStorage.removeItem(draftKey); } catch { /* 草稿存储不可用。 */ }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  const heading = editing ? "编辑帖子" : topicPublication?.answersTopic ? "发布答疑" : topicPublication?.topicRound ? "提交议题"
    : initial ? "修改发言" : entry?.action ?? (officialEntry ? `发布${officialEntry.label}` : sharingMaterial ? "分享资料" : "发布内容");
  return <Dialog title={heading} close={onClose} busy={pending}>
    <p className="ym-co-muted">{editing ? "保存后继续使用原帖链接，现有回复和附件会保留。" : topicPublication?.caption || "发布后试点成员可见。"}</p>
    {work && <p className="ym-co-muted">关联导航作品 {work.name}</p>}
    <form className="ym-co-form" onSubmit={publish} aria-busy={pending}>
      {!fixedType && <label>内容类型<select name="type" value={fields.type} onChange={change} disabled={pending}>
        {allowed.map(([key, type]) => <option key={key} value={key}>{type.label}</option>)}
      </select></label>}
      <label>标题<input name="title" required maxLength={90} value={fields.title} onChange={change} disabled={pending} /></label>
      {!initial && fields.type==="question" &&
        <QuestionSuggestions key={state.user.id} title={fields.title} posts={state.posts} serverAvailable={state.feedQueryAvailable}/>}
      <label>正文<textarea name="body" required maxLength={4000} rows={5} value={fields.body} onChange={change} disabled={pending}
        aria-describedby={showPolicyHint ? "ym-co-policy-hint" : undefined} /></label>
      {showPolicyHint && <small id="ym-co-policy-hint" className="ym-co-muted">分享升学政策时请注明适用范围，并附官方出处。</small>}
      {policyEnabled && <label className="ym-co-check ym-co-policy-toggle">
        <input type="checkbox" checked={Boolean(fields.policy)} disabled={pending}
          onChange={event => saveDraft({...fields,policy:event.target.checked ? policyBlank : null,token:""})} />补充政策出处
      </label>}
      {policyEnabled && fields.policy && <div className="ym-co-form-row">
        {[["school","适用学校",60],["department","适用院系",60],["cohort","适用届别",20],["source","出处链接",512]].map(([key,label,max]) =>
          <label key={key}>{label}<input type={key === "source" ? "url" : "text"} value={fields.policy[key]} maxLength={max}
            required disabled={pending} onChange={event => saveDraft({
              ...fields,policy:{...fields.policy,[key]:event.target.value},token:"",
            })}/></label>)}
      </div>}
      {!editing && <label>发布位置<select name="circle" value={fields.circle} onChange={change} disabled={pending}>
        <option value="">全体社区</option>
        {state.circles.map(item => <option key={item.id} value={item.id}>{item.name}{item.example ? "（示例）" : ""}</option>)}
      </select></label>}
      {!editing && <AttachmentField file={file} onChange={selectAttachment} onProblem={setError} disabled={pending}/>}
      {editing && initial.attachment && <p className="ym-co-muted">保留附件 {initial.attachment.name}</p>}
      <FormStatus error={error}/>
      <Button type="submit" variant="primary" disabled={pending}>{editing ? pending ? "保存中…" : "保存修改" : pending ? "发布中…" : "发布"}</Button>
    </form>
  </Dialog>;
}
