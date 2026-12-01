import React, { useEffect } from 'react';

export function LoginRequired() {
  useEffect(() => {
    // 等父级 AppShell 完成事件监听注册后再自动打开登录框。
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('yili-open-auth'));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const openLogin = () => window.dispatchEvent(new CustomEvent('yili-open-auth'));

  return (
    <div className="ym-route-error">
      <p className="ym-route-error__desc">登录后即可访问此页面。</p>
      <button type="button" className="ym-btn ym-btn-primary" onClick={openLogin}>
        登录
      </button>
    </div>
  );
}
