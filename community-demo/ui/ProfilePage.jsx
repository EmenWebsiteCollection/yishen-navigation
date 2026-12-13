import React, { useEffect, useRef, useState } from "react";
import { navigationAccountSettings, navigationPasswordRecovery } from "../shared/routes.js";
import { Badge, Button, FormStatus, StatePanel } from "./CommunityUI.jsx";
import { JoinIdentity } from "./PilotDialogs.jsx";
import { pageUrl } from "./pageUrl.js";
import { errorMessage } from "./error-message.js";

export const profilePath = id => id ? "/u/" + encodeURIComponent(id) : "/profile";

export function Avatar({ name, tone = "teal", src }) {
  const [failed, setFailed] = useState(null);
  return <span className="ym-co-avatar" data-tone={tone} aria-hidden="true">
    {src && src !== failed ? <img src={src} alt="" onError={() => setFailed(src)}/> : Array.from(name)[0]}
  </span>;
}

export function ProfileLink({ id, onOpen, children }) {
  if (!id) return <strong>{children}</strong>;
  return <a className="ym-co-author-link" href={pageUrl(profilePath(id))} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onOpen(id);
  }}>{children}</a>;
}

/**
 * 可复用的成员个人信息卡片：展示头像、昵称、社区 ID、简介与完整主页入口。
 * 用于成员主页头部与论坛帖子/回复作者弹窗。
 */
export function ProfileCard({ profile, fallbackName = "成员", badge = null, onOpenFull = null, compact = false }) {
  const name = profile?.name ?? fallbackName;
  const bio = profile?.bio?.trim();
  return <div className={compact ? "ym-profile-card ym-profile-card--compact" : "ym-profile-card"}>
    <div className="ym-profile-card__head">
      <Avatar name={name} src={profile?.avatarUrl}/>
      <div className="ym-profile-card__identity">
        <div className="ym-profile-card__title-row">
          {compact ? <strong>{name}</strong> : <h1 id="ym-profile-title">{name}</h1>}
          {badge && <small className="ym-profile-card__badge">{badge}</small>}
        </div>
        {profile?.handle && <p className="ym-profile-card__handle">@{profile.handle}</p>}
      </div>
    </div>
    <p className={bio ? "ym-profile-card__bio" : "ym-profile-card__bio ym-profile-card__bio--empty"}>
      {bio || "这位成员还没有填写个人简介。"}
    </p>
    {profile?.id && onOpenFull && <div className="ym-profile-card__actions">
      <a className="ym-co-primary ym-profile-card__link" href={pageUrl(profilePath(profile.id))} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        onOpenFull(profile.id);
      }}>查看完整主页</a>
    </div>}
  </div>;
}

async function thumbnail(file) {
  if (!["image/png","image/jpeg","image/webp"].includes(file.type)) {
    throw new Error("请选择 PNG、JPEG 或 WebP 图片。");
  }
  if (file.size > 8 * 1024 * 1024) throw new Error("请选择 8 MB 以内的图片。");
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const size = Math.min(bitmap.width,bitmap.height);
    canvas.getContext("2d").drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,192,192);
    const image = await new Promise(resolve => canvas.toBlob(resolve,"image/png"));
    if (image) return image;
  } catch {
    throw new Error("无法读取这张图片，请换一张重试。");
  } finally {
    bitmap?.close();
  }
  throw new Error("无法读取这张图片，请换一张重试。");
}

