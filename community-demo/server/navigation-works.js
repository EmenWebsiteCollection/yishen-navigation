import { communityWorkId, workIdFromResource, workResourceId } from "../../shared/community-work.js";
import { safeWebUrl } from "../shared/content.js";
import { Problem, reference } from "./storage.js";

function navigationBase(env) {
  const url = safeWebUrl(env.COMMUNITY_NAVIGATION_URL,true);
  if (!url) return null;
  const base = new URL(url);
  base.pathname = base.pathname.replace(/\/?$/,"/");
  base.hash = "";
  base.search = "";
  return base;
}

export async function publicNavigationWorks(env,ids) {
  const destination = navigationBase(env);
  const keys = [...new Set(ids.filter(Boolean))];
  if (!destination || !keys.length || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return new Map();
  const batches = [];
  for (let i=0; i<keys.length; i+=40) batches.push(keys.slice(i,i+40));
  const results = await Promise.all(batches.map(keys=>readPublicWorks(env,keys,destination)));
  return new Map(results.flat());
}

async function readPublicWorks(env,keys,destination) {
  try {
    const url = new URL("/rest/v1/works",env.SUPABASE_URL);
    if (url.protocol !== "https:") return [];
    url.searchParams.set("select","id,title,visibility");
    url.searchParams.set("visibility","eq.public");
    url.searchParams.set("id","in.("+keys.join(",")+")");
    const response = await fetch(url,{
      headers:{apikey:env.SUPABASE_ANON_KEY},cache:"no-store",redirect:"error",
      signal:AbortSignal.timeout(3500),
    });
    if (!response.ok) return [];
    const rows = await response.json();
    if (!Array.isArray(rows)) return [];
    return rows.filter(row=>row?.visibility==="public" && keys.includes(communityWorkId(row.id)) &&
      typeof row.title==="string").map(row=>{
      const id = communityWorkId(row.id);
      return [id,{id:workResourceId(id),name:row.title,url:new URL("website/"+id,destination).href,
        body:"了解作品详情，或查看社区成员对它的讨论。"}];
    });
  } catch {return [];}
}

export async function publicationResource(env,value,resources) {
  const id = workIdFromResource(value);
  if (!id) return reference(value,resources);
  if (!(await publicNavigationWorks(env,[id])).has(id)) {
    throw new Problem(409,"这份导航作品已不可公开查看，请返回作品列表。");
  }
  return workResourceId(id);
}

export async function addPublicWorkLinks(env,data,verified = new Map()) {
  const posts = data.posts ?? (data.post ? [data.post] : []);
  const records = [...posts.flatMap(post=>[post,...(post.replies ?? [])]),...(data.notices ?? [])];
  const tied = records.filter(item=>workIdFromResource(item.resource));
  if (!tied.length) return data;
  const missing = tied.map(item=>workIdFromResource(item.resource)).filter(id=>!verified.has(id));
  const works = new Map([...verified,...await publicNavigationWorks(env,missing)]);
  for (const item of tied) {
    const work = works.get(workIdFromResource(item.resource));
    if (work) item.navigationWork = work;
    else item.resource = null;
  }
  return data;
}
