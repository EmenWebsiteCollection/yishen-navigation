import React, { useEffect, useRef } from 'react';
import { LoginPage } from '../pages/LoginPage.jsx';
import { RegisterPage } from '../pages/RegisterPage.jsx';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage.jsx';
import { nextFocusIndex } from '../services/modal-focus.js';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'button',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.disabled && element.tabIndex >= 0 && !element.hidden,
  );
}

// 支持三种模式：login（登录）/ register（注册）/ forgot（找回密码）
// onSwitch 由 AppShell 传入的 setAuthMode，直接切换模式即可。
export function AuthModals({ mode, onClose, onSwitch }) {
  const cardRef = useRef(null);
  const openerRef = useRef(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const restoreFocus = () => {
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) opener.focus();
  };

  useEffect(() => {
    if (!mode) {
      restoreFocus();
      return;
    }

    if (!openerRef.current) openerRef.current = document.activeElement;
    const focusable = getFocusableElements(cardRef.current);
    (focusable[0] || cardRef.current)?.focus();

    return () => {
      // 模式切换时保留最初的打开按钮；真正关闭或卸载时恢复焦点。
      if (modeRef.current === mode) restoreFocus();
    };
  }, [mode]);

  useEffect(() => {
    if (!mode) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !cardRef.current) return;

      const focusable = getFocusableElements(cardRef.current);
      const current = focusable.indexOf(document.activeElement);
      const next = nextFocusIndex(current, focusable.length, event.shiftKey);
      event.preventDefault();
      if (next >= 0) focusable[next].focus();
      else cardRef.current.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mode, onClose]);

  if (!mode) return null;

  return (
    <div className="ym-modal-backdrop" onClick={onClose}>
      <div
        ref={cardRef}
        className="ym-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'login' ? '登录' : mode === 'register' ? '注册' : '找回密码'}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {mode === 'login' && (
          <LoginPage
            onSuccess={onClose}
            onSwitchToRegister={() => onSwitch('register')}
            onSwitchToForgot={() => onSwitch('forgot')}
          />
        )}
        {mode === 'register' && <RegisterPage onSuccess={onClose} onBackToLogin={() => onSwitch('login')} />}
        {mode === 'forgot' && (
          <ForgotPasswordPage
            onClose={onClose}
            onBackToLogin={() => onSwitch('login')}
          />
        )}
        <div style={{ textAlign: 'right', marginTop: '16px' }}>
          <button type="button" className="ym-btn ym-btn-ghost ym-btn-sm" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
