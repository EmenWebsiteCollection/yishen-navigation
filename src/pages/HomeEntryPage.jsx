import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HomePage } from './HomePage.jsx';
import { HomeOverview } from './HomeOverview.jsx';
import '../styles/home-overview.css';

const HOME_PREFERENCE = 'ym-home-version';
const LIST_PARAMS = ['partition', 'page', 'size', 'sort'];

function readHomePreference() {
  try {
    return window.localStorage.getItem(HOME_PREFERENCE) === 'classic' ? 'classic' : 'new';
  } catch {
    return 'new';
  }
}

export function HomeEntryPage() {
  const [params, setParams] = useSearchParams();
  const [preferredVersion, setPreferredVersion] = useState(readHomePreference);
  const requestedVersion = params.get('home');
  const hasListParams = LIST_PARAMS.some((name) => params.has(name));
  const hasRequestedVersion = requestedVersion === 'new' || requestedVersion === 'classic';
  const isClassic = hasRequestedVersion
    ? requestedVersion === 'classic'
    : hasListParams || preferredVersion === 'classic';

  const switchVersion = () => {
    const nextVersion = isClassic ? 'new' : 'classic';
    const nextParams = new URLSearchParams(params);
    nextParams.set('home', nextVersion);
    setParams(nextParams, { replace: true });
    setPreferredVersion(nextVersion);
    try {
      window.localStorage.setItem(HOME_PREFERENCE, nextVersion);
    } catch {
      // 存储受限时依然可以通过 URL 切换。
    }
    window.scrollTo(0, 0);
  };

  return (
    <>
      <div className={`ym-home-toolbar${isClassic ? '' : ' ym-home-toolbar-overview'}`}>
        {!isClassic && (
          <nav className="ym-home-section-nav" aria-label="首页板块">
            <a href="#home-works">作品</a>
            <a href="#home-ideas">灵感</a>
            <a href="#home-discover">发现</a>
          </nav>
        )}
        <button type="button" className="ym-home-switch" onClick={switchVersion}>
          <span aria-hidden="true">⇄</span>
          {isClassic ? '前往新版' : '回到旧版'}
        </button>
      </div>
      {isClassic ? <HomePage /> : <HomeOverview />}
    </>
  );
}
