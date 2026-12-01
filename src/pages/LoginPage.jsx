// src/pages/LoginPage.jsx
import React, { useEffect, useState } from 'react';
import { login, getLoginGuard, reportLoginResult } from '../services/auth.js';
import '../styles/global.css';
import { AccountOtpForm } from '../components/AccountOtpForm.jsx';
import { accountOtpEnabled } from '../services/accountOtp.js';

export function LoginPage(props) {
  const [legacy,setLegacy] = useState(false);
  const [changed] = useState(() => {
    try { return sessionStorage.getItem('ym-otp-bind-finished') === '1'; }
    catch { return false; }
  });
  useEffect(() => {
    if (changed) {
      try { sessionStorage.removeItem('ym-otp-bind-finished'); } catch { /* 不影响登录。 */ }
    }
  },[changed]);
  if (!accountOtpEnabled) return <LegacyLoginPage {...props}/>;
  if (legacy) return <LegacyLoginPage {...props} onBackToOtp={() => setLegacy(false)}/>;
  return <div>
    <h2>登录依门</h2>
    {changed && <p className="ym-account-note" role="status">已保存联系方式。请用验证码重新登录。</p>}
    <p className="ym-account-note">用已验证的手机号或邮箱登录。老用户还没绑定，可点下方入口。</p>
    <AccountOtpForm onSuccess={props.onSuccess}/>
    <div className="ym-account-choices ym-account-extra">
      <button className="ym-btn ym-btn-sm" type="button" onClick={() => setLegacy(true)}>用原用户名和密码</button>
      <button className="ym-btn ym-btn-sm" type="button" onClick={props.onSwitchToRegister}>注册新账号</button>
      <button className="ym-btn ym-btn-sm" type="button" onClick={props.onSwitchToForgot}>收不到验证码</button>
    </div>
  </div>;
}

function LegacyLoginPage({ onSuccess, onSwitchToRegister, onSwitchToForgot, onBackToOtp }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // 登录前限制访问操作：节流/锁定检查（防护层）
    const gate = getLoginGuard(username);
    if (!gate.allowed) {
      setError(`尝试过于频繁，请 ${gate.waitSeconds} 秒后再试`);
      return;
    }

    setLoading(true);
    try {
      await login(username, password);
      reportLoginResult(username, true);
      if (onSuccess) onSuccess();
    } catch (err) {
      reportLoginResult(username, false);
      setError(err?.status === 429 ? '尝试次数太多，请稍后再试。' : '原用户名或密码不正确。已换绑的账号请使用验证码。');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <h2 style={{
        fontFamily: 'var(--ym-font-display)',
        fontSize: '24px',
        fontWeight: '500',
        color: 'var(--ym-text-primary)',
        marginBottom: '20px',
        letterSpacing: '1px',
      }}>
        登录
      </h2>
      <form onSubmit={handleSubmit}>
        <div style={{ marginBottom: '16px' }}>
          <label htmlFor="login-username" style={{
            display: 'block',
            fontSize: '13px',
            color: 'var(--ym-text-secondary)',
            marginBottom: '4px',
            fontWeight: '500',
          }}>
            用户名
          </label>
          <input
            id="login-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid var(--ym-border)',
              borderRadius: 'var(--ym-radius-sm)',
              fontSize: '15px',
              backgroundColor: 'var(--ym-bg-card)',
              color: 'var(--ym-text-primary)',
              transition: 'border-color var(--ym-transition), box-shadow var(--ym-transition)',
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--ym-border-strong)';
              e.currentTarget.style.boxShadow = '0 0 0 3px var(--ym-focus-ring)';
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--ym-border)';
              e.currentTarget.style.boxShadow = 'none';
            }}
          />
        </div>
        <div style={{ marginBottom: '16px' }}>
          <label htmlFor="login-password" style={{
            display: 'block',
            fontSize: '13px',
            color: 'var(--ym-text-secondary)',
            marginBottom: '4px',
            fontWeight: '500',
          }}>
            密码
          </label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid var(--ym-border)',
              borderRadius: 'var(--ym-radius-sm)',
              fontSize: '15px',
              backgroundColor: 'var(--ym-bg-card)',
              color: 'var(--ym-text-primary)',
              transition: 'border-color var(--ym-transition), box-shadow var(--ym-transition)',
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--ym-border-strong)';
              e.currentTarget.style.boxShadow = '0 0 0 3px var(--ym-focus-ring)';
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--ym-border)';
              e.currentTarget.style.boxShadow = 'none';
            }}
          />
        </div>
        <div style={{ textAlign: 'right', marginBottom: '16px' }}>
          <button
            type="button"
            onClick={onSwitchToForgot}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              font: 'inherit',
              fontSize: '13px',
              color: 'var(--ym-accent)',
              fontWeight: '500',
              cursor: 'pointer',
              transition: 'color var(--ym-transition)',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--ym-accent-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--ym-accent)')}
          >
            忘记密码？
          </button>
        </div>
        {error && (
          <div style={{
            padding: '12px 16px',
            marginBottom: '16px',
            backgroundColor: 'var(--ym-danger-bg)',
            color: 'var(--ym-danger)',
            borderRadius: 'var(--ym-radius-sm)',
            borderLeft: '4px solid var(--ym-danger)',
            fontSize: '14px',
            animation: 'ym-slide-down var(--ym-transition) forwards',
          }}>
            {error}
          </div>
        )}
        <button
          type="submit"
          disabled={loading}
          style={{
            width: '100%',
            padding: '10px',
            backgroundColor: loading ? 'var(--ym-accent)' : 'var(--ym-accent)',
            color: 'var(--ym-accent-text-on)',
            border: 'none',
            borderRadius: 'var(--ym-radius-sm)',
            fontSize: '16px',
            fontWeight: '500',
            transition: 'background-color var(--ym-transition), opacity var(--ym-transition)',
            cursor: loading ? 'not-allowed' : 'pointer',
            opacity: loading ? 0.5 : 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
          }}
          onMouseEnter={(e) => {
            if (!loading) e.currentTarget.style.backgroundColor = 'var(--ym-accent-hover)';
          }}
          onMouseLeave={(e) => {
            if (!loading) e.currentTarget.style.backgroundColor = 'var(--ym-accent)';
          }}
        >
          {loading ? (
            <>
              <span className="ym-spin" style={{
                display: 'inline-block',
                width: '16px',
                height: '16px',
                border: '2px solid var(--ym-accent-text-on)',
                borderTopColor: 'transparent',
                borderRadius: '50%',
              }} />
              登录中...
            </>
          ) : '登录'}
        </button>
      </form>
      {onBackToOtp && <p className="ym-account-note">登录后请到个人中心的「账号安全」绑定一种验证码方式。</p>}
      {onBackToOtp && <button className="ym-btn ym-btn-sm" type="button" onClick={onBackToOtp}>返回验证码登录</button>}
      {!onBackToOtp && <p style={{
        marginTop: '16px',
        textAlign: 'center',
        fontSize: '14px',
        color: 'var(--ym-text-secondary)',
      }}>
        还没有账号？{' '}
        <button
          type="button"
          onClick={onSwitchToRegister}
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            font: 'inherit',
            color: 'var(--ym-accent)',
            fontWeight: '500',
            cursor: 'pointer',
            transition: 'color var(--ym-transition)',
          }}
          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--ym-accent-hover)'}
          onMouseLeave={(e) => e.currentTarget.style.color = 'var(--ym-accent)'}
        >
          注册
        </button>
      </p>}
    </div>
  );
}