function ProfileEditor({ profile, saveProfile, uploadAvatar }) {
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const filePicker = useRef(null);
  const fields = draft ?? {name:profile.name,handle:profile.handle,bio:profile.bio ?? "",
    school:profile.school ?? "",department:profile.department ?? ""};

  async function run(action, change, success) {
    if (pending) return;
    setPending(action);
    setError("");
    setMessage("");
    try {
      await change();
      setMessage(success);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending("");
    }
  }

  return <section className="ym-co-panel ym-profile-settings" aria-labelledby="ym-profile-settings-title">
    <h2 id="ym-profile-settings-title">编辑资料</h2>
    <div className="ym-profile-photo-setting">
      <button type="button" className="ym-co-secondary" disabled={Boolean(pending)}
        onClick={() => filePicker.current.click()}>{pending === "avatar" ? "正在上传…" : "更换头像"}</button>
      <input ref={filePicker} type="file" accept="image/png,image/jpeg,image/webp" aria-label="头像文件" hidden
        onChange={event => {
          const file = event.target.files[0];
          event.target.value = "";
          if (file) run("avatar",async () => uploadAvatar(await thumbnail(file)),"头像已更新。");
        }}/>
    </div>
    <form className="ym-co-form" onSubmit={event => {
      event.preventDefault();
      run("profile",async () => {
        await saveProfile(fields);
        setDraft(null);
      },"资料已保存。");
    }}>
      <fieldset disabled={Boolean(pending)}>
        <label>昵称<input name="name" value={fields.name} maxLength={30} required
          onChange={event => setDraft({...fields,name:event.target.value})}/></label>
        <label>社区 ID<input name="handle" value={fields.handle} minLength={3} maxLength={24} required
          autoCapitalize="none" autoComplete="off" aria-describedby="ym-profile-id-help"
          onChange={event => setDraft({...fields,handle:event.target.value})}/></label>
        <small id="ym-profile-id-help">3–24 个字母、数字、下划线或短横线，以字母或数字开头。</small>
        <label>学校<input name="school" value={fields.school} maxLength={60} required
          placeholder="例如：依门大学" onChange={event => setDraft({...fields,school:event.target.value})}/></label>
        <label>院系（选填）<input name="department" value={fields.department} maxLength={60}
          placeholder="例如：计算机学院" onChange={event => setDraft({...fields,department:event.target.value})}/></label>
        <small>学校会显示在你的帖子上，并用于「同校」筛选；院系可留空。</small>
        <label>个人简介<textarea name="bio" rows={3} maxLength={300} placeholder="介绍一下你的创作方向或关注话题（最多 300 字）"
          value={fields.bio}
          onChange={event => setDraft({...fields,bio:event.target.value})}/></label>
        <button className="ym-co-primary" type="submit">{pending === "profile" ? "正在保存…" : "保存资料"}</button>
      </fieldset>
    </form>
    <FormStatus error={error} message={message}/>
  </section>;
}

export function AccountSecurity({ user, verify, logout, openProfile }) {
  return <main className="ym-profile-page" aria-labelledby="ym-profile-account-title">
    <Button variant="quiet" className="ym-profile-back" onClick={openProfile}>← 返回个人主页</Button>
    <section className="ym-co-panel ym-profile-settings ym-co-security" aria-labelledby="ym-profile-account-title">
      <div className="ym-co-security-heading">
        <h1 id="ym-profile-account-title">账号安全</h1>
        <Badge tone={user.admitted ? "teal" : undefined}>{user.admitted ? "已加入试点" : "暂无有效资格"}</Badge>
      </div>
      <p>{user.admitted ? "手机号和邮箱由依门账号统一管理。" : "可填写新的邀请，资格已过期或停用时请联系邀请人。"}</p>
      {(user.joinCode || user.accountNumbersUnavailable) && <JoinIdentity user={user}/>}
      <div className="ym-co-account-links">
        <a href={navigationAccountSettings} target="_blank" rel="noreferrer">绑定或更换联系方式</a>
        <a href={navigationPasswordRecovery} target="_blank" rel="noreferrer">找回密码</a>
      </div>
      <div className="ym-co-hero-actions">
        {!user.admitted && <Button variant="primary" onClick={verify}>填写邀请码</Button>}
        <Button variant="quiet" onClick={logout}>退出登录</Button>
      </div>
    </section>
  </main>;
}

export function ProfilePage({ user, id, roleLabel, read, back, openSecurity, saveProfile, uploadAvatar }) {
  const mine = !id || id === user.profile?.id;
  const [other, setOther] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (mine) return;
    const request = new AbortController();
    read(id,request.signal).then(setOther).catch(cause => {
      if (!request.signal.aborted) setError(errorMessage(cause));
    });
    return () => request.abort();
  }, [id,mine,read,attempt]);
  const profile = mine ? user.profile : other;
  const name = profile?.name ?? (mine ? user.name : "个人主页");
  return <main className="ym-profile-page" aria-labelledby="ym-profile-title">
    <button type="button" className="ym-co-quiet ym-profile-back" onClick={back}>← 返回社区</button>
    <header className="ym-co-panel ym-profile-heading">
      <ProfileCard profile={profile} fallbackName={name} badge={mine ? roleLabel : null}/>
    </header>
    {!mine && !other && <StatePanel title={error ? "个人主页暂不可查看" : "正在打开个人主页"}
      kind={error ? "error" : "loading"} message={error}>
      {error && <Button onClick={() => { setError(""); setAttempt(value => value + 1); }}>重试</Button>}
    </StatePanel>}
    {mine && profile && <ProfileEditor profile={profile} saveProfile={saveProfile} uploadAvatar={uploadAvatar}/>}
    {mine && <section className="ym-co-panel ym-profile-settings" aria-labelledby="ym-profile-account-title">
      <h2 id="ym-profile-account-title">账号状态</h2>
      <p>{user.admitted ? "试点资格已开通" : "当前没有有效的试点资格"}</p>
      <a className="ym-co-resource-link" href={pageUrl("/profile/security")} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        openSecurity();
      }}>账号安全</a>
    </section>}
  </main>;
}
