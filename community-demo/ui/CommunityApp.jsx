import { demo, request } from './community-client.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { communityJoinReturn, communityPage } from '../shared/routes.js';
import './community.css';
import { Button, Dialog, StatePanel } from './CommunityUI.jsx';
import { CommunityShell, CommunityFeed, ComposeDialog, materialsView, navigation, WorkDiscussion } from './CommunityHome.jsx';
import { CommunityThread } from './CommunityThread.jsx';
import { feedOrders, homeHighlights } from './feedSort.js';
import { ActivityDialog, CircleDialog, ContentDialog, JoinIdentity, NavigationLogin, ResourceLink, ReviewPanel, VerificationForm } from './PilotDialogs.jsx';
import { AccountSecurity, ProfileCard, ProfilePage, profilePath } from './ProfilePage.jsx';
import { isPublicPreview, pageUrl } from './pageUrl.js';
import { pageTitle } from './document-title.js';
import { IdentityApplication } from './IdentityApplications.jsx';
import { Notifications } from './Notifications.jsx';
import { TopicBoard, TopicThread } from './TopicCollection.jsx';
import { ForumNotifications } from './ForumNotifications.jsx';
import { ActivityBoard, ActivityRegistration } from './Activities.jsx';
import { RelatedResourcePosts, ServerFeed } from './ServerFeed.jsx';
import { communityWorkId } from '../../shared/community-work.js';
import { errorMessage } from "./error-message.js";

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
  const requested = url.searchParams.get('sort');
  const identity = url.searchParams.get('identity') || '';
  return {...communityPage(path),
    identityApplication:/^[a-f0-9-]{36}$/.test(identity) ? identity : '',
    view:url.searchParams.get('view') || 'all', query:url.searchParams.get('q') || '', topic:url.searchParams.get('topic') || '',
    order:Object.hasOwn(feedOrders,requested) ? requested : 'active', anchor:url.hash.slice(1), entry:window.history.state,
    workId:path === '/' ? communityWorkId(url.searchParams.get('work')) : '',
    returnTo:communityJoinReturn(url.searchParams.get('return_to'),url.origin,isPublicPreview)};
}

function listUrl(view, query, order = 'active', topic = '') {
  const params = new URLSearchParams();
  if (view !== 'all') params.set('view', view);
  if (query) params.set('q', query);
  if (order !== 'active') params.set('sort', order);
  if (view === materialsView && topic) params.set('topic',topic);
  return params.size ? '/?' + params : '/';
}

async function readIdentityEvidence(path, signal) {
  const response = await (demo?.fetchPreview ?? fetch)(path,{cache:'no-store',signal});
  if (!response.ok) throw new Error('这张认证截图已不可查看。');
  const file = await response.blob();
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('暂时无法显示截图。'));
    reader.readAsDataURL(file);
  });
}

const pageSize = {older:100, all:200};
const emptyExtra = {posts:new Map(), cursor:undefined};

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


function ProfileCardDialog({ id, read, onClose, onOpenFull }) {
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setProfile(null);
    setError('');
    read(id, controller.signal)
      .then(setProfile)
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause.message || '资料暂时不可查看。');
      });
    return () => controller.abort();
  }, [id, read, attempt]);

  return <Dialog title="成员资料" close={onClose}>
    {profile ? <ProfileCard profile={profile} compact onOpenFull={targetId => {
      onClose();
      onOpenFull(targetId);
    }}/> : <StatePanel title={error ? "个人主页暂不可查看" : "正在读取成员资料…"}
      kind={error ? "error" : "loading"} message={error}>
      {error && <Button onClick={() => setAttempt(value => value + 1)}>重试</Button>}
    </StatePanel>}
  </Dialog>;
}

