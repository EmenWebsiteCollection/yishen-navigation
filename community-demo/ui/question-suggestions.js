import { compactFeedText, normalizeFeedText } from "../shared/feed-search.js";

// 远程候选的来源参数：q 里放全部关键词，服务端按与本地相同的「全部关键词」语义过滤。
// 不再只按回复数取 8 条：候选池放大到 20 条，再由本地打分按标题命中优先挑前 3 条。
const remoteLimit = 20;

const ignored = new Set(["怎么","怎样","如何","什么","有没有","可以","能否","想问","请问","请教","求助","大家","一个","一些","准备","分享","问题"]);
const segmenter = typeof Intl.Segmenter==="function" ? new Intl.Segmenter("zh-CN",{granularity:"word"}) : null;

// 从标题取用于检索的关键词：归一化、去通用词，最多 6 个，长的优先。
export function questionTerms(title) {
  if ([...compactFeedText(title)].length<4) return [];
  const text=normalizeFeedText(title);
  const words=segmenter ? [...segmenter.segment(text)].filter(item=>item.isWordLike).map(item=>item.segment)
    : text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (text.includes("推免")) words.push("推免");
  return [...new Set(words.filter(word=>[...word].length>=2 && !ignored.has(word)))]
    .sort((left,right)=>[...right].length-[...left].length).slice(0,6);
}

// 没有关键词或服务端不可用时返回 null：调用方据此不发请求，整条链路只用本地帖子。
export function suggestionQuery(serverAvailable, terms) {
  if (!serverAvailable || !terms.length) return null;
  return new URLSearchParams({view:"question", sort:"active", limit:String(remoteLimit), q:terms.join(" ")});
}

// 本地帖子与远程候选合并：远程只补充/刷新同 id 的帖子，不改变已有顺序。
export function suggestionCandidates(localPosts, remote, query) {
  const candidates=new Map(localPosts.map(post=>[post.id,post]));
  if (!remote || !query || remote.query!==query) return [...candidates.values()];
  for (const post of remote.posts ?? []) candidates.set(post.id,post);
  return [...candidates.values()];
}

// 标题与正文的归一化结果按帖子缓存，按键时只重算打分，不再全文重扫。
export function indexSuggestionPosts(posts) {
  return new Map(posts.map(post=>[post.id,{heading:compactFeedText(post.title),body:compactFeedText(post.body ?? "")}]));
}

// 打分只在这里：标题命中优先（命中数→得分），再比采纳与回答数，最后取前 3 条。
export function questionSuggestions(posts, title, terms, index) {
  if (!terms.length) return [];
  const query=compactFeedText(title);
  const results=[];
  for (const post of posts) {
    if (post.type!=="question") continue;
    const cached=index?.get(post.id);
    const heading=cached?.heading ?? compactFeedText(post.title);
    const body=cached?.body ?? compactFeedText(post.body ?? "");
    const titleHits=terms.filter(term=>heading.includes(term)).length;
    const bodyHits=terms.filter(term=>body.includes(term)).length;
    const score=(heading===query ? 20 : 0)+titleHits*4+bodyHits;
    if (!score) continue;
    const answers=(post.replies ?? []).filter(reply=>!reply.parent).length;
    results.push({id:post.id,title:post.title,answers,accepted:Boolean(post.accepted),score,titleHits});
  }
  return results.sort((a,b)=>b.titleHits-a.titleHits || b.score-a.score
    || Number(b.accepted)-Number(a.accepted) || b.answers-a.answers).slice(0,3);
}
