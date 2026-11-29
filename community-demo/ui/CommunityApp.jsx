import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './community.css';
import { CommunityShell, CommunityFeed, ComposeDialog, navigation } from './CommunityHome.jsx';
import { CommunityThread } from './CommunityThread.jsx';
import { feedOrders } from './feedSort.js';

const labels = Object.fromEntries(navigation.map(item => [item.id, item.label]));
labels['question-unanswered'] = '待回答';
const roles = ['member','mentor','dev'];
const hosted = document.documentElement.dataset.community === 'public';

function sitesAuthLink(signOut = false, intent) {
  const url = new URL(window.location.href);
  if (intent?.kind === 'compose') url.searchParams.set('write', 'post');
  if (intent?.kind === 'reply') url.searchParams.set('write', intent.target || 'reply');
  const returnTo = url.pathname + url.search + url.hash;
  return (signOut ? '/signout-with-chatgpt' : '/signin-with-chatgpt') +
    '?return_to=' + encodeURIComponent(returnTo);
}

function locationState() {
  const url = new URL(window.location.href);
  const match = /^\/forum\/([\w-]+)\/?$/.exec(url.pathname);
  const requested = url.searchParams.get('sort');
  return {postId:match?.[1], view:url.searchParams.get('view') || 'all', query:url.searchParams.get('q') || '',
    order:Object.hasOwn(feedOrders,requested) ? requested : 'active', anchor:url.hash.slice(1), entry:window.history.state};
}

function listUrl(view, query, order = 'active') {
  const params = new URLSearchParams();
  if (view !== 'all') params.set('view', view);
  if (query) params.set('q', query);
  if (order !== 'active') params.set('sort', order);
  return params.size ? '/?' + params : '/';
}

async function request(path, fields) {
  const options = fields === undefined ? {cache:'no-store'} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fields)
  };
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '暂时无法完成，请重试。');
  return data;
}

function Dialog({title, close, children}) {
  const ref = useRef(null);
  useEffect(() => { const node = ref.current; node.showModal(); return () => node.close(); }, []);
  return <div className="ym-co"><dialog className="ym-co-dialog" ref={ref} aria-label={title}
    onCancel={event => {event.preventDefault(); close();}}>
    <button className="ym-co-close" onClick={close} aria-label="关闭">×</button>
    <h2>{title}</h2>{children}
  </dialog></div>;
}