function App() {
  const [route,setRoute] = useState(locationState);
  const [snapshot,setSnapshot] = useState(null), [connection,setConnection] = useState('');
  const [featured,setFeatured] = useState(null);
  const feedCache = useRef(new Map());
  // #252 服务端分页：发帖/编辑/撤回/下架/回复这类写操作会同时改动多条帖子，已加载的每一页都会过期。
  // ServerFeed 用自己的 ref 存页面，只让它 recheck 最后一页，前面几页的旧标题、旧回复数会留在界面上。
  // 所以写入成功后清空 endpoint 缓存并递增 feedRevision，让 ServerFeed 的 key 变化后整体重挂载、
  // 从第一页重新取，以服务器结果为准。另一条路是逐页按游标重取全部已加载页，请求数与失败态都更复杂，故选重挂载。
  const [feedRevision,setFeedRevision] = useState(0);
  function invalidateFeed() {
    feedCache.current.clear();
    setFeedRevision(value => value + 1);
  }
  const [inviteCode,setInviteCode] = useState(() => {
    const code = inviteInLocation();
    if (code) return code;
    try { return sessionStorage.getItem(inviteStorageKey) || ''; } catch { return ''; }
  });
  const [overlay,setOverlay] = useState(null), [notice,setNotice] = useState('');
  const [reviewData,setReviewData] = useState(null);
  const reviewRead = useRef(0), reviewActor = useRef(null);
  const [replyRevision,setReplyRevision] = useState(null);
  const revision = useRef(0), restored = useRef(null), resumed = useRef(false);
  const focusResults = useRef(false);
  // #228 分页：快照只带最近活跃的一页（窗口），每 15 秒刷新的也只是这一页。
  // 更早的帖子、直达的单帖和按需拉取的全量放在 extra 里，和窗口合并后交给页面。
  const [extra,setExtra] = useState(emptyExtra);
  const [allStatus,setAllStatus] = useState('idle'), [lookup,setLookup] = useState(null);
  const extraRef = useRef(emptyExtra), openId = useRef(null), viewer = useRef(undefined), generation = useRef(0);
  const allLoadedAt = useRef(0), loadingAll = useRef(null);
  extraRef.current = extra;
  openId.current = route.postId || null;

  const addPosts = useCallback((list, changes = {}) => setExtra(current => {
    const posts = new Map(current.posts);
    for (const post of list) posts.set(post.id, post);
    return {...current, posts, ...changes};
  }), []);
  const refreshPost = useCallback(async id => {
    const round = generation.current;
    try {
      const {post} = await request('/api/community/posts/'+encodeURIComponent(id));
      if (round !== generation.current) return;
      addPosts([post]);
      setLookup(current => current?.id === id ? null : current);
    } catch (err) {
      if (round !== generation.current) return;
      if (err.status === 404) setExtra(current => {
        if (!current.posts.has(id)) return current;
        const posts = new Map(current.posts);
        posts.delete(id);
        return {...current, posts};
      });
      if (id === openId.current) setLookup({id, status:err.status === 404 ? 'missing' : 'error', message:errorMessage(err)});
    }
  }, [addPosts]);
  // 搜索、筛选、换排序、打开资料和「回复我的」需要完整列表：现在按游标取回全部帖子，仍在浏览器里算。
  // 以后服务端支持搜索和筛选，只需替换这一个函数。
  const loadAll = useCallback(() => {
    if (Date.now() - allLoadedAt.current < 60000) return Promise.resolve();
    if (loadingAll.current) return loadingAll.current;
    const round = generation.current;
    setAllStatus('loading');
    const loading = (async () => {
      const posts = new Map();
      let cursor = '';
      do {
        const page = await request('/api/community/posts?sort=active&limit='+pageSize.all
          + (cursor ? '&cursor='+encodeURIComponent(cursor) : ''));
        for (const post of page.posts) posts.set(post.id, post);
        cursor = page.cursor;
      } while (cursor);
      if (round !== generation.current) return;
      allLoadedAt.current = Date.now();
      setExtra({posts, cursor:null});
      setAllStatus('idle');
    })().catch(err => {
      if (round === generation.current) setAllStatus('error');
      throw err;
    }).finally(() => {
      if (loadingAll.current === loading) loadingAll.current = null;
    });
    loadingAll.current = loading;
    return loading;
  }, []);
  async function loadOlder(cursor) {
    const round = generation.current;
    const page = await request('/api/community/posts?sort=active&limit='+pageSize.older+'&cursor='+encodeURIComponent(cursor));
    if (round === generation.current) addPosts(page.posts, {cursor:page.cursor});
  }

  const signedIn = Boolean(snapshot?.user);
  const admitted = Boolean(snapshot?.user?.admitted);
  const pagedFeed = Boolean(snapshot?.feedQueryAvailable);
  const reviewer = route.screen === 'review' && snapshot?.canReview ? snapshot.user?.id : null;
  reviewActor.current = reviewer;
  const refreshReview = useCallback(async (signal) => {
    if (!reviewer || reviewActor.current !== reviewer) return;
    const round = ++reviewRead.current;
    setReviewData(previous => previous?.reviewer === reviewer
      ? {...previous,loading:true} : {reviewer,items:null,error:'',loading:true});
    try {
      const items = await request('/api/community/review', undefined, signal);
      if (!signal?.aborted && round === reviewRead.current) setReviewData({ reviewer, items, error: '' });
    } catch (err) {
      if (!signal?.aborted && round === reviewRead.current) setReviewData(previous => ({
        reviewer, items: previous?.reviewer === reviewer ? previous.items : null, error: errorMessage(err),
      }));
    }
  }, [reviewer]);
  useEffect(() => {
    const controller = new AbortController();
    refreshReview(controller.signal);
    return () => { controller.abort(); ++reviewRead.current; };
  }, [refreshReview]);

  async function loadReviewPage(kind,cursor) {
    if (reviewData?.loading || reviewActor.current !== reviewer) return;
    const round = reviewRead.current;
    const params = new URLSearchParams({queue:kind,cursor});
    const page = await request('/api/community/review/page?'+params);
    if (round !== reviewRead.current) return;
    if (!Array.isArray(page[kind]) || !page.cursors || !Object.hasOwn(page.cursors,kind)) {
      throw new Error('审核队列暂时无法继续加载，请刷新后重试。');
    }
    setReviewData(previous => {
      const items = previous?.items;
      if (previous?.reviewer !== reviewer || items?.cursors?.[kind] !== cursor) return previous;
      const seen = new Set(items[kind].map(item => item.id));
      const more = page[kind].filter(item => !seen.has(item.id));
      return {...previous,items:{...items,[kind]:[...items[kind],...more],
        cursors:{...items.cursors,[kind]:page.cursors[kind]}}};
    });
  }

  function retireReviewItems(kind,ids) {
    if (!ids.length || reviewActor.current !== reviewer) return;
    ++reviewRead.current;
    const handled = new Set(ids);
    setReviewData(previous => previous?.reviewer === reviewer && previous.items
      ? {...previous,loading:false,items:{...previous.items,
        [kind]:previous.items[kind].filter(item => !handled.has(item.id))}} : previous);
  }

  useEffect(() => {
    function captureInvite() {
      const code = inviteInLocation();
      if (!code) return;
      try { sessionStorage.setItem(inviteStorageKey,code); } catch { /* 当前页面仍可兑换。 */ }
      window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
      setInviteCode(code);
      setRoute(locationState());
    }
    captureInvite();
    window.addEventListener('hashchange',captureInvite);
    return () => window.removeEventListener('hashchange',captureInvite);
  }, []);
  useEffect(() => {
    if (!inviteCode || !signedIn) return;
    if (!admitted) {
      if (route.screen !== 'join') setOverlay(current => current ?? {kind:'verify'});
      return;
    }
    try { sessionStorage.removeItem(inviteStorageKey); } catch { /* 私密浏览可能禁止访问。 */ }
    setInviteCode('');
  }, [inviteCode,signedIn,admitted,route.screen]);

  const sync = useCallback(async () => {
    const version = ++revision.current;
    try {
      let data = await request('/api/community?compact=1');
      if (version === revision.current) {
        if (data.user && !resumed.current) {
          resumed.current=true;
          let saveIntent;
          try {
            saveIntent=JSON.parse(sessionStorage.getItem('ym-site-save'));
            sessionStorage.removeItem('ym-site-save');
          } catch { /* 收藏仍可手动操作。 */ }
          if (saveIntent?.until>Date.now()) {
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
        if (data.user?.id !== viewer.current) {
          // 换了身份：清掉另取的帖子，它们的「是否本人」等字段属于上一个身份。
          viewer.current = data.user?.id;
          feedCache.current.clear();
          generation.current++;
          allLoadedAt.current = 0;
          loadingAll.current = null;
          setExtra(emptyExtra); setAllStatus('idle'); setLookup(null);
        } else {
          const open = openId.current;
          if (open && data.user?.admitted && extraRef.current.posts.has(open) && !data.posts.some(p => p.id === open)) {
            refreshPost(open);
          }
        }
        setSnapshot(data);setConnection('');
      }
      return data;
    } catch (err) {
      if (version === revision.current) setConnection('社区暂时未连接。');
      throw err;
    }
  }, [refreshPost]);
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
  const posts = useMemo(() => {
    if (!snapshot) return [];
    const windowIds = new Set(snapshot.posts.map(post => post.id));
    return [...snapshot.posts, ...[...extra.posts.values()].filter(post => !windowIds.has(post.id))];
  }, [snapshot, extra]);
  const knownPost = Boolean(route.postId && posts.some(post => post.id === route.postId));
  useEffect(() => {
    if (!admitted || !route.postId || knownPost || lookup?.id === route.postId) return;
    setLookup({id:route.postId, status:'loading'});
    refreshPost(route.postId);
  }, [admitted, route.postId, knownPost, lookup, refreshPost]);
  const wantsAll = !pagedFeed && admitted && (route.view !== 'all' || Boolean(route.query.trim()) || route.order !== 'active'
    || overlay?.kind === 'resource' || overlay?.kind === 'activity');
  const viewerId = snapshot?.user?.id;
  useEffect(() => {
    if (wantsAll) loadAll().catch(() => {});
  }, [wantsAll, viewerId, loadAll]);
  const isHome = route.screen === 'home' && route.view === 'all' && !route.query.trim();
  // 重点区只取决于「谁在看」：admitted 与 viewerId 都是快照里的原始值，普通 sync 不会改变它们，
  // 所以 15 秒轮询不会再重复请求 /feed/highlights。写入成功后 feedRevision 递增，重点区随之刷新，
  // 撤回、下架、编辑之后重点区仍然正确。
  useEffect(() => {
    if (!admitted || !pagedFeed || !isHome) return;
    const controller=new AbortController();
    request('/api/community/feed/highlights',undefined,controller.signal)
      .then(data=>{if (!controller.signal.aborted) setFeatured({viewerId,posts:data.posts});})
      .catch(()=>{if (!controller.signal.aborted) setFeatured({viewerId,posts:[]});});
    return ()=>controller.abort();
  },[admitted,pagedFeed,isHome,viewerId,feedRevision]);
  useLayoutEffect(() => {
    if (!loaded || restored.current === route) return;
    restored.current = route;
    if (route.postId) return;
    window.scrollTo(0, route.entry?.scrollY || 0);
    if (focusResults.current) {
      focusResults.current = false;
      document.getElementById('ym-co-results')?.focus();
    }
    if (route.entry?.internal) document.getElementById('ym-co-screen')?.focus({preventScroll:true});
  }, [route,loaded]);

  if (!snapshot) return <main className="ym-co ym-co-admission">
    <StatePanel title={connection ? '暂时无法打开社区' : '正在打开社区…'} heading="h1"
      kind={connection ? 'error' : 'loading'} message={connection || '正在加载社区与账号状态。'}>
      {connection && <Button onClick={() => sync().catch(() => {})}>重试</Button>}
    </StatePanel>
  </main>;

  const state = {...snapshot, posts};
  const olderCursor = extra.cursor !== undefined ? extra.cursor : snapshot.postsCursor;
  const profileScreen = Boolean(route.profileId || route.ownProfile);
  const standalonePage = Boolean(route.workId) || ['join', 'review', 'missing', 'security', 'activities'].includes(route.screen)
    || (!admitted && route.screen !== 'home');
  const view = Object.hasOwn(labels,route.view) || state.circles.some(c => 'circle-'+c.id === route.view) ? route.view : 'all';
  const current = route.postId && state.posts.find(p => p.id === route.postId);
  const viewLabel = labels[view] || state.circles.find(c => 'circle-'+c.id === view)?.name || '社区首页';
  const highlights = view === 'all' && !route.postId && !profileScreen && !route.query.trim()
    ? pagedFeed ? (featured?.viewerId===viewerId ? featured.posts : []) : homeHighlights(state.posts) : [];

  // #309：标签页标题跟随当前页面；拿不到内容（未入会、无权限、已撤回）时只用站点名，不泄露标题。
  const pageName = route.screen === 'member' ? state.profiles?.[route.profileId]?.name : undefined;
  useEffect(() => {
    document.title = pageTitle(route, {post: current, profileName: pageName, viewLabel});
  }, [route, current?.title, pageName, viewLabel]);

  function go(url, info, replace = false) {
    url = pageUrl(url);
    const currentEntry = {...window.history.state,scrollY:window.scrollY};
    window.history.replaceState(currentEntry,'');
    if (replace) window.history.replaceState({...currentEntry,...info},'',url);
    else window.history.pushState({internal:true,...info},'',url);
    setOverlay(null); setReplyRevision(null); setNotice(''); setRoute(locationState());
  }
  function openPost(id,anchor='') {
    // 服务端分页下 compact 快照里没有帖子：先把页面上已有的完整帖子（重点区轮播）注入 extra，
    // 免得点进详情时先闪一下「正在打开帖子…」再等单帖 GET 回来。列表里的帖子由 ServerFeed 自己注入。
    if (!state.posts.some(post => post.id === id)) {
      const hit = highlights.find(post => post.id === id);
      if (hit) addPosts([hit]);
    }
    go('/forum/'+encodeURIComponent(id)+(anchor?'#'+encodeURIComponent(anchor):''),
      {originLabel:current ? '原帖' : route.screen==='activities' ? '活动招募' : viewLabel});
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
    const intent = overlay?.intent;
    resumed.current = false;
    demo.selectPreviewAccount(name);
    const current = await sync();
    if (current.user && !current.user.admitted && !current.canReview && !['join', 'review'].includes(route.screen)) {
      setOverlay({kind:'verify',intent});
    } else setOverlay(current.user?.admitted ? intent || null : null);
  }
  async function loginWithNavigation(fields) {
    const intent = overlay.intent;
    await request('/api/community/login',fields);
    const data = await sync();
    if (!data.user) throw new Error('登录没有生效，请重试。');
    if (data.user.admitted) setOverlay(intent || null);
    else setOverlay(route.screen === 'join' || data.canReview && route.screen === 'review' ? null : {kind:'verify',intent});
  }
  async function logout() {
    if (demo) {await selectDemo('guest'); go('/',{},true); return;}
    if (state.authMode !== 'supabase') {
      window.open(authLink(state.authMode,true),'_top');
      return;
    }
    await request('/api/community/logout',{});
    resumed.current = false;
    await sync();
    go('/',{},true);
  }
  function openFullProfile(id) {
    const path = profilePath(id);
    if ((id ? route.profileId !== id : route.screen !== 'profile')) go(path,{originLabel:current ? '原帖' : viewLabel});
  }
  function openProfile(id) {
    if (!id) return openFullProfile();
    if (!state.user) return signIn();
    if (!admitted) return setOverlay({kind:'verify'});
    setOverlay({kind:'profile-card',id});
  }
  function close() {setOverlay(null);}
  function perform(action) {action().catch(err => setNotice(errorMessage(err)));}

  // #304 申请续期：提交后刷新快照，让提醒条显示「已提交」。
  function renew() {
    perform(async () => {
      await request('/api/community/membership/renew', {});
      await sync();
      setNotice('续期申请已提交，审核员处理后会显示新的到期日。');
    });
  }

  // 审核员处理续期：延长 30 天或拒绝，处理完刷新审核队列。
  async function decideRenewal(owner, action) {
    await request('/api/community/review/membership/' + encodeURIComponent(owner), {action});
    await refreshReview();
    setNotice(action === 'extend' ? '已为成员延长 30 天。' : '已拒绝这条续期申请。');
  }

  // #306 板块精选帖：审核员或宗主在帖子详情里设置/取消。
  async function featurePost(id, featured) {
    await request('/api/community/posts/' + encodeURIComponent(id) + '/feature', {featured});
    await sync();
    invalidateFeed();
    setNotice(featured ? '已设为精选。' : '已取消精选。');
  }
  function compose(postType,topicPublication) {
    const intent={kind:'compose',postType,topicPublication};
    if (!state.user) return signIn(intent);
    setOverlay(state.user.admitted ? intent : {kind:'verify',intent});
  }
  async function verify(fields) {
    await request('/api/community/verify',fields);
    await finishJoin();
  }
  function openJoinApplication() {
    const url = new URL(window.location.href);
    const target = communityJoinReturn(url.pathname+url.search+url.hash,url.origin,isPublicPreview);
    const destination = target ? '/join?'+new URLSearchParams({return_to:target}) : '/join';
    go(destination,{joinIntent:overlay?.intent});
  }
  async function finishJoin() {
    const onApplication = route.screen === 'join';
    const intent = onApplication ? route.entry?.joinIntent : overlay?.intent;
    const data = await sync();
    if (!data.user?.admitted) throw new Error('加入状态暂未更新，请刷新后重试。');
    if (onApplication && route.returnTo) go(route.returnTo,{},true);
    setOverlay(intent || null);
    setNotice('已加入依门社区。');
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
    invalidateFeed();
    if (result.decision === 'allow') openPost(result.id);
    else {
      setOverlay(null);
      setNotice(result.decision === 'review' ? '已提交复核。可在「我的动态 → 我的发言」查看进度。'
        : result.reason || '可在「我的动态 → 我的发言」查看处理结果。');
    }
    return result;
  }
  async function reply(fields,token,file) {
    const result = await request('/api/community/posts/'+current.id+'/replies',publicationPayload(fields,token,file));
    await sync();
    invalidateFeed();
    return result;
  }
  async function editPost(fields) {
    const original = overlay.initial;
    const result = await request('/api/community/posts/'+encodeURIComponent(original.id)+'/edit',{
      title:fields.title,body:fields.body,policy:fields.policy,
      original:{title:original.title,body:original.body,policy:original.policy},
    });
    await sync();
    close();
    invalidateFeed();
    setNotice(result.decision==='review' ? '修改已提交复核，可在「我的发言」查看进度。' : '已保存帖子修改。');
    return result;
  }
  function save(id) {
    async function toggle(data) {
      await request('/api/community/posts/'+id+'/save',{saved:!data.saved.includes(id)});
      await sync();
    }
    if (!state.user) return signIn({kind:'save',id});
    return toggle(state).catch(err => {setNotice(errorMessage(err));});
  }
  async function accept(replyId) {
    await request('/api/community/posts/'+current.id+'/accept',{replyId});
    await sync();
    invalidateFeed();
  }
  async function markHelpful(replyId,helpful) {
    await request('/api/community/posts/'+current.id+'/replies/'+encodeURIComponent(replyId)+'/helpful',{helpful});
    await sync();
  }
  async function lock(locked) {
    await request('/api/community/posts/'+current.id+'/lock',{locked});
    await sync();
    invalidateFeed();
  }
  function showReview() { if (route.screen !== 'review') go('/review',{}); }
  async function manageInvitation(fields) {
    const result = await request(Array.isArray(fields.accounts) ? '/api/community/invite/batch' : '/api/community/invite',fields);
    if (Object.hasOwn(result,'mentorAccess')) {
      setReviewData(current => current?.reviewer === reviewer && current.items
        ? {...current,items:{...current.items,mentorAccess:result.mentorAccess}} : current);
    }
    return result;
  }
  function updateUnread(count) {
    setSnapshot(data => data && data.unreadNotifications !== count ? {...data,unreadNotifications:count} : data);
  }
  function showActivity() {
    setOverlay({kind:'activity'});
    sync().catch(() => {});
  }
  async function reviewItem(id,fields) {
    await request('/api/community/review/'+encodeURIComponent(id),fields);
    retireReviewItems('pending',[id]);
    sync().catch(() => {});
  }
  async function dismiss(ids) {
    const done = [], failed = [];
    for (const [index,id] of ids.entries()) {
      if (reviewActor.current !== reviewer) break;
      try {
        await request('/api/community/reports/'+encodeURIComponent(id)+'/dismiss',{});
        done.push(id);
      } catch (err) {
        failed.push({id,message:errorMessage(err)});
        if (err.status === 429) {
          failed.push(...ids.slice(index+1).map(next => ({id:next,message:errorMessage(err)})));
          break;
        }
      }
    }
    retireReviewItems('reports',done);
    if (done.length) await refreshReview();
    return {done,failed};
  }
  async function revise(item) {
    if (item.type !== 'reply') return setOverlay({kind:'compose',initial:item});
    let post=state.posts.find(p=>p.id===item.post);
    if (!post) {
      try {
        post=(await request('/api/community/posts/'+encodeURIComponent(item.post))).post;
        addPosts([post]);
      } catch { /* 下面按原帖已撤下提示。 */ }
    }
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
    const result = await request('/api/community/posts/'+encodeURIComponent(target.post)+'/'+action,{...fields,replyId:target.replyId});
    await sync();
    invalidateFeed();
    // 正在看的帖子由 sync 刷新；从「我的发言」等处操作的窗口外帖子在这里刷新。
    if (target.post !== openId.current && extraRef.current.posts.has(target.post)) refreshPost(target.post);
    if (fromReview) {close(); await refreshReview();}
    else {
      close();
      setNotice({report:result.status==='resolved' ? '这条举报已处理，可在我的动态查看。' : '已提交举报，可在我的动态查看进度。',
        withdraw:'已撤回。',hide:'已下架。',restore:'已恢复。'}[action]);
    }
  }
  const resource = overlay?.kind === 'resource' && state.resources.find(r => r.id === overlay.id);
  const allNotice = wantsAll && allStatus !== 'idle';
  const status = connection || notice || allNotice ? <>
    {connection && <p role="alert">{connection} <Button onClick={() => sync().catch(() => {})}>重试</Button></p>}
    {notice && <p role="status" className="ym-co-notice">{notice}</p>}
    {allNotice && (allStatus === 'loading'
      ? <p role="status" className="ym-co-notice">正在加载全部帖子，结果稍后补全…</p>
      : <p role="alert">没能加载全部帖子，当前结果可能不完整。 <Button onClick={() => loadAll().catch(() => {})}>重试</Button></p>)}
  </> : null;

  function openVerification() {setOverlay({kind:'verify'});}

  function restrictedPage(title, message, action) {
    return <main><StatePanel title={title} heading="h1" kind="restricted" message={message}>
      {action}
      <Button variant="quiet" onClick={backToSource}>返回社区</Button>
    </StatePanel></main>;
  }

  function renderPage() {
    if (route.screen === 'missing') return restrictedPage('找不到这个页面', '请检查链接，或回到社区首页。');
    if (route.workId) {
      if (!admitted) return restrictedPage('加入试点后查看作品讨论','用依门账号登录并加入试点后，可以继续打开这份作品的讨论。',
        <Button variant="primary" onClick={signedIn ? openVerification : () => signIn()}>{signedIn ? '申请加入' : '登录加入'}</Button>);
      return <WorkDiscussion key={route.workId} id={route.workId} request={request} onPost={openPost}
        onCompose={work => setOverlay({kind:'compose',postType:'discussion',work})}/>;
    }

    if (route.screen==='activities') {
      if (!admitted) return restrictedPage('加入试点后查看活动','用依门账号登录并接受邀请后，可查看和参与活动。',
        <Button variant="primary" onClick={signedIn ? openVerification : () => signIn()}>{signedIn ? '填写邀请码' : '登录加入'}</Button>);
      return <ActivityBoard key={state.user.id} request={request} openPost={openPost} publish={publish} back={backToSource}/>;
    }

    if (route.screen === 'join') {
      if (!signedIn) return restrictedPage('加入试点', '请用依门账号登录后提交申请或接受邀请。',
        <Button variant="primary" onClick={() => signIn()}>登录加入</Button>);
      if (admitted) return <main><StatePanel title="已加入试点" heading="h1" kind="success" message="可以浏览帖子并参与讨论。">
        <Button variant="primary" onClick={() => go(route.returnTo || '/',{},Boolean(route.returnTo))}>
          {route.returnTo ? '返回原页面' : '进入社区'}
        </Button>
      </StatePanel></main>;
      return <main className="ym-co-panel ym-co-aside ym-co-join">
        <h1>加入试点</h1>
        {state.identityGroups ? <>
          <IdentityApplication key={state.user.id+(route.entry?.identityNotification || '')} groups={state.identityGroups} request={request}
            readEvidence={readIdentityEvidence} admitted={finishJoin}/>
          <details className="ym-co-identity-legacy">
            <summary>查看 UID 和加入代码</summary>
            <JoinIdentity user={state.user}/>
          </details>
          <details className="ym-co-identity-legacy" open={inviteCode ? true : undefined}>
            <summary>使用已有邀请码</summary>
            <VerificationForm key={inviteCode} user={state.user} code={inviteCode} verify={verify} showIdentity={false}/>
          </details>
        </> : <VerificationForm key={inviteCode} user={state.user} code={inviteCode} verify={verify}/>}
        <Button variant="quiet" onClick={backToSource}>返回社区</Button>
      </main>;
    }

    if (route.screen === 'review') {
      if (!signedIn) return restrictedPage('审核台', '请登录获授权的依门账号。',
        <Button variant="primary" onClick={() => signIn()}>登录</Button>);
      if (!reviewer) return restrictedPage('当前账号无审核权限', '仅审核人员可以查看邀请和举报队列。');
      const queue = reviewData?.reviewer === reviewer ? reviewData : null;
      return <main className="ym-co-page-stack">
        <Button variant="quiet" className="ym-profile-back" onClick={backToSource}>← 返回社区</Button>
        {queue?.items ? <ReviewPanel key={reviewer+route.identityApplication+(route.entry?.identityNotification || '')} items={queue.items} error={queue.error}
          identity={state.identityGroups ? {request,readEvidence:readIdentityEvidence,applicationId:route.identityApplication} : null}
          invite={manageInvitation} renew={decideRenewal} dismiss={dismiss}
          review={{decide:reviewItem,refresh:() => refreshReview(),loadPage:loadReviewPage,refreshing:queue.loading}}
          hide={item => contentAction('hide',{post:item.post,replyId:item.reply || null},true)}
          restore={item => contentAction('restore',{post:item.post,replyId:item.reply || null},true)}/> :
          <StatePanel heading="h1" title={queue?.error ? '暂时无法打开审核台' : '正在打开审核台…'}
            kind={queue?.error ? 'error' : 'loading'} message={queue?.error || '正在加载审核队列。'}>
            {queue?.error && <Button onClick={() => refreshReview()}>重试</Button>}
          </StatePanel>}
      </main>;
    }

    if (!signedIn && profileScreen) return restrictedPage('个人主页', '登录依门账号后可继续。',
      <Button variant="primary" onClick={() => signIn()}>登录</Button>);
    if (!admitted && (route.profileId || route.postId)) return restrictedPage(
      route.postId ? '加入试点后查看帖子' : '加入试点后查看成员主页',
      signedIn ? '当前账号暂无有效资格。填写邀请码后将继续打开当前页面。' : '用依门账号登录并加入试点后，将继续打开当前页面。',
      <Button variant="primary" onClick={signedIn ? openVerification : () => signIn()}>{signedIn ? '填写邀请码' : '登录加入'}</Button>);

    if (route.screen === 'security') return <AccountSecurity user={state.user} verify={openVerification}
      openProfile={() => openProfile()} logout={() => perform(logout)}/>;
    if (profileScreen) return <ProfilePage key={route.profileId ?? 'own'} user={state.user}
      id={route.profileId} roleLabel={state.profiles[state.role].label} read={readProfile} back={backToSource}
      openSecurity={() => go('/profile/security',{})}
      saveProfile={fields => saveProfile('/api/community/profile',fields)}
      uploadAvatar={image => saveProfile('/api/community/profile/avatar',image)}/>;

    if (current) return <CommunityThread state={state} post={current} anchor={route.anchor} originLabel={route.entry?.originLabel} revision={replyRevision}
      onBack={backToSource} onPost={openPost} onSave={save} onReply={reply} onAccept={accept} onHelpful={markHelpful} onLock={lock}
      topicPanel={admitted && ['discussion','letter'].includes(current.type) &&
        <TopicThread key={current.id} postId={current.id} request={request} canManage={state.canManageTopics}
          compose={compose} openPost={openPost}/>}
      onContent={contentAction} onEdit={post => setOverlay({kind:'compose',initial:post,editing:true})}
      onFeature={featurePost}
      onVerify={openVerification} onProfile={openProfile}
      onLogin={target => signIn({kind:'reply',target})}
      activityRegistration={current.type==='activity' && <ActivityRegistration key={current.id} id={current.id} request={request}/>}
      readFeed={pagedFeed ? request : undefined}
      onDownload={demo ? (path,name) => perform(() => downloadPreviewFile(path,name)) : undefined}
      request={request} compose={compose} canManageTopics={state.canManageTopics}/>;
    if (route.postId) {
      const found = lookup?.id === route.postId ? lookup : {status:'loading'};
      if (found.status === 'loading') return <main><StatePanel title="正在打开帖子…" heading="h1" kind="loading" message="正在加载这条帖子。"/></main>;
      if (found.status === 'error') return restrictedPage('暂时无法打开帖子', found.message,
        <Button variant="primary" onClick={() => setLookup(null)}>重试</Button>);
      return restrictedPage('这条帖子暂时不可查看', '帖子可能已经撤回、下架，或链接已失效。');
    }

    const props={state,view,query:route.query,topic:route.topic,order:route.order,highlights,
      onTopic:value=>go(listUrl(view,route.query,route.order,value),{}),
      onPost:openPost,onSave:save,onSearchAll:()=>searchAll(route.query),
      onProfile:openProfile,onResource:id=>setOverlay({kind:'resource',id})};
    if (!pagedFeed) return <CommunityFeed {...props} older={!wantsAll && olderCursor ? ()=>loadOlder(olderCursor) : null}/>;
    const circleView=view.startsWith('circle-');
    const params=new URLSearchParams({view:circleView ? 'all' : view,sort:route.order,limit:'20'});
    if (circleView) params.set('circle',view.slice(7));
    if (route.query) params.set('q',route.query);
    if (view===materialsView && route.topic) params.set('circle',route.topic);
    const endpoint='/api/community/posts?'+params;
    return <ServerFeed key={viewerId+':'+endpoint+':'+feedRevision} request={request} endpoint={endpoint} revision={snapshot}
      cache={feedCache.current} query={route.query} render={(pagePosts,serverPage)=>{
        // 点开列表里的帖子时先把这一条放进 extra：compact 快照下 snapshot.posts 是空的，
        // 不先注入就会先闪一下「正在打开帖子…」再等单帖 GET 回来。服务端返回的帖子已含回复，可直接渲染。
        function openFromPage(id,anchor) {
          const hit=pagePosts.find(post=>post.id===id);
          if (hit) addPosts([hit]);
          openPost(id,anchor);
        }
        return <CommunityFeed {...props} state={{...state,posts:pagePosts}} serverPage={serverPage} onPost={openFromPage}/>;
      }}/>;
  }

  return <>
    {demo && <div className="ym-co ym-co-demo-bar">
      <span><strong>内部测试</strong>　使用模拟身份，刷新恢复示例。</span>
      <button className="ym-co-secondary" type="button" onClick={() => signIn()}>切换模拟身份</button>
    </div>}
    <CommunityShell state={state} view={view} query={route.query} order={route.order} postId={route.postId} highlights={highlights}
      profileScreen={profileScreen} standalonePage={standalonePage} status={status}
      topicBoard={admitted && route.screen === 'home' && view === 'discussion' && !route.query && <TopicBoard key={state.user.id}
        request={request} canManage={state.canManageTopics} compose={compose} openPost={openPost}/>}
      onView={(v, q = route.query) => go(v==='activities' ? '/activities' : listUrl(v,q,route.order,v === view ? route.topic : ''),{})}
      onQuery={q => go(listUrl(view,q,route.order,route.topic),{},true)} onSearch={submitSearch}
      onOrder={order => go(listUrl(view,route.query,order,route.topic),{scrollY:0})}
      onCompose={compose} onPost={openPost}
      onLogin={() => signIn()} onAccount={() => openProfile()} onActivity={showActivity}
      unreadNotifications={state.unreadNotifications ?? 0}
      onForumNotifications={() => setOverlay({kind:'forum-notifications'})}
      onRenew={renew}
      onNotifications={state.identityGroups ? ()=>setOverlay({kind:'notifications'}) : undefined}
      onCreateCircle={() => setOverlay({kind:'create-circle'})}
      onVerify={() => go('/join',{})} onReview={showReview}>
      {state.canReview && route.screen === 'home' && <div className="ym-co-hero-actions">
        <Button variant="quiet" onClick={showReview}>审核台</Button>
      </div>}
      {renderPage()}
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
    {overlay?.kind === 'activity' && admitted && <ActivityDialog state={state} close={close} openPost={openPost} request={request}
      readFeed={pagedFeed ? request : undefined}
      revise={revise} withdraw={item => contentAction('withdraw',{post:item.post,replyId:item.type==='reply' ? item.id : null})}/>}
    {overlay?.kind === 'notifications' && signedIn && state.identityGroups &&
      <Notifications key={viewerId} request={request} close={close} navigate={(path,id)=>go(path,{identityNotification:id})}/>}
    {overlay?.kind === 'forum-notifications' && admitted &&
      <ForumNotifications request={request} close={close}
        openPost={openPost} openActivity={showActivity} updateUnread={updateUnread}/>}
    {overlay?.kind === 'create-circle' && admitted && <CircleDialog close={close} create={createCircle}/>}
    {overlay?.kind === 'verify' && signedIn && !admitted && <Dialog title="加入试点" close={close}>
      {state.identityGroups && <Button variant="primary" onClick={openJoinApplication}>
        查看我的申请与邀请
      </Button>}
      <VerificationForm key={inviteCode} user={state.user} code={inviteCode} verify={verify}/>
    </Dialog>}
    {overlay?.kind === 'compose' && admitted &&
      <ComposeDialog state={state} view={view} postType={overlay.postType} initial={overlay.initial} work={overlay.work} editing={overlay.editing}
        topicPublication={overlay.topicPublication}
        onClose={close} onSubmit={overlay.editing ? editPost : publish}/>
    }
    {resource && <Dialog title={resource.name} close={close}><p>{resource.body}</p>
      <ResourceLink resource={resource}/>
      <h3>相关讨论</h3>
      <RelatedResourcePosts key={resource.id} request={pagedFeed ? request : undefined} resource={resource.id}
        posts={state.posts} openPost={openPost}/></Dialog>}
    {overlay?.kind === 'profile-card' && admitted && <ProfileCardDialog id={overlay.id}
      read={readProfile} onClose={close} onOpenFull={openFullProfile}/>}
    {overlay?.kind === 'content' && <ContentDialog action={overlay.action}
      close={close} submit={submitAction}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
