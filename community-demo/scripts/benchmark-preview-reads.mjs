// #311：只使用内存 SQLite、本地虚构成员和应用实际读接口；不会启动服务或访问真实站点。
// 运行：node scripts/benchmark-preview-reads.mjs。数字为预热后一次 API 请求至读完 JSON 的耗时，不是页面加载时间。
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createLocalDatabase } from '../dev/local-db.mjs';
import { api } from '../server/api.js';
import { identity } from '../server/membership.js';
import { ready } from '../server/storage.js';

const root = '/api/community';
const fixture = {id:'local-preview/a',email:'a@example.test',preview:true};
const counts = db => Object.fromEntries(['posts','replies','circles','activities'].map(table =>
  [table, Number(db.prepare('SELECT COUNT(*) AS n FROM '+table).first().n)]));

function expand(db) {
  const start = counts(db);
  const fresh = 1000 - start.posts;
  assert.ok(fresh > 200 && start.circles < 20);
  const ids = [];
  const batch = [];
  for (let i = 0; i < 20 - start.circles; i++) {
    ids.push('qa-circle-'+i);
    batch.push(db.prepare('INSERT INTO circles(id,name,name_key) VALUES(?,?,?)')
      .bind(ids[i], '测试圈'+i, '测试圈'+i));
  }
  for (let i = 0; i < fresh; i++) {
    const id = 'qa-post-'+i;
    const date = new Date(Date.UTC(2026,10,1,0,i)).toISOString();
    batch.push(db.prepare('INSERT INTO posts(id,type,title,author,author_name,date,body,circle) VALUES(?,?,?,?,?,?,?,?)')
      .bind(id,i < 5 ? 'activity' : 'discussion','测量用帖子 '+i,'member','模拟成员',date,
        i % 10 === 0 ? '保研讨论，模拟语料。' : '课程讨论，模拟语料。',ids[i % ids.length]));
    if (i % 4 === 0) batch.push(db.prepare('INSERT INTO replies(id,post,author,author_name,date,body) VALUES(?,?,?,?,?,?)')
      .bind('qa-reply-'+i,id,'member','模拟回复者',date,'测试回复。'));
    if (i < 5) batch.push(db.prepare('INSERT INTO activities(post,starts_at,capacity) VALUES(?,?,?)')
      .bind(id,'2026-12-10T12:00:00Z',25));
  }
  db.batch(batch);
}

async function measure(large) {
  const db = createLocalDatabase();
  const env = {DB:db,YIMEN_PREVIEW_ACCOUNTS:'1'};
  const actor = await identity(env,undefined,fixture);
  db.prepare('INSERT INTO pilot_members(owner,verifier,code_expires,verified_at) VALUES(?,?,0,?)')
    .bind(actor.id,'fixture',Date.now()).run();
  await ready(db,true);
  if (large) expand(db);
  const totals = counts(db);
  if (large) assert.ok(totals.posts === 1000 && totals.replies >= 200 && totals.circles >= 20 && totals.activities >= 5);

  const paths = {
    snapshot: '?compact=1', firstPage:'/posts?view=all&sort=active', search:'/posts?view=all&q='+encodeURIComponent('保研'),
    detail:'/posts/question',
  };
  const out = {};
  for (const [name,path] of Object.entries(paths)) {
    const samples = [];
    let shape;
    for (let i = 0; i < 12; i++) {
      const start = performance.now();
      const response = await api(new Request('http://127.0.0.1'+root+path),env,fixture);
      const bytes = await response.arrayBuffer();
      const elapsed = performance.now()-start;
      assert.equal(response.status,200);
      const result = JSON.parse(new TextDecoder().decode(bytes));
      if (name === 'snapshot') assert.equal(result.user.admitted,true);
      if (name === 'firstPage') assert.equal(result.posts.length,Math.min(20,totals.posts));
      if (name === 'search') assert.ok(result.posts.length > 0);
      if (name === 'detail') assert.equal(result.post.id,'question');
      shape = {bytes:bytes.byteLength,posts:result.posts?.length,more:result.cursor ? true : undefined};
      if (i >= 3) samples.push(elapsed);
    }
    samples.sort((a,b)=>a-b);
    out[name] = {medianMs:Number(samples[4].toFixed(2)),...shape};
  }
  return {counts:totals,...out};
}
console.log(JSON.stringify({node:process.version, warmup:3, samples:9, sample:await measure(false),
  large:await measure(true)},null,2));
