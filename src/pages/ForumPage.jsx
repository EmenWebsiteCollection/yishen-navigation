import React from 'react';
import { Link } from 'react-router-dom';
import { PageHero } from '../components/PageHero.jsx';

export function ForumPage() {
  return (
    <div className="ym-content-page">
      <div className="ym-page-container ym-section-block">
        <PageHero emoji="🚧" title="依网论坛施工中······" />
        <Link to="/" className="ym-btn">返回首页</Link>
      </div>
    </div>
  );
}
