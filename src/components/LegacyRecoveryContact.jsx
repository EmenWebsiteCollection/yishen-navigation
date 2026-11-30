import React, { useEffect, useState } from 'react';
import { bindContact, getMyRecoveryContactStatus } from '../services/users.js';

export function LegacyRecoveryContact() {
  const [contacts, setContacts] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    let active = true;
    getMyRecoveryContactStatus()
      .then((result) => {
        if (active) setContacts(result);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [refresh]);

  function reload() {
    setLoading(true);
    setLoadFailed(false);
    setRefresh((value) => value + 1);
  }

  async function save() {
    if (saving) return;
    const nextEmail = email.trim();
    const nextPhone = phone.trim();
    let invalid = '';
    if (!nextEmail && !nextPhone) {
      invalid = '请至少填写一个新的联系方式';
    } else if (nextEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nextEmail)) {
      invalid = '邮箱格式不正确';
    } else if (nextPhone && !/^\+?[0-9]{6,15}$/.test(nextPhone)) {
      invalid = '手机号格式不正确（6–15 位数字，可带 + 区号）';
    }
    if (invalid) {
      setMessage({ error: true, text: invalid });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      await bindContact({ email: nextEmail, phone: nextPhone });
      setEmail('');
      setPhone('');
      setMessage({ error: false, text: '联系方式已保存。' });
      reload();
    } catch {
      setMessage({ error: true, text: '保存联系方式失败，请稍后重试。' });
    } finally {
      setSaving(false);
    }
  }

  function handleEnter(event) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      save();
    }
  }

  return (
    <section className="ym-account-security" aria-label="旧版找回密码联系方式">
      <p className="ym-account-note">邮箱可用于旧版找回密码。短信找回目前暂不可用。</p>
      {loading && <p role="status">正在读取联系方式。</p>}
      {loadFailed && (
        <div>
          <p role="alert" className="ym-account-error">
            {contacts ? '联系方式读取失败，下方显示上次读取的状态。' : '暂时无法读取联系方式。'}
          </p>
          <button className="ym-btn ym-btn-sm" type="button" onClick={reload}>重新读取</button>
        </div>
      )}
      <div className="ym-account-security-list">
        <label className="ym-account-field">
          邮箱
          {contacts && <span>{contacts.email ? '已绑定 · ' + contacts.email : '未绑定'}</span>}
          <input type="email" placeholder="输入新邮箱" value={email} disabled={saving}
            onChange={(event) => setEmail(event.target.value)} onKeyDown={handleEnter} />
        </label>
        <label className="ym-account-field">
          手机号
          {contacts && <span>{contacts.phone ? '已绑定 · ' + contacts.phone : '未绑定'}</span>}
          <input type="tel" placeholder="输入新手机号" value={phone} disabled={saving}
            onChange={(event) => setPhone(event.target.value)} onKeyDown={handleEnter} />
        </label>
      </div>
      <div className="ym-account-extra">
        {message && <p role={message.error ? 'alert' : 'status'}
          className={message.error ? 'ym-account-error' : 'ym-account-note'}>{message.text}</p>}
        <button type="button" className="ym-btn ym-btn-primary" onClick={save} disabled={saving}>
          {saving ? '保存中…' : '保存联系方式'}
        </button>
      </div>
    </section>
  );
}
