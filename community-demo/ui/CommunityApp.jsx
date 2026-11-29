import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './community.css';
import { CommunityShell, CommunityFeed, ComposeDialog, navigation } from './CommunityHome.jsx';
import { CommunityThread } from './CommunityThread.jsx';
import { feedOrders } from './feedSort.js';
import { ContentDialog, Dialog, NoticeDialog, ResourceLink, ReviewDialog, VerificationDialog } from './PilotDialogs.jsx';

const labels = Object.fromEntries(navigation.map(item => [item.id, item.label]));
labels['question-unanswered'] = '待回答';

function sitesAuthLink(signOut = false, intent) {
  const url = new URL(window.location.href);
  if (intent?.kind === 'compose') url.searchParams.set('write', intent.postType ? 'post-'+intent.postType : 'post');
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

function App() {
  const [route,setRoute] = useState(locationState);
  const [snapshot,setSnapshot] = useState(null), [connection,setConnection] = useState('');
  const [overlay,setOverlay] = useState(null), [notice,setNotice] = useState('');
  const [replyRevision,setReplyRevision] = useState(null);
  const revision = useRef(0), restored = useRef(null), resumed = useRef(false);

  const sync = useCallback(async () => {
    const version = ++revision.current;
    try {
      let data = await request('/api/community');
      if (version === revision.current) {
        if (data.user && !resumed.current) {
          resumed.current=true;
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
            if (['post','post-question','post-discussion'].includes(write) && !locationState().postId) {
              const intent={kind:'compose',postType:write.split('-')[1]};
              setOverlay(data.user.phoneVerified ? intent : {kind:'verify',intent});
            } else if (locationState().postId) entry.communityThreadIntent = {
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
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus',refresh); document.addEventListener('visibilitychange',refresh);
    const back = () => {setOverlay(null);setReplyRevision(null);setNotice('');setRoute(locationState());};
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

  const state = snapshot;
  const view = Object.hasOwn(labels,route.view) || state.circles.some(c => 'circle-'+c.id === route.view) ? route.view : 'all';
  const current = route.postId && state.posts.find(p => p.id === route.postId);
  const viewLabel = labels[view] || state.circles.find(c => 'circle-'+c.id === view)?.name || '社区首页';

  function go(url, info, replace = false) {
    const currentEntry = {...window.history.state,scrollY:window.scrollY};
    window.history.replaceState(currentEntry,'');
    if (replace) window.history.replaceState({...currentEntry,...info},'',url);
    else window.history.pushState({internal:true,...info},'',url);
    setOverlay(null); setReplyRevision(null); setNotice(''); setRoute(locationState());
  }
  function openPost(id,anchor='') {
    go('/forum/'+encodeURIComponent(id)+(anchor?'#'+encodeURIComponent(anchor):''),
      {originLabel:current ? '原帖' : viewLabel});
  }
  function backToSource() {
    if (route.entry?.internal) window.history.back();
    else go(listUrl(current?.circle ? 'circle-'+current.circle : 'all',''),{},true);
  }
  function signIn(intent) {setOverlay({kind:'account',intent});}
  function close() {setOverlay(null);}
  function perform(action) {action().catch(err => setNotice(err.message));}
  function compose(postType) {
    const intent={kind:'compose',postType};
    if (!state.user) return signIn(intent);
    setOverlay(state.user.phoneVerified ? intent : {kind:'verify',intent});
  }
  async function verify(fields) {
    await request('/api/community/verify',fields);
    await sync();
    setOverlay(overlay.intent || null);
    setNotice('手机号核验通过。');
  }
  async function publish(fields,token) {
    const result = await request('/api/community/posts',{...fields,token});
    await sync();
    if (result.decision === 'allow') openPost(result.id);
    else {setOverlay(null);setNotice(result.reason || '已提交，等待审核。');}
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
    if (!state.user) return signIn({kind:'save',id});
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
  async function showNotices() {
    await sync();
    setOverlay({kind:'notices'});
  }
  async function updateReview() {
    const items=await request('/api/community/review');
    setOverlay(currentOverlay=>currentOverlay?.kind === 'review' ? {...currentOverlay,items,error:''} : currentOverlay);
  }
  async function reviewItem(id,fields) {
    await request('/api/community/review/'+encodeURIComponent(id),fields);
    await sync();
    await updateReview();
  }
  async function dismiss(id) {
    try {
      await request('/api/community/reports/'+encodeURIComponent(id)+'/dismiss',{});
      await updateReview();
    } catch (err) {
      setOverlay(value=>value?.kind === 'review' ? {...value,error:err.message} : value);
    }
  }
  function revise(item) {
    if (item.type !== 'reply') return setOverlay({kind:'compose',initial:item});
    const post=state.posts.find(p=>p.id===item.post);
    if (!post || (item.parent && !post.replies.some(r=>r.id===item.parent))) {
      close();
      setNotice('原帖或上级回复已撤下。');
      return;
    }
    openPost(item.post,item.parent ? 'reply-'+item.parent : 'compose');
    setReplyRevision({...item,key:crypto.randomUUID()});
  }
  function contentAction(action,target,fromReview=false) {
    setOverlay({kind:'content',action,target,fromReview});
  }
  async function submitAction(fields) {
    const {action,target,fromReview}=overlay;
    await request('/api/community/posts/'+encodeURIComponent(target.post)+'/'+action,{...fields,replyId:target.replyId});
    await sync();
    if (fromReview) await showReview();
    else {
      close();
      setNotice({report:'已提交举报。',withdraw:'已撤回。',hide:'已下架。'}[action]);
    }
  }
  const resource = overlay?.kind === 'resource' && state.resources.find(r => r.id === overlay.id);
  const related = resource ? state.posts.filter(post=>post.resource===resource.id || post.replies.some(reply=>reply.resource===resource.id)) : [];
  return <>
    <CommunityShell state={state} view={view} query={route.query} order={route.order} detail={Boolean(route.postId)}
      onView={(v, q = route.query) => go(listUrl(v,q,route.order),{})}
      onQuery={q => go(listUrl(view,q,route.order),{},true)} onOrder={order => go(listUrl(view,route.query,order),{scrollY:0})}
      onCompose={compose} onResource={id => setOverlay({kind:'resource',id})}
      onVerify={() => setOverlay({kind:'verify'})} onLogin={() => signIn()}
      onLogout={() => window.open(sitesAuthLink(true),'_top')}>
      {connection && <p role="alert">{connection} <button onClick={() => sync().catch(() => {})}>重试</button></p>}
      {notice && <p role="status" className="ym-co-notice">{notice}</p>}
      {(!!state.notices?.length || state.canReview) && <div className="ym-co-hero-actions">
        {!!state.notices?.length && <button className="ym-co-quiet" onClick={() => perform(showNotices)}>我的发言记录</button>}
        {state.canReview && <button className="ym-co-quiet" onClick={() => perform(showReview)}>审核台</button>}
      </div>}
      {current ? <CommunityThread state={state} post={current} anchor={route.anchor} originLabel={route.entry?.originLabel} revision={replyRevision}
        onBack={backToSource} onPost={openPost} onSave={save} onReply={reply} onAccept={accept}
        onContent={contentAction} onVerify={() => setOverlay({kind:'verify'})}
        onLogin={target => signIn({kind:'reply',target})}/> :
        route.postId ? <section className="ym-co-panel ym-co-aside"><p>这条帖子暂时不可查看。</p><button className="ym-co-quiet" onClick={backToSource}>返回社区</button></section> :
          <CommunityFeed state={state} view={view} query={route.query} order={route.order} onPost={openPost} onSave={save} onResource={id => setOverlay({kind:'resource',id})}/>}
    </CommunityShell>
    {overlay?.kind === 'account' &&
      <Dialog title="登录社区" close={close}><p>受邀且完成手机号核验后，可以提交发帖和回复。</p>
          <a className="ym-co-resource-link" href={sitesAuthLink(false,overlay.intent)} target="_top" onClick={() => {
            if (overlay.intent?.kind==='save') {
              try {sessionStorage.setItem('ym-site-save',JSON.stringify({id:overlay.intent.id,until:Date.now()+900000}));} catch {}
            }
          }}>使用 ChatGPT 登录</a></Dialog>}
    {overlay?.kind === 'verify' && state.user && <VerificationDialog user={state.user} close={close} verify={verify}/>}
    {overlay?.kind === 'compose' && state.user?.phoneVerified && <div className="ym-co">
      <ComposeDialog state={state} view={view} postType={overlay.postType} initial={overlay.initial} onClose={close} onSubmit={publish}/>
    </div>}
    {resource && <Dialog title={resource.name} close={close}><p>{resource.body}</p>
      <ResourceLink resource={resource}/>
      <h3>相关讨论</h3>{!related.length && <p>暂无相关帖子。</p>}
      {related.map(p =>
        <button key={p.id} className="ym-co-related" onClick={() => openPost(p.id,p.resource===resource.id?'':'reply-'+p.replies.find(r=>r.resource===resource.id).id)}>{p.title}</button>)}</Dialog>}
    {overlay?.kind === 'notices' && <NoticeDialog notices={state.notices} verified={state.user?.phoneVerified}
      close={close} revise={revise} openPost={openPost}
      withdraw={item => contentAction('withdraw',{post:item.post,replyId:item.type==='reply' ? item.id : null})}/>}
    {overlay?.kind === 'review' && state.canReview && <ReviewDialog items={overlay.items} close={close} error={overlay.error}
      invite={fields => request('/api/community/invite',fields)} review={reviewItem} dismiss={dismiss}
      hide={item => contentAction('hide',{post:item.post,replyId:item.reply || null},true)}/>}
    {overlay?.kind === 'content' && <ContentDialog action={overlay.action}
      close={() => overlay.fromReview ? perform(showReview) : close()} submit={submitAction}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
