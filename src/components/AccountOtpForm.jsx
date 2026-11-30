import React, { useEffect, useId, useState } from 'react';
import { normalizeOtpContact, otpChannels, otpSent } from '../../shared/account-otp.js';
import { sendAccountOtp, verifyAccountOtp } from '../services/accountOtp.js';

export function AccountOtpForm({ mode = 'login', onSuccess, channels = ['phone','email'], verify = verifyAccountOtp,
  initialChannel, label, send = sendAccountOtp, embedded = false }) {
  const id = useId();
  const [channel,setChannel] = useState(initialChannel || channels[0]);
  const [contact,setContact] = useState('');
  const [code,setCode] = useState('');
  const [sent,setSent] = useState(false);
  const [until,setUntil] = useState(0);
  const [seconds,setSeconds] = useState(0);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState('');
  const validContact = normalizeOtpContact(channel,contact);
  useEffect(() => {
    if (!until) return undefined;
    const tick = () => setSeconds(Math.max(0,Math.ceil((until-Date.now())/1000)));
    tick();
    const timer = setInterval(tick,1000);
    return () => clearInterval(timer);
  },[until]);

  function reset(value) {
    setContact(value);
    setSent(false);
    setCode('');
    setResult('');
    setError('');
  }

  async function perform(verifyCode) {
    if (busy) return;
    setError('');
    if (!validContact) { setError('请填写有效的' + otpChannels[channel] + '。'); return; }
    setBusy(true);
    try {
      if (verifyCode) {
        if (!/^\d{6}$/.test(code)) throw new Error('请输入收到的 6 位验证码。');
        const data = await verify(channel,validContact,code);
        await onSuccess?.(data);
      } else {
        if (seconds > 0) return;
        const data = await send(channel,validContact,mode);
        setSent(true);
        setCode('');
        setSeconds(60);
        setUntil(Date.now()+60_000);
        setResult(data?.message || otpSent);
      }
    } catch (cause) { setError(cause.message || '暂时无法完成，请稍后重试。'); }
    finally { setBusy(false); }
  }

  const body = <>
    {channels.length > 1 && <div className="ym-account-choices" role="group" aria-label="选择验证方式">
      {channels.map(option => <button className={'ym-btn ym-btn-sm' + (channel === option ? ' ym-btn-primary' : '')}
        key={option} type="button" aria-pressed={channel === option} disabled={busy} onClick={() => {
          if (channel !== option) {setChannel(option);reset('');setUntil(0);setSeconds(0);}
        }}>{otpChannels[option]}</button>)}
    </div>}
    <label className="ym-account-field" htmlFor={id+'-contact'}>{otpChannels[channel]}
      <input id={id+'-contact'} type={channel === 'phone' ? 'tel' : 'email'}
        autoComplete={channel === 'phone' ? 'tel' : 'email'}
        placeholder={channel === 'phone' ? '中国大陆手机号' : '输入可以收信的邮箱'}
        maxLength={channel === 'phone' ? 32 : 254} required disabled={busy} value={contact}
        onChange={event => reset(event.target.value)} />
    </label>
    {sent && <>
      <p role="status" className="ym-account-note">{result}</p>
      <label className="ym-account-field" htmlFor={id+'-code'}>验证码
        <input id={id+'-code'} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          pattern="[0-9]{6}" required disabled={busy} value={code}
          onChange={event => setCode(event.target.value.replace(/\D/g,''))} />
      </label>
    </>}
    {error && <p role="alert" className="ym-account-error">{error}</p>}
    <div className="ym-account-choices">
      <button className={'ym-btn'+(!sent ? ' ym-btn-primary' : '')} type="button" disabled={busy || seconds > 0} onClick={() => perform(false)}>
        {seconds > 0 ? seconds+' 秒后可重发' : sent ? '重新发送' : '发送验证码'}
      </button>
      {sent && <button className="ym-btn ym-btn-primary" type={embedded ? 'button' : 'submit'}
        onClick={embedded ? () => perform(true) : undefined} disabled={busy}>{label || (mode === 'register' ? '验证并注册' : '验证并登录')}</button>}
    </div>
  </>;

  if (embedded) return <section className="ym-account-form" aria-busy={busy}>{body}</section>;
  return <form className="ym-account-form" aria-busy={busy} onSubmit={event => {event.preventDefault();perform(sent);}}>{body}</form>;
}
