import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { postsForResource } from '../shared/content.js';
import './community.css';
import { CommunityShell, CommunityFeed, ComposeDialog, materialsView, navigation } from './CommunityHome.jsx';
import { CommunityThread } from './CommunityThread.jsx';
import { feedOrders, homeHighlights } from './feedSort.js';
import { ActivityDialog, CircleDialog, ContentDialog, Dialog, NavigationLogin, ResourceLink, ReviewDialog, VerificationDialog } from './PilotDialogs.jsx';
import { ProfilePage, profilePath } from './ProfilePage.jsx';
import { isPublicPreview, pageUrl } from './pageUrl.js';

const demo = __YIMEN_PUBLIC_PREVIEW__ ? await import('../dev/public-preview.js') : null;

const labels = Object.fromEntries(navigation.map(item => [item.id, item.label]));
labels['question-unanswered'] = '待回答';
labels[materialsView] = '资料汇总';

const inviteStorageKey = 'ym-trial-invitation';
const inviteInLocation = () => /^#invite=([a-f0-9]{16})$/i.exec(window.location.hash)?.[1] || '';

function authLink(mode, signOut = false, intent) {
  const url = new URL(window.location.href);
  if (intent?.kind === 'compose') url.searchParams.set('write', intent.postType ? 'post-'+intent.postType : 'post');
  if (intent?.kind === 'reply') url.searchParams.set('write', intent.target || 'reply');
  if (inviteInLocation()) url.hash = '';
  const returnTo = url.pathname + url.search + url.hash;
  const endpoint = mode === 'preview' ? (signOut ? '/trial-signout' : '/trial-signin') : '/signout-with-chatgpt';
  return endpoint + '?return_to=' + encodeURIComponent(returnTo);
}

function locationState() {
  const url = new URL(window.location.href);
  const path = isPublicPreview ? url.searchParams.get('screen') || url.pathname : url.pathname;
  const match = /^\/forum\/([\w-]+)\/?$/.exec(path);
  const profile = /^\/u\/([a-f0-9-]{36})\/?$/.exec(path);
  const requested = url.searchParams.get('sort');
  return {postId:match?.[1], profileId:profile?.[1], ownProfile:/^\/profile\/?$/.test(path),
    view:url.searchParams.get('view') || 'all', query:url.searchParams.get('q') || '', topic:url.searchParams.get('topic') || '',
    order:Object.hasOwn(feedOrders,requested) ? requested : 'active', anchor:url.hash.slice(1), entry:window.history.state};
}

function listUrl(view, query, order = 'active', topic = '') {
  const params = new URLSearchParams();
  if (view !== 'all') params.set('view', view);
  if (query) params.set('q', query);
  if (order !== 'active') params.set('sort', order);
  if (view === materialsView && topic) params.set('topic',topic);
  return params.size ? '/?' + params : '/';
}

async function request(path, fields, signal) {
  const image = fields instanceof Blob;
  const form = fields instanceof FormData;
  const options = fields === undefined ? {cache:'no-store'} : {
    method:'POST', headers:form ? undefined : {'Content-Type':image ? fields.type : 'application/json'},
    body:form || image ? fields : JSON.stringify(fields)
  };
  const response = await (demo?.fetchPreview ?? fetch)(path, {...options,signal});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '暂时无法完成，请重试。');
  return data;
}

const readProfile = (id,signal) => request('/api/community/profiles/'+encodeURIComponent(id),undefined,signal);