function AccountDialog({onClose,onAuth}) {
  const [mode,setMode] = useState('login');
  const [busy,setBusy] = useState(false), [error,setError] = useState('');
  const login = mode === 'login';
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError('');
    try { await onAuth(mode,fields); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <Dialog title={login ? '登录社区' : '注册试玩账号'} close={onClose}>
    <form className="ym-co-form" onSubmit={submit}>
      <label>用户名<input name="name" autoComplete="username" required maxLength={24} pattern="[a-zA-Z0-9_]+" placeholder="字母、数字或下划线"/></label>
      <label>密码<input name="password" type="password" autoComplete={login?'current-password':'new-password'} minLength={6} maxLength={128} required/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="ym-co-primary" disabled={busy}>{login ? '登录' : '注册并登录'}</button>
      <button type="button" className="ym-co-quiet" onClick={() => {setError('');setMode(login?'register':'login');}}>
        {login ? '没有账号？注册本机账号' : '已有账号？登录'}</button>
    </form>
  </Dialog>;
}

function App() {
  const [route,setRoute] = useState(locationState);
  const [snapshot,setSnapshot] = useState(null), [connection,setConnection] = useState('');
  const [overlay,setOverlay] = useState(null), [notice,setNotice] = useState('');
  const [previewRole,setPreviewRole] = useState(() => {
    try { const saved = sessionStorage.getItem('community-preview-role'); return roles.includes(saved) ? saved : 'member'; }
    catch { return 'member'; }
  });
  const revision = useRef(0), resume = useRef(null), restored = useRef(null);

  const sync = useCallback(async () => {
    const version = ++revision.current;
    try {
      let data = await request('/api/community');
      // Windows 上仍在运行的旧版服务会提供新版静态页面，但缺少排序数据。
      if (!hosted && ['127.0.0.1','localhost'].includes(location.hostname) && location.port==='8787' &&
          data.posts.some(post => post.publishedAt == null)) {
        const upgrade = new URL(location.href);
        upgrade.port='8788'; location.replace(upgrade); return data;
      }
      if (version === revision.current) {
        if (hosted && data.user && !restored.current) {
          let saveIntent;
          try {
            saveIntent=JSON.parse(sessionStorage.getItem('ym-site-save'));
            sessionStorage.removeItem('ym-site-save');
          } catch { /* 收藏仍可手动操作。 */ }
          if (saveIntent?.until>Date.now() && data.posts.some(p=>p.id===saveIntent.id)) {
            try {
              await request('/api/community/posts/'+encodeURIComponent(saveIntent.id)+'/save',{saved:true});
              data={...data,saved:[...new Set([...data.saved,saveIntent.id])]};
            } catch {setNotice('登录成功，请再点一次收藏。');}
          }
          const url = new URL(window.location.href);
          const write = url.searchParams.get('write');
          if (write) {
            url.searchParams.delete('write');
            const entry = {...window.history.state};
            if (write === 'post' && !locationState().postId) setOverlay({kind:'compose'});
            else if (locationState().postId) entry.communityThreadIntent = {
              post:locationState().postId, target:write === 'reply' ? '' : write
            };
            window.history.replaceState(entry,'',url); setRoute(locationState());
          }
        }
        setSnapshot(data);setConnection('');
      }
      return data;
    } catch (err) {
      if (version === revision.current) setConnection('社区暂时未连接。');
      throw err;
    }
  }, []);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) sync().catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, hosted ? 15000 : 4500);
    window.addEventListener('focus',refresh); document.addEventListener('visibilitychange',refresh);
    const back = () => {setOverlay(null);setNotice('');setRoute(locationState());};
    window.history.scrollRestoration = 'manual';
    window.addEventListener('popstate',back);
    return () => {clearInterval(timer);window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);window.removeEventListener('popstate',back);};
  }, [sync]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''),5500);
    return () => clearTimeout(timer);
  }, [notice]);
  const loaded = Boolean(snapshot);
  useLayoutEffect(() => {
    if (!loaded || restored.current === route) return;
    restored.current = route;
    if (!route.postId) window.scrollTo(0, route.entry?.scrollY || 0);
  }, [route,loaded]);

  if (!snapshot) return <div className="ym-co"><p role="status">{connection || '正在打开社区…'}
    {connection && <button onClick={() => sync().catch(() => {})}>重试</button>}</p></div>;

  const state = hosted || snapshot.user ? snapshot : {...snapshot, role:previewRole};
  const view = Object.hasOwn(labels,route.view) || state.circles.some(c => 'circle-'+c.id === route.view) ? route.view : 'all';
  const current = route.postId && state.posts.find(p => p.id === route.postId);
  const viewLabel = labels[view] || state.circles.find(c => 'circle-'+c.id === view)?.name || '社区首页';

  function go(url, info, replace = false) {
    const currentEntry = {...window.history.state,scrollY:window.scrollY};
    window.history.replaceState(currentEntry,'');
    if (replace) window.history.replaceState({...currentEntry,...info},'',url);
    else window.history.pushState({internal:true,...info},'',url);
    setOverlay(null); setNotice(''); setRoute(locationState());
  }
  function openPost(id,anchor='') {
    go('/forum/'+encodeURIComponent(id)+(anchor?'#'+encodeURIComponent(anchor):''),
      {originLabel:current ? '原帖' : viewLabel});
  }
  function backToSource() {
    if (route.entry?.internal) window.history.back();
    else go(listUrl(current?.circle ? 'circle-'+current.circle : 'all',''),{},true);
  }
  function signIn(next, intent) {
    resume.current = typeof next === 'function' ? next : null;
    setOverlay({kind:'account', intent});
  }
  async function auth(mode,fields) {
    await request('/api/account/'+mode,fields);
    await request('/api/community/role',{role:previewRole});
    const nextState = await sync();
    setOverlay(null);
    const next = resume.current; resume.current = null;
    if (next) await next(nextState);
  }
  function close() {resume.current=null;setOverlay(null);}
  function perform(action) {action().catch(err => setNotice(err.message));}
  function switchRole(role) {
    if (!roles.includes(role)) return;
    setPreviewRole(role);
    try {sessionStorage.setItem('community-preview-role',role);} catch { /* 当前标签页仍然可用。 */ }
    if (state.user) perform(async () => {await request('/api/community/role',{role});await sync();});
  }
  function compose() {
    if (!state.user) return signIn(() => setOverlay({kind:'compose'}),{kind:'compose'});
    setOverlay({kind:'compose'});
  }
  async function publish(fields,token) {
    const result = await request('/api/community/posts',{...fields,token});
    await sync();
    if (result.decision === 'review') {setOverlay(null);setNotice(result.reason || '已提交，等待审核。');}
    else openPost(result.id);
    return result;
  }
  async function reply(fields,token) {
    const result = await request('/api/community/posts/'+current.id+'/replies',{...fields,token});
    await sync();
    return result;
  }
  function save(id) {
    async function toggle(data) {
      await request('/api/community/posts/'+id+'/save',{saved:!data.saved.includes(id)});
      await sync();
    }
    if (!state.user) return signIn(toggle,{kind:'save',id});
    return toggle(state).catch(err => {setNotice(err.message);});
  }
  async function accept(replyId) {
    await request('/api/community/posts/'+current.id+'/accept',{replyId});
    await sync();
  }
  async function showReview() {
    const items=await request('/api/community/review');
    setOverlay({kind:'review',items});
  }
  async function reviewItem(id,verdict) {
    await request('/api/community/review/'+encodeURIComponent(id),{verdict});
    await sync(); await showReview();
  }
  const resource = overlay?.kind === 'resource' && state.resources.find(r => r.id === overlay.id);
  return <>
    <CommunityShell state={state} view={view} query={route.query} order={route.order} detail={Boolean(route.postId)}
      onView={(v, q = route.query) => go(listUrl(v,q,route.order),{})}
      onQuery={q => go(listUrl(view,q,route.order),{},true)} onOrder={order => go(listUrl(view,route.query,order),{scrollY:0})}
      onRole={switchRole} onCompose={compose} onResource={id => setOverlay({kind:'resource',id})}
      onLogin={() => signIn()} onLogout={() => perform(async () => {
        if (hosted) {window.open(sitesAuthLink(true),'_top');return;}
        await request('/api/account/logout',{}); setPreviewRole('member');
        try {sessionStorage.removeItem('community-preview-role');} catch {}
        await sync(); setNotice('已退出登录。');
      })}>
      {connection && <p role="alert">{connection} <button onClick={() => sync().catch(() => {})}>重试</button></p>}
      {notice && <p role="status" className="ym-co-notice">{notice}</p>}
      {!!state.notices?.length && <button className="ym-co-quiet" style={{justifySelf:'start'}} onClick={() => setOverlay({kind:'notices'})}>我的审核记录 · {state.notices.length}</button>}
      {state.canReview && <button className="ym-co-quiet" style={{justifySelf:'start'}} onClick={() => perform(showReview)}>待审核发言</button>}
      {current ? <CommunityThread state={state} post={current} anchor={route.anchor} originLabel={route.entry?.originLabel}
        onBack={backToSource} onPost={openPost} onSave={save} onReply={reply} onAccept={accept}
        onLogin={target => signIn(undefined,{kind:'reply',target})}/> :
        route.postId ? <section className="ym-co-panel ym-co-aside"><p>这条帖子暂时不可查看。</p><button className="ym-co-quiet" onClick={backToSource}>返回社区</button></section> :
          <CommunityFeed state={state} view={view} query={route.query} order={route.order} onPost={openPost} onSave={save} onResource={id => setOverlay({kind:'resource',id})}/>}
    </CommunityShell>
    {overlay?.kind === 'account' && (hosted
      ? <Dialog title="登录社区" close={close}><p>登录后即可发帖、回复和收藏。</p>
          <a className="ym-co-resource-link" href={sitesAuthLink(false,overlay.intent)} target="_top" onClick={() => {
            if (overlay.intent?.kind==='save') {
              try {sessionStorage.setItem('ym-site-save',JSON.stringify({id:overlay.intent.id,until:Date.now()+900000}));} catch {}
            }
          }}>使用 ChatGPT 登录</a></Dialog>
      : <AccountDialog onClose={close} onAuth={auth}/>)}
    {overlay?.kind === 'compose' && <div className="ym-co"><ComposeDialog state={state} view={view} onClose={close} onSubmit={publish}/></div>}
    {resource && <Dialog title={resource.name} close={close}><p>{resource.body}</p>
      {resource.url && <a href={resource.url} target="_blank" rel="noopener noreferrer">查看原文 ↗</a>}
      <h3>相关帖子</h3>{state.posts.filter(p => p.resource===resource.id || p.replies.some(r => r.resource===resource.id)).map(p =>
        <button key={p.id} className="ym-co-related" onClick={() => openPost(p.id,p.resource===resource.id?'':'reply-'+p.replies.find(r=>r.resource===resource.id).id)}>{p.title}</button>)}</Dialog>}
    {overlay?.kind === 'notices' && <Dialog title="我的审核记录" close={close}>
      {state.notices.map(n => <p key={n.id}><strong>{{allow:'已公开',review:'待审核',revise:'需修改'}[n.decision]}</strong>　{n.reason}</p>)}
    </Dialog>}
    {overlay?.kind === 'review' && state.canReview && <Dialog title="待审核发言" close={close}>
      {!overlay.items.length && <p>暂无待审核发言。</p>}
      {overlay.items.map(item => <section className="ym-co-aside" key={item.id}>
        <h3>{item.title}</h3><p>{item.body}</p><small>{item.reason}</small>
        <div><button className="ym-co-quiet" onClick={() => perform(() => reviewItem(item.id,'allow'))}>通过</button>
          <button className="ym-co-quiet" onClick={() => perform(() => reviewItem(item.id,'revise'))}>退回修改</button></div>
      </section>)}
    </Dialog>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
