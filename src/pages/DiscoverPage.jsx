import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { getDiscoveryRail, getRandomWork, getTaggedWorks } from '../services/discovery.js';
import { initialDiscoveryState, discoveryLoadReducer, discoveryView } from '../services/discovery-load-state.js';
import { DISCOVERY_RAILS } from '../services/discovery-logic.js';
import { WorkCard } from '../components/WorkCard.jsx';
import { PageHero } from '../components/PageHero.jsx';

const PAGE_SIZE = 12;

export function DiscoverPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rail = searchParams.get('rail') || 'latest';
  const tag = (searchParams.get('tag') || '').trim();
  const [result, dispatch] = useReducer(discoveryLoadReducer, initialDiscoveryState);
  const requestId = useRef(0);
  const userId = user?.id || null;
  const queryKey = JSON.stringify([rail, tag, userId]);
  const { works, seen, error, nextOffset } = result;
  const view = discoveryView(result, queryKey);
  const loading = view === 'loading' || result.loading;
  const hasMore = tag ? nextOffset !== null : works.length >= PAGE_SIZE;
  const [randomWork, setRandomWork] = useState(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomHint, setRandomHint] = useState('');
  const visibleRails = DISCOVERY_RAILS.filter((item) => !item.requiresAuth || Boolean(user));

  const loadRail = useCallback(async (railId, append = false) => {
    const id = ++requestId.current;
    dispatch({ type: 'start', id, key: queryKey, append });
    try {
      const page = tag
        ? await getTaggedWorks(tag, { offset: append ? nextOffset : 0, pageSize: PAGE_SIZE })
        : { works: await getDiscoveryRail(railId, {
          userId,
          limit: PAGE_SIZE,
          excludeIds: append ? seen : [],
        }) };
      dispatch({ type: 'success', id, ...page });
    } catch (err) {
      console.error(err);
      dispatch({ type: 'failure', id, error: '加载失败，请稍后重试。' });
    }
  }, [userId, tag, seen, nextOffset, queryKey]);

  useEffect(() => {
    loadRail(rail, false);
    return () => {
      // 清理时立即作废请求，避免切换入口或卸载后的旧响应覆盖新结果。
      dispatch({ type: 'invalidate', id: ++requestId.current });
    };
    // loadRail 会随已浏览作品变化，仅在入口条件改变时重新加载。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rail, tag, userId]);

  const handleRandom = async () => {
    if (randomLoading) return;
    setRandomLoading(true);
    setRandomHint('');
    try {
      const work = await getRandomWork(seen);
      if (!work) {
        setRandomHint('暂时没有符合质量门槛的作品。');
        setRandomWork(null);
        return;
      }
      setRandomWork(work);
      setRandomHint(
        work.comment_count === 0
          ? '它还没有收到任何评论，去当第一个评论者吧。'
          : work.favorite_count > 0
            ? `小众宝藏：已有 ${work.favorite_count} 人收藏过它。`
            : `已收获 ${work.like_count} 个赞。`
      );
    } catch (err) {
      console.error(err);
      setRandomHint('随机抽取失败，请稍后再试。');
    } finally {
      setRandomLoading(false);
    }
  };

  const switchRail = (id) => {
    const next = new URLSearchParams(searchParams);
    next.set('rail', id);
    setSearchParams(next);
  };

  return (
    <div className="ym-content-page">
      <div className="ym-page-container ym-page-container-wide">
        <PageHero
          emoji="览"
          title="作品发现"
          subtitle={tag ? '按标签浏览公开作品。' : '不只是按点赞数推荐——这里有多条入口，让每一件认真创作的作品都有机会被看见。'}
          className="ym-stagger-item"
          style={{ animationDelay: '0ms' }}
        />

        {!tag && <section className="ym-discovery-random ym-glass-panel ym-stagger-item" style={{ animationDelay: '60ms' }}>
          <div className="ym-discovery-random-head">
            <div>
              <h2 className="ym-discovery-random-title">今天看点不一样的</h2>
              <p className="ym-discovery-random-copy">从有质量门槛的作品池里随机抽一件：至少 1 赞或被编辑精选。</p>
            </div>
            <button type="button" className="ym-btn ym-btn-primary ym-btn-lg" onClick={handleRandom} disabled={randomLoading}>
              {randomLoading ? '抽取中…' : '抽一件'}
            </button>
          </div>
          {randomWork && (
            <div className="ym-random-result">
              <WorkCard work={randomWork} />
              <p>{randomHint}</p>
            </div>
          )}
          {randomHint && !randomWork && <p className="ym-discovery-random-copy ym-random-hint">{randomHint}</p>}
        </section>}

        {!tag && <div className="ym-filter-rail ym-stagger-item" aria-label="发现入口" style={{ animationDelay: '120ms' }}>
          {visibleRails.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ym-chip-button${rail === item.id ? ' is-active' : ''}`}
              onClick={() => switchRail(item.id)}
              title={item.desc}
            >
              {item.label}
            </button>
          ))}
        </div>}

        {tag && (
          <div className="ym-active-filter">
            <span>正在按标签筛选：</span><span className="ym-work-badge">#{tag}</span>
            <button type="button" className="ym-btn ym-btn-sm" onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.delete('tag');
              setSearchParams(next);
            }}>清除筛选</button>
          </div>
        )}

        {view === 'loading' ? (
          <div className="ym-empty" role="status" aria-live="polite">正在加载作品…</div>
        ) : view === 'error' ? (
          <div className="ym-alert ym-alert-error" role="alert">
            {error}
            <button type="button" className="ym-btn ym-btn-sm" onClick={() => loadRail(rail, works.length > 0)}>重试</button>
          </div>
        ) : view === 'empty' && tag ? (
          <div className="ym-empty"><h3>没有带此标签的公开作品</h3></div>
        ) : view === 'empty' ? (
            <div className="ym-empty">
              <h3>{rail === 'zero_comment' ? '当前没有零评论作品' : '这个入口暂时还没有作品'}</h3>
              <p>{rail === 'zero_comment' ? '说明大家都在被认真回应。' : '发布你的第一件作品，让它在这里被看见。'}</p>
              <Link to="/create" className="ym-btn ym-btn-primary">发布作品</Link>
            </div>
        ) : (
          <>
            <div className="ym-grid ym-grid-wide">
              {works.map((work, i) => <WorkCard key={work.id} work={work} className="ym-stagger-item" style={{ animationDelay: `${(i % 12) * 60}ms` }} />)}
            </div>
            {hasMore && (
              <div className="ym-load-more">
                <button type="button" className="ym-btn ym-btn-lg" onClick={() => loadRail(rail, true)} disabled={loading}>
                  {loading ? '加载中…' : '加载更多'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
