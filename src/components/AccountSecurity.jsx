import React, { useEffect, useRef, useState } from 'react';
import { otpChannels } from '../../shared/account-otp.js';
import { AccountOtpForm } from './AccountOtpForm.jsx';
import { beginBindOtp, finishAccountChange, finishBindOtp, proveExistingOtp, proveLegacyPassword, readAccountSecurity } from '../services/accountOtp.js';

export function AccountSecurity({ user }) {
  const [status,setStatus] = useState(null);
  const [target,setTarget] = useState('');
  const [proof,setProof] = useState('');
  const [password,setPassword] = useState('');
  const [account,setAccount] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [reload,setReload] = useState(0);
  const challenge = useRef('');
  useEffect(() => {
    let active = true;
    readAccountSecurity().then(result => {
      if (active) {setStatus(result);setAccount(result.legacyLogin);}
    }, cause => {if (active) setError(cause.message);});
    return () => { active=false; };
  },[user.id,reload]);

  function start(channel) {
    setTarget(channel);setProof('');setPassword('');setError('');challenge.current='';
  }
  async function checkPassword() {
    setBusy(true);setError('');
    try { setProof(await proveLegacyPassword(user.id,account,password)); }
    catch (err) {setError(err.message);}
    finally {setPassword('');setBusy(false);}
  }

  return <section className="ym-account-security" aria-label="账号安全">
    {!status && !error && <p role="status">正在读取账号安全设置。</p>}
    {error && <p role="alert" className="ym-account-error">{error}</p>}
    {!status && error && <button className="ym-btn" type="button" onClick={() => {setError('');setReload(v=>v+1);}}>重新读取</button>}
    {status && <>
      <p className="ym-account-note">{status.legacy
        ? '先验证原密码，再绑定一种登录方式。绑定成功后，原密码将停用，原账号资料不会变。'
        : '建议两种都绑。手机或邮箱有一个用不了时，可以用另一个登录并更换。'}</p>
      <div className="ym-account-security-list">
        {Object.entries(status.contacts).map(([channel,value]) =>
          <div key={channel} className="ym-account-security-row">
            <div><strong>{otpChannels[channel]}</strong>
              <p className="ym-account-note">{value.bound ? '已验证 · '+value.masked : value.hint ? '旧资料（未验证） · '+value.hint : '未绑定'}</p>
            </div>
            <button className="ym-btn ym-btn-sm" type="button" onClick={() => start(channel)} disabled={!value.enabled || busy}>
              {!value.enabled ? '暂不可用' : value.bound ? '更换' : '绑定'}
            </button>
          </div>)}
      </div>
      {target && (
        <div className="ym-account-proof">
          <h4>{proof ? '验证新的' + otpChannels[target] : '先确认是你本人'}</h4>
          {proof ? <AccountOtpForm embedded key={target+'-bind'} channels={[target]} label="确认绑定"
            send={async (_,contact) => {
              const data = await beginBindOtp(target,contact,proof);
              challenge.current = data.id;
              return data;
            }}
            verify={(_,contact,code) => finishBindOtp(challenge.current,code,proof)}
            onSuccess={async () => {
              start('');
              setStatus(null);
              try { sessionStorage.setItem('ym-otp-bind-finished','1'); } catch { /* 仍可重新登录。 */ }
              await finishAccountChange();
            }} />
            : status.legacy ? <>
              <label className="ym-account-field">原用户名或原登录邮箱
                <input autoComplete="username" value={account} disabled={busy} onChange={e=>setAccount(e.target.value)}/>
              </label>
              <label className="ym-account-field">原密码
                <input type="password" autoComplete="current-password" value={password} disabled={busy}
                  onChange={e=>setPassword(e.target.value)} onKeyDown={e=>{
                    if(e.key==='Enter'){e.preventDefault();if(!busy) checkPassword();}
                  }}/>
              </label>
              <button className="ym-btn ym-btn-primary" type="button" onClick={checkPassword} disabled={busy}>验证原密码</button>
            </> : (() => {
              const channels = Object.keys(status.contacts).filter(channel => status.contacts[channel].bound && status.contacts[channel].enabled)
                .sort((a,b) => Number(a===target)-Number(b===target));
              return channels.length ? <AccountOtpForm embedded key={target+'-owned'} channels={channels} label="确认是我"
                verify={(...args) => proveExistingOtp(user.id,...args)} onSuccess={setProof}/>
                : <p role="status">现在无法验证已有的方式。请稍后再试，或联系站务核对。</p>;
            })()}
          <button className="ym-btn ym-btn-sm" type="button" disabled={busy} onClick={() => start('')}>取消</button>
        </div>
      )}
    </>}
  </section>;
}
