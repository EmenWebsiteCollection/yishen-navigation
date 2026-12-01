// 首页轮播：支持「新作品曝光」或「高分榜单」两种模式。
import React, { useEffect, useState, useCallback, useReducer, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { getTopRatedWorks, getNewWorks } from '../services/works.js';
import { carouselCoverSources, carouselDisplayIndex, carouselNavigation, initialCarouselNavigation } from '../services/carousel-logic.js';

const ROTATE_INTERVAL = 5000;
const SLIDE_TRANSITION = 550;
const MIN_SITES = 3;

function CarouselSkeleton() {
  return (
    <div className="ym-section-block ym-skeleton">
      <div style={{ height: '16px', width: '160px', backgroundColor: 'var(--ym-bg-subtle)', borderRadius: '4px', marginBottom: '14px' }} />
      <div style={{ aspectRatio: '16/6', backgroundColor: 'var(--ym-bg-subtle)', borderRadius: '8px' }} />
    </div>
  );
}

function SlideCover({ sources, title, eager }) {
  const [candidate, setCandidate] = useState(0);
  const [loadedSource, setLoadedSource] = useState(null);
  const source = sources[candidate];
  const loaded = Boolean(source && source === loadedSource);
  return (
    <>
      {!loaded && (
        <div className="ym-carousel-cover-fallback" aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--ym-font-display)', fontSize: '72px', color: 'var(--ym-text-muted)', background: 'linear-gradient(135deg, var(--ym-bg-subtle), var(--ym-border))' }}>
          {Array.from(title?.trim() || '网')[0]}
        </div>
      )}
      {source && (
        <img
          key={source}
          src={source}
          alt={title}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={() => setLoadedSource(source)}
          onError={() => setCandidate((current) => current === candidate ? current + 1 : current)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', visibility: loaded ? 'visible' : 'hidden' }}
        />
      )}
    </>
  );
}

function Slide({ site, index, mode }) {
  const isNewMode = mode === 'new';
  const createdAt = new Date(site.created_at).toLocaleDateString('zh-CN');
  const sources = carouselCoverSources(site.cover_url, site.image_url);
  return (
    <div className="ym-carousel-slide" style={{ flex: '0 0 100%', minWidth: '100%', display: 'grid', gridTemplateColumns: 'minmax(0, 5fr) minmax(0, 4fr)' }}>
      <div style={{ position: 'relative', minHeight: '280px', backgroundColor: 'var(--ym-bg-subtle)', overflow: 'hidden' }}>
        <SlideCover key={JSON.stringify(sources)} sources={sources} title={site.title} eager={index === 0} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(0,0,0,0.35), rgba(0,0,0,0) 55%)' }} />
        <div style={{ position: 'absolute', left: '16px', bottom: '14px', color: 'var(--ym-bg-card)', fontSize: '12px', letterSpacing: '1px', textShadow: '0 1px 8px rgba(0,0,0,0.45)' }}>
          {isNewMode ? '新作推荐' : '高分榜单'} · 第 {String(index + 1).padStart(2, '0')} 名
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '28px', backgroundColor: 'var(--ym-bg-card)' }}>
        <span className={`ym-chip ${isNewMode ? '' : 'ym-chip-active'}`} style={{ alignSelf: 'flex-start' }}>
          {isNewMode ? `🆕 ${createdAt} 发布` : `⭐ ${site.like_count || 0} 赞`}
        </span>
        <h3 style={{ fontFamily: 'var(--ym-font-display)', fontSize: '22px', fontWeight: '600', color: 'var(--ym-text-primary)', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', margin: 0 }}>
          {site.title}
        </h3>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--ym-text-secondary)', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', margin: 0 }}>
          {site.description || '暂无详情，点击查看完整介绍。'}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginTop: 'auto' }}>
          <Link to={`/user/${site.user_id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: 'var(--ym-text-muted)', textDecoration: 'none' }}>
            {site.avatar_url ? <img className="ym-avatar ym-avatar-sm" src={site.avatar_url} alt="" loading="lazy" decoding="async" /> : <span className="ym-avatar-fallback ym-avatar-sm" style={{ fontSize: '11px' }}>👤</span>}
            {site.username}
          </Link>
          <Link to={`/website/${site.id}`} className="ym-btn ym-btn-primary ym-btn-sm">
            查看详情
          </Link>
        </div>
      </div>
    </div>
  );
}

export function HighRatedCarousel({ mode = 'top-rated' }) {
  const [sites, setSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [{ trackIndex, phase }, dispatch] = useReducer(carouselNavigation, initialCarouselNavigation);
  const [hovered, setHovered] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [progressKey, setProgressKey] = useState(0);
  const paused = hovered || hidden;
  const total = sites.length;
  const isNewMode = mode === 'new';

  // 扩展数组：[末位克隆, site0, site1, ..., siteN-1, 首位克隆]
  const extendedSlides = useMemo(() => {
    if (total === 0) return [];
    return [sites[total - 1], ...sites, sites[0]];
  }, [sites, total]);

  // 真实展示序号（0-based）
  const displayIndex = carouselDisplayIndex(trackIndex, total);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = isNewMode
          ? await getNewWorks(8, { maxDays: 14 })
          : await getTopRatedWorks(8);
        if (!cancelled) setSites(data);
      } catch (err) {
        console.warn('加载轮播作品失败:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isNewMode]);

  useEffect(() => {
    dispatch({ type: 'reset' });
    setProgressKey((k) => k + 1);
  }, [mode]);

  const completeWrap = useCallback(() => {
    dispatch({ type: 'wrapped', trackIndex, total });
  }, [trackIndex, total]);

  // 没有 CSS 过渡事件（例如禁用动画）时，也要回到真实卡片。
  useEffect(() => {
    if (phase !== 'wrapping') return;
    const timer = setTimeout(completeWrap, SLIDE_TRANSITION + 100);
    return () => clearTimeout(timer);
  }, [phase, completeWrap]);

  useEffect(() => {
    if (phase !== 'snapping') return;
    let nextFrame;
    const frame = requestAnimationFrame(() => {
      nextFrame = requestAnimationFrame(() => dispatch({ type: 'resume', total }));
    });
    return () => {
      cancelAnimationFrame(frame);
      if (nextFrame != null) cancelAnimationFrame(nextFrame);
    };
  }, [phase, total]);

  const step = useCallback((delta) => {
    dispatch({ type: 'step', delta, total });
    setProgressKey((k) => k + 1);
  }, [total]);

  const goTo = (index) => {
    dispatch({ type: 'dot', index, total });
    setProgressKey((k) => k + 1);
  };

  // 每次切换后重新计时，与下方进度条一致。
  useEffect(() => {
    if (total < MIN_SITES || paused) return;
    const timer = setTimeout(() => step(1), ROTATE_INTERVAL);
    return () => clearTimeout(timer);
  }, [total, paused, progressKey, step]);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  if (!loading && total < MIN_SITES) return null;

  return (
    <section
      aria-label={isNewMode ? '新作品推荐轮播' : '高分网站轮播'}
      style={{ marginBottom: '28px' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <h2 className="ym-section-title">
        {isNewMode ? '新作推荐' : '高分榜单'}
        <span className="ym-section-extra">{isNewMode ? '优先推荐最近两周新作 · 每 5 秒' : '按点赞自动轮播 · 每 5 秒'}</span>
      </h2>

      <div className="ym-section-block" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && event.propertyName === 'transform') completeWrap();
          }}
          style={{
            display: 'flex',
            transition: phase === 'snapping' ? 'none' : `transform ${SLIDE_TRANSITION}ms cubic-bezier(0.22, 1, 0.36, 1)`,
            transform: `translateX(-${trackIndex * 100}%)`,
          }}
        >
          {extendedSlides.map((site, i) => (
            <Slide key={`${site.id}-${i}`} site={site} index={(i - 1 + total) % total} mode={mode} />
          ))}
        </div>
        <div style={{ height: '3px', backgroundColor: 'var(--ym-border)' }}>
          <div
            key={progressKey}
            style={{
              height: '100%',
              backgroundColor: 'var(--ym-accent)',
              transformOrigin: 'left',
              animation: paused ? 'none' : 'ym-hrc-progress 5s linear forwards',
            }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', marginTop: '12px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '13px', color: 'var(--ym-text-muted)' }}>
          第 <b style={{ color: 'var(--ym-text-secondary)' }}>{String(displayIndex + 1).padStart(2, '0')}</b> / {String(total).padStart(2, '0')} 名
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, justifyContent: 'center' }}>
          {sites.map((site, i) => (
            <button
              key={site.id}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`第 ${i + 1} 名：${site.title}`}
              aria-current={i === displayIndex ? 'true' : undefined}
              style={{
                width: i === displayIndex ? '22px' : '8px',
                height: '8px',
                border: 'none',
                borderRadius: i === displayIndex ? '4px' : '50%',
                backgroundColor: 'var(--ym-accent)',
                opacity: i === displayIndex ? 1 : 0.25,
                cursor: 'pointer',
                padding: 0,
                transition: 'width var(--ym-transition), opacity var(--ym-transition), border-radius var(--ym-transition)',
              }}
            />
          ))}
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className="ym-btn ym-btn-ghost ym-btn-sm" onClick={() => step(-1)}>
            ←
          </button>
          <button type="button" className="ym-btn ym-btn-ghost ym-btn-sm" onClick={() => step(1)}>
            →
          </button>
        </div>
      </div>

      <div style={{ margin: '16px 0 0', overflow: 'hidden', padding: '12px 0', background: 'var(--ym-glass-surface-1, rgba(255,255,255,0.06))', borderRadius: 'var(--ym-radius-md, 12px)', border: '1px solid var(--ym-border, rgba(255,255,255,0.1))' }}>
        <div style={{ display: 'flex', width: 'max-content', animation: 'ym-marquee 20s linear infinite' }}>
          {[...Array(2)].map((_, setIdx) => (
            <div key={setIdx} style={{ display: 'flex', gap: '48px', paddingRight: '48px' }}>
              {['依门永存', 'YMYC', '依门永存', 'YMYC', '依门永存', 'YMYC'].map((text, i) => (
                <span key={`${setIdx}-${i}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', whiteSpace: 'nowrap', fontSize: '1.1rem', fontWeight: 600, background: 'linear-gradient(90deg, #9FC5F8, #C7B6EE, #F0B9A7, #A8DCC5, #9FC5F8)', backgroundSize: '200% 100%', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', animation: 'ym-gradient-shift 4s ease infinite', letterSpacing: '0.1em' }}>
                  <img src={`${import.meta.env.BASE_URL}yili.webp`} alt="" width="18" height="18" style={{ borderRadius: '50%', flexShrink: 0 }} loading="lazy" decoding="async" />
                  {text}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
