import React from 'react';
import { Link } from 'react-router-dom';
import { PageHero } from '../components/PageHero.jsx';

const COMMUNITY_URL = (import.meta.env.VITE_COMMUNITY_URL || '').trim();

export function ForumPage() {
  return (
    <div className="ym-content-page">
      <div className="ym-page-container ym-section-block">
        <PageHero
          emoji="🚧"
          title="依门社区正在邀请试点中"
          subtitle="论坛正在小范围试点打磨，开放前可先通过下方站内入口参与交流与作品反馈。"
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '14px',
            marginBottom: '24px',
            textAlign: 'left',
          }}
        >
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--ym-radius-sm)',
              border: '1px solid var(--ym-border)',
              backgroundColor: 'var(--ym-bg-subtle)',
            }}
          >
            <div style={{ fontSize: '15px', fontWeight: '600', color: 'var(--ym-text-primary)', marginBottom: '6px' }}>
              💡 灵感与讨论
            </div>
            <p style={{ fontSize: '13px', color: 'var(--ym-text-secondary)', lineHeight: 1.6, margin: '0 0 12px' }}>
              发布创作想法、参与评论讨论，或将社区灵感直接孵化为新作品。
            </p>
            <Link to="/ideas" style={{ fontSize: '13px', color: 'var(--ym-accent)', textDecoration: 'none', fontWeight: '500' }}>
              前往灵感区 →
            </Link>
          </div>

          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--ym-radius-sm)',
              border: '1px solid var(--ym-border)',
              backgroundColor: 'var(--ym-bg-subtle)',
            }}
          >
            <div style={{ fontSize: '15px', fontWeight: '600', color: 'var(--ym-text-primary)', marginBottom: '6px' }}>
              🧭 发现与作品点评
            </div>
            <p style={{ fontSize: '13px', color: 'var(--ym-text-secondary)', lineHeight: 1.6, margin: '0 0 12px' }}>
              按标签和分区探索创作者作品，在详情页使用结构化反馈与作者交流。
            </p>
            <Link to="/discover" style={{ fontSize: '13px', color: 'var(--ym-accent)', textDecoration: 'none', fontWeight: '500' }}>
              去发现页逛逛 →
            </Link>
          </div>

          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--ym-radius-sm)',
              border: '1px solid var(--ym-border)',
              backgroundColor: 'var(--ym-bg-subtle)',
            }}
          >
            <div style={{ fontSize: '15px', fontWeight: '600', color: 'var(--ym-text-primary)', marginBottom: '6px' }}>
              📩 申请试点或反馈建议
            </div>
            <p style={{ fontSize: '13px', color: 'var(--ym-text-secondary)', lineHeight: 1.6, margin: '0 0 12px' }}>
              受邀试点成员可直接进入试点入口；其他访客可通过联系页了解开放进度。
            </p>
            <Link to="/contact" style={{ fontSize: '13px', color: 'var(--ym-accent)', textDecoration: 'none', fontWeight: '500' }}>
              联系站务 →
            </Link>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <Link to="/" className="ym-btn">返回首页</Link>
          {COMMUNITY_URL && /^https?:\/\//i.test(COMMUNITY_URL) && (
            <a
              href={COMMUNITY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="ym-btn ym-btn-ghost"
            >
              进入试点社区 ↗
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