async function downloadPreviewFile(path, name) {
  const response = await demo.fetchPreview(path);
  if (!response.ok) throw new Error('当前身份无法下载这份附件。');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function publicationPayload(fields,token,file) {
  const content = {...fields,token};
  if (!file) return content;
  const form = new FormData();
  form.set('content',JSON.stringify(content));
  form.set('attachment',file);
  return form;
}

function App() {
  const [route,setRoute] = useState(locationState);
  const [snapshot,setSnapshot] = useState(null), [connection,setConnection] = useState('');
  const [inviteCode,setInviteCode] = useState(() => {
    const code = inviteInLocation();
    if (code) return code;
    try { return sessionStorage.getItem(inviteStorageKey) || ''; } catch { return ''; }
  });
  const [overlay,setOverlay] = useState(null), [notice,setNotice] = useState('');
  const [replyRevision,setReplyRevision] = useState(null);
  const revision = useRef(0), restored = useRef(null), resumed = useRef(false);
  const focusResults = useRef(false);

  const signedIn = Boolean(snapshot?.user);
  const admitted = Boolean(snapshot?.user?.admitted);
  useEffect(() => {
    function captureInvite() {
      const code = inviteInLocation();
      if (!code) return;
      try { sessionStorage.setItem(inviteStorageKey,code); } catch { /* 当前页面仍可兑换。 */ }
      window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
      setInviteCode(code);
      setRoute(locationState());
      if (signedIn && !admitted) setOverlay(current => current?.kind==='verify' ? current : {kind:'verify'});
    }
    captureInvite();
    window.addEventListener('hashchange',captureInvite);
    return () => window.removeEventListener('hashchange',captureInvite);
  }, [signedIn,admitted]);
  useEffect(() => {
    if (!inviteCode || !signedIn) return;
    if (!admitted) {
      setOverlay(current => current ?? {kind:'verify'});
      return;
    }
    try { sessionStorage.removeItem(inviteStorageKey); } catch { /* 私密浏览可能禁止访问。 */ }
    setInviteCode('');
  }, [inviteCode,signedIn,admitted]);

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
              setOverlay(data.user.admitted ? intent : {kind:'verify',intent});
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
    if (route.postId) return;
    window.scrollTo(0, route.entry?.scrollY || 0);
    if (focusResults.current) {
      focusResults.current = false;
      document.getElementById('ym-co-results')?.focus();
    }
  }, [route,loaded]);

  if (!snapshot) return <div className="ym-co"><p role="status">{connection || '正在打开社区…'}
    {connection && <button onClick={() => sync().catch(() => {})}>重试</button>}</p></div>;

  const state = snapshot;
  const profileScreen = Boolean(route.profileId || route.ownProfile);
  const view = Object.hasOwn(labels,route.view) || state.circles.some(c => 'circle-'+c.id === route.view) ? route.view : 'all';
  const current = route.postId && state.posts.find(p => p.id === route.postId);
  const viewLabel = labels[view] || state.circles.find(c => 'circle-'+c.id === view)?.name || '社区首页';
  const highlights = view === 'all' && !route.postId && !profileScreen && !route.query.trim()
    ? homeHighlights(state.posts) : [];

  function go(url, info, replace = false) {
    url = pageUrl(url);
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
  function submitSearch(value) {
    if (!route.postId && !profileScreen) {
      document.getElementById('ym-co-results')?.focus();
      return;
    }
    searchAll(value);
  }
  function searchAll(value) {
    const query = value.trim();
    if (!query) return;
    focusResults.current = true;
    go(listUrl('all',query,route.order),{scrollY:0});
  }
  function signIn(intent) {setOverlay({kind:'account',intent});}
  async function selectDemo(name) {
    demo.selectPreviewAccount(name);
    const current = await sync();
    go('/',{},true);
    if (current.user && !current.user.admitted && !current.canReview) setOverlay({kind:'verify'});
  }
  async function loginWithNavigation(fields) {
    const intent = overlay.intent;
    await request('/api/community/login',fields);
    const data = await sync();
    if (!data.user) throw new Error('登录没有生效，请重试。');
    if (data.user.admitted) setOverlay(intent || null);
    else setOverlay({kind:'verify',intent});
  }
  async function logout() {
    if (demo) return selectDemo('guest');
    if (state.authMode !== 'supabase') {
      window.open(authLink(state.authMode,true),'_top');
      return;
    }
    await request('/api/community/logout',{});
    resumed.current = false;
    await sync();
    go('/',{},true);
  }
  function openProfile(id = state.user?.profile?.id) {
    const path = profilePath(id);
    if (window.location.pathname !== path) go(path,{originLabel:current ? '原帖' : viewLabel});
  }
  function close() {setOverlay(null);}
  function perform(action) {action().catch(err => setNotice(err.message));}
  function compose(postType) {
    const intent={kind:'compose',postType};
    if (!state.user) return signIn(intent);
    setOverlay(state.user.admitted ? intent : {kind:'verify',intent});
  }
  async function verify(fields) {
    await request('/api/community/verify',fields);
    await sync();
    setOverlay(overlay.intent || null);
    setNotice('已加入试点。');
  }
  async function saveProfile(path,fields) {
    const profile = await request(path,fields);
    setSnapshot(data => data?.user?.profile?.id===profile.id
      ? {...data,user:{...data.user,name:profile.name,profile}} : data);
    sync().catch(() => {});
  }
  async function createCircle(fields) {
    const circle = await request('/api/community/circles',fields);
    setSnapshot(data => data?.user?.admitted && !data.circles.some(item=>item.id===circle.id)
      ? {...data,circles:[...data.circles,circle]} : data);
    go(listUrl('circle-'+circle.id,''),{scrollY:0});
    sync().catch(() => {});
  }
  async function publish(fields,token,file) {
    const result = await request('/api/community/posts',publicationPayload(fields,token,file));
    await sync();
    if (result.decision === 'allow') openPost(result.id);
    else {setOverlay(null);setNotice(result.reason || '已提交，等待审核。');}
    return result;
  }
  async function reply(fields,token,file) {
    const result = await request('/api/community/posts/'+current.id+'/replies',publicationPayload(fields,token,file));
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
  async function lock(locked) {
    await request('/api/community/posts/'+current.id+'/lock',{locked});
    await sync();
  }
  async function showReview() {
    const items=await request('/api/community/review');
    setOverlay({kind:'review',items});
  }
  async function manageInvitation(fields) {
    const result = await request('/api/community/invite',fields);
    if (Object.hasOwn(result,'mentorAccess')) {
      setOverlay(current => current?.kind === 'review'
        ? {...current,items:{...current.items,mentorAccess:result.mentorAccess}} : current);
    }
    return result;
  }
  function showActivity() {
    setOverlay({kind:'activity'});
    sync().catch(() => {});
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
  const related = resource ? postsForResource(state.posts, resource.id) : [];
  return <>
    {demo && <div className="ym-co ym-co-demo-bar">
      <span><strong>D9 公开试玩</strong>　使用模拟身份，刷新恢复示例。</span>
      <button className="ym-co-secondary" type="button" onClick={() => signIn()}>切换模拟身份</button>
    </div>}
    <CommunityShell state={state} view={view} query={route.query} order={route.order} postId={route.postId} highlights={highlights}
      profileScreen={profileScreen} ownProfile={route.ownProfile}
      onView={(v, q = route.query) => go(listUrl(v,q,route.order,v === view ? route.topic : ''),{})}
      onQuery={q => go(listUrl(view,q,route.order,route.topic),{},true)} onSearch={submitSearch}
      onOrder={order => go(listUrl(view,route.query,order,route.topic),{scrollY:0})}
      onCompose={compose} onPost={openPost}
      onLogin={() => signIn()} onAccount={() => openProfile()} onActivity={showActivity}
      onCreateCircle={() => setOverlay({kind:'create-circle'})}
      onVerify={() => setOverlay({kind:'verify'})} onReview={() => perform(showReview)}>
      {connection && <p role="alert">{connection} <button onClick={() => sync().catch(() => {})}>重试</button></p>}
      {notice && <p role="status" className="ym-co-notice">{notice}</p>}
      {state.canReview && <div className="ym-co-hero-actions">
        <button className="ym-co-quiet" onClick={() => perform(showReview)}>审核台</button>
      </div>}
      {profileScreen && state.user ? <ProfilePage key={route.profileId ?? 'own'} user={state.user}
        id={route.profileId} roleLabel={state.profiles[state.role].label} read={readProfile} back={backToSource}
        verify={() => setOverlay({kind:'verify'})} logout={() => perform(logout)}
        saveProfile={fields => saveProfile('/api/community/profile',fields)}
        uploadAvatar={image => saveProfile('/api/community/profile/avatar',image)}/> :
        current ? <CommunityThread state={state} post={current} anchor={route.anchor} originLabel={route.entry?.originLabel} revision={replyRevision}
        onBack={backToSource} onPost={openPost} onSave={save} onReply={reply} onAccept={accept} onLock={lock}
        onContent={contentAction} onVerify={() => setOverlay({kind:'verify'})} onProfile={openProfile}
        onLogin={target => signIn({kind:'reply',target})}
        onDownload={demo ? (path,name) => perform(() => downloadPreviewFile(path,name)) : undefined}/> :
        route.postId ? <section className="ym-co-panel ym-co-aside"><p>这条帖子暂时不可查看。</p><button className="ym-co-quiet" onClick={backToSource}>返回社区</button></section> :
          <CommunityFeed state={state} view={view} query={route.query} topic={route.topic} order={route.order} highlights={highlights}
            onTopic={value => go(listUrl(view,route.query,route.order,value),{})}
            onPost={openPost} onSave={save} onSearchAll={() => searchAll(route.query)}
            onProfile={openProfile} onResource={id => setOverlay({kind:'resource',id})}/>}
    </CommunityShell>
    {overlay?.kind === 'account' &&
      <Dialog title={demo ? "选择模拟身份" : "登录社区"} close={close}>
        {demo ? <div className="ym-co-hero-actions">
          {Object.entries(demo.previewAccounts).map(([name,label]) =>
            <button type="button" key={name} className="ym-co-secondary" onClick={() => perform(() => selectDemo(name))}>{label}</button>)}
        </div> : state.authMode === 'preview' ? <a className="ym-co-resource-link" href={authLink(state.authMode,false,overlay.intent)} target="_top" onClick={() => {
            if (overlay.intent?.kind==='save') {
              try {sessionStorage.setItem('ym-site-save',JSON.stringify({id:overlay.intent.id,until:Date.now()+900000}));} catch {}
            }
          }}>选择本机测试身份</a> : state.authMode === 'supabase'
            ? <NavigationLogin signIn={loginWithNavigation} otpUrl={state.navigationOtpUrl}/>
            : <p>正式试点的依门账号入口尚待接通。</p>}
      </Dialog>}
    {overlay?.kind === 'activity' && admitted && <ActivityDialog state={state} close={close} openPost={openPost}
      revise={revise} withdraw={item => contentAction('withdraw',{post:item.post,replyId:item.type==='reply' ? item.id : null})}/>}
    {overlay?.kind === 'create-circle' && admitted && <CircleDialog close={close} create={createCircle}/>}
    {overlay?.kind === 'verify' && signedIn && !admitted && <VerificationDialog key={inviteCode} user={state.user} code={inviteCode}
      close={close} verify={verify}/>}
    {overlay?.kind === 'compose' && admitted && <div className="ym-co">
      <ComposeDialog state={state} view={view} postType={overlay.postType} initial={overlay.initial} onClose={close} onSubmit={publish}/>
    </div>}
    {resource && <Dialog title={resource.name} close={close}><p>{resource.body}</p>
      <ResourceLink resource={resource}/>
      <h3>相关讨论</h3>{!related.length && <p>暂无相关帖子。</p>}
      {related.map(p =>
        <button key={p.id} className="ym-co-related" onClick={() => openPost(p.id,p.resource===resource.id?'':'reply-'+p.replies.find(r=>r.resource===resource.id).id)}>{p.title}</button>)}</Dialog>}
    {overlay?.kind === 'review' && state.canReview && <ReviewDialog items={overlay.items} close={close} error={overlay.error}
      invite={manageInvitation} review={reviewItem} dismiss={dismiss}
      hide={item => contentAction('hide',{post:item.post,replyId:item.reply || null},true)}/>}
    {overlay?.kind === 'content' && <ContentDialog action={overlay.action}
      close={() => overlay.fromReview ? perform(showReview) : close()} submit={submitAction}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
