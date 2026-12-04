const normalize = value => value.normalize("NFKC").toLowerCase().replace(/保研|推荐免试/gu,"推免");
const compact = value => normalize(value).replace(/[^\p{L}\p{N}]/gu,"");
const ignored = new Set(["怎么","怎样","如何","什么","有没有","可以","能否","想问","请问","请教","求助","大家","一个","一些","准备","分享","问题"]);
const segmenter = typeof Intl.Segmenter==="function" ? new Intl.Segmenter("zh-CN",{granularity:"word"}) : null;

export function questionTerms(title) {
  if ([...compact(title)].length<4) return [];
  const text=normalize(title);
  const words=segmenter ? [...segmenter.segment(text)].filter(item=>item.isWordLike).map(item=>item.segment)
    : text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (text.includes("推免")) words.push("推免");
  return [...new Set(words.filter(word=>[...word].length>=2 && !ignored.has(word)))]
    .sort((left,right)=>[...right].length-[...left].length).slice(0,6);
}

export function questionSuggestions(posts, title, terms) {
  if (!terms.length) return [];
  const query=compact(title);
  const results=[];
  for (const post of posts) {
    if (post.type!=="question") continue;
    const heading=compact(post.title);
    const body=compact(post.body ?? "");
    const matches=terms.filter(term=>heading.includes(term));
    const score=(heading===query ? 20 : 0)+matches.length*4+terms.filter(term=>body.includes(term)).length;
    if (!score) continue;
    const answers=(post.replies ?? []).filter(reply=>!reply.parent).length;
    results.push({id:post.id,title:post.title,answers,accepted:Boolean(post.accepted),score});
  }
  return results.sort((a,b)=>b.score-a.score || Number(b.accepted)-Number(a.accepted) || b.answers-a.answers).slice(0,3);
}
