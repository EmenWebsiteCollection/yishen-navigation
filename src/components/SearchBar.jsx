// src/components/SearchBar.jsx — 网站搜索栏（Issue #19）
// 自包含组件：输入 → 防抖 → 服务端搜索 → 下拉结果（键盘/鼠标均可操作）。
// 集成只需在 HomePage 挂载 <SearchBar />（详见 docs/search-integration.md）。
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchWebsites, highlightHtml, normalizeQuery, resolveSearchEnterTarget } from '../services/search.js';
import '../styles/search.css';

const DEBOUNCE_MS = 250;
const RESULT_LIMIT = 8;

export function SearchBar({ placeholder = '搜索网站：标题 / URL / 描述', autoFocus = false }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [resultsQuery, setResultsQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const boxRef = useRef(null);
  const timerRef = useRef(null);
  const reqSeq = useRef(0);
  const resultsQueryRef = useRef('');
  const navigate = useNavigate();

  const runSearch = useCallback(async (rawQuery) => {
    const q = normalizeQuery(rawQuery);
    clearTimeout(timerRef.current);
    if (!q) {
      reqSeq.current += 1;
      resultsQueryRef.current = '';
      setResults([]);
      setResultsQuery('');
      setOpen(false);
      setLoading(false);
      setError(null);
      setActiveIndex(-1);
      return;
    }
    const seq = ++reqSeq.current;
    setLoading(true);
    try {
      const { results: rs } = await searchWebsites(q, { limit: RESULT_LIMIT });
      if (seq !== reqSeq.current) return;
      resultsQueryRef.current = q;
      setResults(rs);
      setResultsQuery(q);
      setActiveIndex(-1);
      setError(null);
      setOpen(true);
    } catch (err) {
      if (seq !== reqSeq.current) return;
      console.error('搜索失败:', err.message);
      resultsQueryRef.current = q;
      setResults([]);
      setResultsQuery(q);
      setActiveIndex(-1);
      setError('搜索失败，请稍后重试');
      setOpen(true);
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, []);

  // 防抖搜索（#232：关键词变化立即清空旧结果，避免防抖窗口期内误点或回车跳入上一词作品）
  useEffect(() => {
    const q = normalizeQuery(query);
    clearTimeout(timerRef.current);
    setActiveIndex(-1);
    if (!q) {
      reqSeq.current += 1;
      resultsQueryRef.current = '';
      setResults([]);
      setResultsQuery('');
      setOpen(false);
      setLoading(false);
      setError(null);
      return;
    }
    if (q !== resultsQueryRef.current) {
      setResults([]);
      setError(null);
    }
    setLoading(true);
    timerRef.current = setTimeout(() => {
      runSearch(q);
    }, DEBOUNCE_MS);

    return () => clearTimeout(timerRef.current);
  }, [query, runSearch]);

  // 点击外部关闭下拉
  useEffect(() => {
    const onDocClick = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const go = (site) => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setResultsQuery('');
    setActiveIndex(-1);
    navigate(`/website/${site.id}`);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const decision = resolveSearchEnterTarget({
        query,
        resultsQuery,
        loading,
        results,
        activeIndex,
      });
      if (decision.action === 'navigate' && decision.target) {
        go(decision.target);
      } else if (decision.action === 'search') {
        runSearch(query);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const clear = () => {
    clearTimeout(timerRef.current);
    reqSeq.current += 1;
    setQuery('');
    setResults([]);
    setResultsQuery('');
    setOpen(false);
    setLoading(false);
    setError(null);
    setActiveIndex(-1);
  };

  const isStale = normalizeQuery(query) !== resultsQuery;

  return (
    <div className="ym-search" ref={boxRef}>
      <div className="ym-search-input-wrap">
        <input
          className="ym-search-input"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => { if (!isStale && results.length) setOpen(true); }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          aria-label="搜索网站"
          autoComplete="off"
        />
        {loading && <span className="ym-search-spinner" aria-hidden="true" />}
        {query && !loading && (
          <button type="button" className="ym-search-clear" onClick={clear} aria-label="清空搜索">清除</button>
        )}
      </div>

      {open && !isStale && (
        <div className="ym-search-dropdown" role="listbox" aria-label="搜索结果">
          {error ? (
            <div className="ym-search-empty">{error}</div>
          ) : !loading && results.length === 0 ? (
            <div className="ym-search-empty">
              <div className="ym-search-empty-title">未找到与「{query}」相关的网站</div>
              <div className="ym-search-empty-hint">试试更短的关键词，或检查拼写</div>
              <button
                type="button"
                className="ym-search-empty-cta"
                onClick={() => navigate('/create')}
              >
                提交这个网站
              </button>
            </div>
          ) : (
            results.map((site, i) => (
              <div
                key={site.id}
                role="option"
                aria-selected={i === activeIndex}
                className={'ym-search-item' + (i === activeIndex ? ' active' : '')}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => go(site)}
              >
                {/* highlightHtml 已先转义再注入 mark，安全（见 search.js 注释） */}
                <div
                  className="ym-search-item-title"
                  dangerouslySetInnerHTML={{ __html: highlightHtml(site.title, query) }}
                />
                <div className="ym-search-item-url">{site.url}</div>
                {site.description && (
                  <div
                    className="ym-search-item-desc"
                    dangerouslySetInnerHTML={{ __html: highlightHtml(site.description, query) }}
                  />
                )}
                <div className="ym-search-item-meta">
                  <span>❤️ {site.like_count || 0}</span>
                  {site.username && <span>👤 {site.username}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default SearchBar;
