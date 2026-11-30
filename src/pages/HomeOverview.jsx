import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IdeaCard } from '../components/IdeaCard.jsx';
import { WorkCard } from '../components/WorkCard.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { RAIL_BY_ID } from '../services/discovery-logic.js';
import { getIdeas } from '../services/ideas.js';
import { getWorks } from '../services/works.js';

const discoveryHighlights = [RAIL_BY_ID.featured, RAIL_BY_ID.rising, RAIL_BY_ID.underrated];
const loadWorks = async () => (await getWorks({ pageSize: 3, type: null })).works;
const loadIdeas = async () => (await getIdeas({ pageSize: 2 })).ideas;

function usePreview(load) {
  const [preview, setPreview] = useState({ items: null, error: false });
  useEffect(() => {
    let active = true;
    load().then(
      (items) => { if (active) setPreview({ items, error: false }); },
      () => { if (active) setPreview({ items: null, error: true }); },
    );
    return () => { active = false; };
  }, [load]);
  return preview;
}

function PreviewList({ preview, name, className, renderItem }) {
  if (preview.error) return <p className="ym-home-preview-status" role="status">{name}暂时无法加载</p>;
  if (!preview.items) return <p className="ym-home-preview-status" role="status">正在加载{name}…</p>;
  if (!preview.items.length) return <p className="ym-home-preview-status">暂无{name}</p>;
  return <div className={className}>{preview.items.map(renderItem)}</div>;
}

export function HomeOverview() {
  const { user, isAnonymous } = useAuth();
  const works = usePreview(loadWorks);
  const ideas = usePreview(loadIdeas);

  return (
    <div className="ym-home-overview">
      <header className="ym-home-intro">
        <div>
          <h1>依神网站汇总</h1>
          <p>浏览依门创作者的 AI 作品、交流灵感，发现值得一试的工具。</p>
          <div className="ym-home-intro-actions">
            <Link className="ym-home-intro-primary" to="/discover">探索作品 <span aria-hidden="true">↗</span></Link>
            {user && !isAnonymous && <Link className="ym-home-intro-secondary" to="/create">发布作品</Link>}
          </div>
        </div>
        <img src={`${import.meta.env.BASE_URL}yili.webp`} alt="" width="104" height="104" />
      </header>

      <section className="ym-home-overview-section" id="home-works" aria-labelledby="home-works-title" tabIndex={-1}>
        <div className="ym-home-section-heading">
          <h2 id="home-works-title">最新作品</h2>
          <Link className="ym-home-all-link" to="/?home=classic">全部作品 <span aria-hidden="true">→</span></Link>
        </div>
        <PreviewList preview={works} name="作品" className="ym-home-overview-grid" renderItem={(work) => <WorkCard key={work.id} work={work} />} />
      </section>

      <section className="ym-home-overview-section" id="home-ideas" aria-labelledby="home-ideas-title" tabIndex={-1}>
        <div className="ym-home-section-heading">
          <h2 id="home-ideas-title">灵感</h2>
          <Link className="ym-home-all-link" to="/ideas">全部灵感 <span aria-hidden="true">→</span></Link>
        </div>
        <PreviewList preview={ideas} name="灵感" className="ym-home-overview-ideas" renderItem={(idea) => <IdeaCard key={idea.id} idea={idea} />} />
      </section>

      <section className="ym-home-overview-section" id="home-discover" aria-labelledby="home-discover-title" tabIndex={-1}>
        <div className="ym-home-section-heading">
          <h2 id="home-discover-title">发现</h2>
          <Link className="ym-home-all-link" to="/discover">进入发现 <span aria-hidden="true">→</span></Link>
        </div>
        <div className="ym-home-overview-grid">
          {discoveryHighlights.map(({ id, label, desc }) => (
            <Link className="ym-home-discovery-link" key={id} to={`/discover?rail=${id}`}>
              <strong>{label}</strong>
              <span className="ym-home-discovery-arrow" aria-hidden="true">↗</span>
              <span className="ym-home-discovery-detail">{desc}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
