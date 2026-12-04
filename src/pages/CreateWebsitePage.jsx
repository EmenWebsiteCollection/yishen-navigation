// src/pages/CreateWebsitePage.jsx
// 新建作品：类型选择（网站需 URL + 自动截图；其他类型可传图）、公开/私密、状态、分组、更新日志
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { createWork, listGroups, WORK_TYPES, WORK_STATUS, CREATIVE_TYPES, AI_DEGREES, AUDIENCES, CONTENT_WARNINGS, workTypeLabel, sanitizeHttpUrl, hasLinkType } from '../services/works.js';
import { getPartitions } from '../services/partitions.js';
import { fetchWebsiteScreenshot, uploadWebsiteImage, validateImageFile } from '../services/screenshot.js';
import { uploadWorkDeploy, validateDeployFile } from '../services/workDeploy.js';
import { linkIdeaToWork, getIdeaById } from '../services/ideas.js';
import {
  getWorkDraftKey,
  loadWorkDraft,
  saveWorkDraft,
  clearWorkDraft,
} from '../services/work-draft.js';
import { PRIVATE_DEPLOY_BLOCK_MESSAGE } from '../services/work-visibility-logic.js';
import { ThemeSelect } from '../components/ThemeSelect.jsx';
import '../styles/global.css';

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
  border: '1px solid var(--ym-border)',
  borderRadius: 'var(--ym-radius-sm)',
  fontSize: '15px',
  backgroundColor: 'var(--ym-bg-card)',
  color: 'var(--ym-text-primary)',
  boxSizing: 'border-box',
  fontFamily: 'var(--ym-font-body)',
};

const labelStyle = {
  display: 'block',
  fontSize: '13px',
  color: 'var(--ym-text-secondary)',
  marginBottom: '4px',
  fontWeight: '500',
};

export function CreateWebsitePage() {
  const { user, isAnonymous } = useAuth();
  const navigate = useNavigate();
  const [workTypes, setWorkTypes] = useState(['website']); // 多选（逗号分隔存储）
  const [url, setUrl] = useState('');
const [videoUrl, setVideoUrl] = useState('');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('');
  const [visibility, setVisibility] = useState('public');
  const [groupId, setGroupId] = useState('');
  const [changelog, setChangelog] = useState('');
  // Issue #39 P1：创作标签体系
  const [tagsText, setTagsText] = useState('');
  const [stylesText, setStylesText] = useState('');
  const [toolsText, setToolsText] = useState('');
  const [creativeType, setCreativeType] = useState('');
  const [completion, setCompletion] = useState('');
  const [seekingCollab, setSeekingCollab] = useState(false);
  const [derivativeAllowed, setDerivativeAllowed] = useState(true);
  const [commercialUse, setCommercialUse] = useState(false);
  const [aiDegree, setAiDegree] = useState('unknown');
  const [audience, setAudience] = useState('');
  const [contentWarning, setContentWarning] = useState([]);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [groups, setGroups] = useState([]);
  const [partitions, setPartitions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [draftRestored, setDraftRestored] = useState(false);
  const [linkFailure, setLinkFailure] = useState(null);
  const [retryingLink, setRetryingLink] = useState(false);
  const draftHydratedRef = useRef(false);

  // Issue #13：拖拽上传静态网站（可选）
  const deployInputRef = useRef(null);
  const [deployFile, setDeployFile] = useState(null);
  const [deployMsg, setDeployMsg] = useState('');

  // 从想法详情页「去实现」跳转过来时，携带 idea_id 自动关联
  // 兼容两种参数名：idea_id（任务卡约定）与 source_idea_id（早期实现沿用）
  const [searchParams] = useSearchParams();
  const sourceIdeaId = searchParams.get('source_idea_id') || searchParams.get('idea_id');
  const [sourceIdea, setSourceIdea] = useState(null);
  const draftKey = getWorkDraftKey(sourceIdeaId);

  // #237-03：进入页面时自动恢复本会话未提交草稿
  useEffect(() => {
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    const saved = loadWorkDraft(storage, draftKey);
    if (saved) {
      if (Array.isArray(saved.workTypes) && saved.workTypes.length > 0) setWorkTypes(saved.workTypes);
      if (typeof saved.url === 'string') setUrl(saved.url);
      if (typeof saved.videoUrl === 'string') setVideoUrl(saved.videoUrl);
      if (typeof saved.downloadUrl === 'string') setDownloadUrl(saved.downloadUrl);
      if (typeof saved.title === 'string') setTitle(saved.title);
      if (typeof saved.description === 'string') setDescription(saved.description);
      if (typeof saved.status === 'string') setStatus(saved.status);
      if (typeof saved.visibility === 'string') setVisibility(saved.visibility);
      if (typeof saved.groupId === 'string') setGroupId(saved.groupId);
      if (typeof saved.changelog === 'string') setChangelog(saved.changelog);
      if (typeof saved.tagsText === 'string') setTagsText(saved.tagsText);
      if (typeof saved.stylesText === 'string') setStylesText(saved.stylesText);
      if (typeof saved.toolsText === 'string') setToolsText(saved.toolsText);
      if (typeof saved.creativeType === 'string') setCreativeType(saved.creativeType);
      if (typeof saved.completion === 'string') setCompletion(saved.completion);
      if (typeof saved.seekingCollab === 'boolean') setSeekingCollab(saved.seekingCollab);
      if (typeof saved.derivativeAllowed === 'boolean') setDerivativeAllowed(saved.derivativeAllowed);
      if (typeof saved.commercialUse === 'boolean') setCommercialUse(saved.commercialUse);
      if (typeof saved.aiDegree === 'string') setAiDegree(saved.aiDegree);
      if (typeof saved.audience === 'string') setAudience(saved.audience);
      if (Array.isArray(saved.contentWarning)) setContentWarning(saved.contentWarning);
      setDraftRestored(true);
    }
    draftHydratedRef.current = true;
  }, [draftKey]);

  // #237-03：表单字段变化时自动暂存到 sessionStorage
  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    saveWorkDraft(storage, draftKey, {
      workTypes,
      url,
      videoUrl,
      downloadUrl,
      title,
      description,
      status,
      visibility,
      groupId,
      changelog,
      tagsText,
      stylesText,
      toolsText,
      creativeType,
      completion,
      seekingCollab,
      derivativeAllowed,
      commercialUse,
      aiDegree,
      audience,
      contentWarning,
    });
  }, [
    draftKey,
    workTypes,
    url,
    videoUrl,
    downloadUrl,
    title,
    description,
    status,
    visibility,
    groupId,
    changelog,
    tagsText,
    stylesText,
    toolsText,
    creativeType,
    completion,
    seekingCollab,
    derivativeAllowed,
    commercialUse,
    aiDegree,
    audience,
    contentWarning,
  ]);

  const resetFormFields = () => {
    setWorkTypes(['website']);
    setUrl('');
    setVideoUrl('');
    setDownloadUrl('');
    setTitle('');
    setDescription('');
    setStatus('');
    setVisibility('public');
    setGroupId('');
    setChangelog('');
    setTagsText('');
    setStylesText('');
    setToolsText('');
    setCreativeType('');
    setCompletion('');
    setSeekingCollab(false);
    setDerivativeAllowed(true);
    setCommercialUse(false);
    setAiDegree('unknown');
    setAudience('');
    setContentWarning([]);
    setImageFile(null);
    setImagePreview('');
    setDeployFile(null);
    setDeployMsg('');
    setDraftRestored(false);
    clearWorkDraft(typeof window !== 'undefined' ? window.sessionStorage : null, draftKey);
  };

  useEffect(() => {
    if (!sourceIdeaId) return;
    getIdeaById(sourceIdeaId)
      .then((idea) => setSourceIdea(idea))
      .catch(() => setSourceIdea({ title: '想法 #' + sourceIdeaId.slice(0, 8) }));
  }, [sourceIdeaId]);

  useEffect(() => {
    if (!user) return;
    listGroups(user.id)
      .then(setGroups)
      .catch((err) => console.warn('加载分组失败:', err.message));
    getPartitions().then(setPartitions).catch(() => setPartitions([]));
  }, [user]);

  // 处理文件选择
  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    setMessage({ type: '', text: '' });
    if (!file) {
      setImageFile(null);
      setImagePreview('');
      return;
    }
    const err = validateImageFile(file);
    if (err) {
      setMessage({ type: 'error', text: err });
      e.target.value = '';
      return;
    }
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  };


  const handlePickDeploy = (file) => {
    try {
      validateDeployFile(file);
      setDeployFile(file);
      setDeployMsg('');
    } catch (err) {
      setDeployMsg('❌ ' + err.message);
      setDeployFile(null);
    }
  };
  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage({ type: '', text: '' });

    if (!user) {
      setMessage({ type: 'error', text: '请先登录再提交作品。' });
      return;
    }
    // Issue #124：匿名账号不能发布作品
    if (isAnonymous) {
      setMessage({ type: 'error', text: '匿名账号不能发布作品，请先注册/登录' });
      return;
    }
    if (!title.trim()) {
      setMessage({ type: 'error', text: '标题不能为空。' });
      return;
    }
    if (workTypes.length === 0) {
      setMessage({ type: 'error', text: '请至少选择一个作品类型。' });
      return;
    }
    if (hasLinkType(workTypes.join(','))) {
      if (!url.trim()) {
        setMessage({ type: 'error', text: '链接类作品（网站/游戏/音乐/视频）必须填写 URL；若只投小说/插画等，请取消勾选「网站」等链接类型。' });
        return;
      }
      if (!sanitizeHttpUrl(url)) {
        setMessage({ type: 'error', text: '请输入有效的 URL（需以 http:// 或 https:// 开头）。' });
        return;
      }
    } else if (url.trim() && !sanitizeHttpUrl(url)) {
      setMessage({ type: 'error', text: '请输入有效的 URL（需以 http:// 或 https:// 开头），或留空提交。' });
      return;
    }
    if (visibility === 'private' && deployFile) {
      setMessage({ type: 'error', text: PRIVATE_DEPLOY_BLOCK_MESSAGE });
      return;
    }
    if (videoUrl.trim() && !sanitizeHttpUrl(videoUrl)) {
      setMessage({ type: 'error', text: '演示视频链接无效（需以 http:// 或 https:// 开头）。' });
      return;
    }
    if (downloadUrl.trim() && !sanitizeHttpUrl(downloadUrl)) {
      setMessage({ type: 'error', text: '软件下载链接无效（需以 http:// 或 https:// 开头）。' });
      return;
    }

    setLoading(true);
    let finalImageUrl = null;

    try {
      if (imageFile) {
        // 用户手动上传了图片
        setMessage({ type: 'info', text: '正在上传图片...' });
        finalImageUrl = await uploadWebsiteImage(imageFile, user.id);
      } else if (hasLinkType(workTypes.join(',')) && url.trim()) {
        // 自动截图（即使失败也继续提交，只是无图）
        setMessage({ type: 'info', text: '正在自动截图（最多约 20 秒）...' });
        setUploading(true);
        try {
          const screenshotUrl = await fetchWebsiteScreenshot(url.trim(), user.id);
          if (screenshotUrl && screenshotUrl.startsWith('http')) {
            finalImageUrl = screenshotUrl;
            setImagePreview(screenshotUrl);
            setMessage({ type: 'success', text: '✅ 截图获取成功' });
          } else {
            setMessage({ type: 'info', text: '⚠️ 自动截图失败，将以无图形式提交。' });
          }
        } catch (err) {
          // Issue #121：不向前端泄露内部错误细节，仅记录到控制台
          setMessage({ type: 'info', text: '⚠️ 自动截图失败，将以无图形式提交。' });
          console.warn(err);
        } finally {
          setUploading(false);
        }
      }

      // 提交作品
      const createdWork = await createWork(
        {
          url: url.trim(),
          title: title.trim(),
          description: description.trim(),
          image_url: finalImageUrl,
          video_url: videoUrl.trim() || null,
          download_url: downloadUrl.trim() || null,
          work_type: workTypes.join(','),
          status: status || null,
          visibility,
          group_id: groupId || null,
          changelog: changelog.trim() || null,
          source_idea_id: sourceIdeaId || null,
          tags: tagsText.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
          styles: stylesText.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
          tools: toolsText.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
          creative_type: creativeType || null,
          completion: completion === '' ? null : Number(completion),
          seeking_collab: seekingCollab,
          derivative_allowed: derivativeAllowed,
          commercial_use: commercialUse,
          ai_degree: aiDegree,
          audience: audience || null,
          content_warning: contentWarning,
        },
        user.id
      );
      let ideaLinkError = '';
      if (sourceIdeaId && createdWork?.id) {
        try {
          await linkIdeaToWork(sourceIdeaId, createdWork.id, user.id);
        } catch (linkErr) {
          console.warn('关联想法失败:', linkErr.message);
          ideaLinkError = linkErr.message || '关联想法失败，请稍后重试';
        }
      }
      // Issue #13：若选择了部署文件，创建后自动上传部署
      if (deployFile && createdWork?.id) {
        setMessage({ type: 'info', text: '正在部署网站文件...' });
        try {
          const dep = await uploadWorkDeploy(createdWork.id, deployFile, user.id);
          setDeployMsg('✅ 已部署：' + dep.deploy_url);
        } catch (depErr) {
          setDeployMsg('⚠️ 部署失败：' + depErr.message + '（可稍后到编辑页重新上传）');
        }
      }

      const createdTitle = createdWork?.title || title.trim();
      resetFormFields();

      // #237-04：若关联原想法失败，不再误报完全成功并自动跳走，保留重试与作品直达入口
      if (ideaLinkError && createdWork?.id) {
        setLinkFailure({
          workId: createdWork.id,
          workTitle: createdTitle,
          ideaId: sourceIdeaId,
          error: ideaLinkError,
        });
        setMessage({
          type: 'error',
          text: `⚠️ 作品「${createdTitle}」已发布，但未能自动关联到原想法（${ideaLinkError}）。你可以点击下方按钮重试关联，或先查看已发布作品。`,
        });
        return;
      }

      setLinkFailure(null);
      setMessage({ type: 'success', text: '✅ 作品提交成功！' });
      setTimeout(() => navigate('/'), 1500);
    } catch (err) {
      setMessage({ type: 'error', text: err.message || '提交失败，请稍后重试。' });
    } finally {
      setLoading(false);
      setUploading(false);
    }
  };

  const handleRetryLinkIdea = async () => {
    if (!linkFailure || !user || retryingLink) return;
    setRetryingLink(true);
    try {
      await linkIdeaToWork(linkFailure.ideaId, linkFailure.workId, user.id);
      const linkedWorkId = linkFailure.workId;
      setLinkFailure(null);
      setMessage({ type: 'success', text: '✅ 已成功关联原想法并点亮「已实现」，即将前往作品详情页…' });
      setTimeout(() => navigate(`/website/${linkedWorkId}`), 1200);
    } catch (err) {
      const reason = err.message || '重试关联失败';
      setLinkFailure((prev) => (prev ? { ...prev, error: reason } : prev));
      setMessage({
        type: 'error',
        text: `⚠️ 关联想法仍未成功（${reason}），请稍后重试或直接查看作品。`,
      });
    } finally {
      setRetryingLink(false);
    }
  };

  return (
    <div className="ym-detail-layout ym-create-page">
      <div className="ym-section-block ym-create-panel ym-stagger-item" style={{ padding: '28px', '--ym-stagger-index': 0 }}>
      <h2 className="ym-create-title ym-stagger-item" style={{
        fontFamily: 'var(--ym-font-display)',
        fontSize: '22px',
        fontWeight: '500',
        color: 'var(--ym-text-primary)',
        marginBottom: '24px',
        letterSpacing: '1px',
        '--ym-stagger-index': 1,
      }}>
        新建作品
      </h2>

      {draftRestored && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            marginBottom: '14px',
            borderRadius: 'var(--ym-radius-sm)',
            backgroundColor: 'var(--ym-bg-subtle)',
            border: '1px solid var(--ym-border)',
            color: 'var(--ym-text-secondary)',
            fontSize: '13px',
          }}
        >
          <span>📝 已自动恢复本会话未提交的草稿</span>
          <button
            type="button"
            onClick={resetFormFields}
            style={{
              padding: '4px 10px',
              fontSize: '12px',
              borderRadius: 'var(--ym-radius-sm)',
              border: '1px solid var(--ym-border)',
              backgroundColor: 'var(--ym-bg-card)',
              color: 'var(--ym-text-secondary)',
              cursor: 'pointer',
            }}
          >
            清空草稿
          </button>
        </div>
      )}

      {sourceIdea && (
        <div className="ym-create-source ym-stagger-item" style={{ padding: '10px 14px', marginBottom: '14px', borderRadius: 'var(--ym-radius-sm)', backgroundColor: 'var(--ym-success-bg)', color: 'var(--ym-success)', fontSize: '14px', '--ym-stagger-index': 2 }}>
          💡 正在孵化想法「{sourceIdea.title}」：作品发布后，该想法将自动点亮「已实现」并回链作品。
        </div>
      )}

      <form className="ym-create-form" onSubmit={handleSubmit}>
        {/* 作品类型 */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '18px', '--ym-stagger-index': 2 }}>
          <label style={labelStyle}>作品类型（可多选）</label>
          <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)', marginBottom: '8px' }}>
            勾选「网站 / 游戏 / 音乐 / 视频」时需填写 URL；仅选小说、插画、摄影或其他时 URL 可留空。
          </div>
          <div className="ym-create-type-options" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {partitions.map((t) => {
              const active = workTypes.includes(t.work_type);
              return (
                <button
                  key={t.work_type || t.id}
                  type="button"
                  onClick={() =>
                    setWorkTypes((prev) =>
                      active ? prev.filter((x) => x !== t.work_type) : [...prev, t.work_type]
                    )
                  }
                  style={{
                    padding: '6px 14px',
                    borderRadius: '20px',
                    border: '1px solid var(--ym-border)',
                    backgroundColor: active ? 'var(--ym-accent)' : 'var(--ym-bg-card)',
                    color: active ? 'var(--ym-accent-text-on)' : 'var(--ym-text-secondary)',
                    cursor: 'pointer',
                    fontSize: '13px',
                    transition: 'all var(--ym-transition)',
                  }}
                >
                  {t.name}
                </button>
              );
            })}
            {partitions.length === 0 && (
              <button
                type="button"
                style={{
                  padding: '6px 14px',
                  borderRadius: '20px',
                  border: '1px solid var(--ym-accent)',
                  backgroundColor: 'var(--ym-accent)',
                  color: 'var(--ym-accent-text-on)',
                  cursor: 'pointer',
                  fontSize: '13px',
                }}
              >
                {workTypeLabel(workTypes.join(','))}
              </button>
            )}
          </div>
        </div>

        {/* URL（所有类型均可填写） */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '16px', '--ym-stagger-index': 3 }}>
          <label htmlFor="create-url" style={labelStyle}>URL{hasLinkType(workTypes.join(',')) ? '' : '（可选）'}</label>
            <input
              id="create-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              required={hasLinkType(workTypes.join(','))}
              style={inputStyle}
            />
          </div>

        {/* 演示视频链接（可选） */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '16px', '--ym-stagger-index': 3 }}>
          <label htmlFor="create-video-url" style={labelStyle}>演示视频链接（可选）</label>
          <input
            id="create-video-url"
            type="url"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            placeholder="https://www.bilibili.com/video/BV... 或 https://youtu.be/..."
            style={inputStyle}
          />
          <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--ym-text-muted)' }}>
            填写后详情页展示「观看演示视频」入口，点击跳转到视频网站观看
          </div>
        </div>

        {/* 软件下载链接（可选） */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '16px', '--ym-stagger-index': 3 }}>
          <label htmlFor="create-download-url" style={labelStyle}>软件下载链接（可选）</label>
          <input
            id="create-download-url"
            type="url"
            value={downloadUrl}
            onChange={(e) => setDownloadUrl(e.target.value)}
            placeholder="https://...（安装包或下载页）"
            style={inputStyle}
          />
          <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--ym-text-muted)' }}>
            填写后详情页展示「⬇ 下载软件」入口，支持软件/游戏等可下载作品
          </div>
        </div>

        {/* 标题 */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '16px', '--ym-stagger-index': 3 }}>
          <label htmlFor="create-title" style={labelStyle}>标题</label>
          <input
            id="create-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={workTypes.includes('website') ? '网站标题' : '作品标题'}
            required
            style={inputStyle}
          />
        </div>

        {/* 描述 */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '20px', '--ym-stagger-index': 3 }}>
          <label htmlFor="create-desc" style={labelStyle}>详情描述（可选）</label>
          <textarea
            id="create-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简要描述作品内容..."
            rows="4"
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </div>

        {/* 图片上传 */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '20px', '--ym-stagger-index': 4 }}>
          <label htmlFor="create-image" style={labelStyle}>{workTypes.includes('website') ? '网站大图（可选）' : '作品图片（可选）'}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div className="ym-create-media-preview" style={{
              width: '120px',
              height: '68px',
              borderRadius: 'var(--ym-radius-sm)',
              border: '1px dashed var(--ym-border-strong)',
              overflow: 'hidden',
              backgroundColor: 'var(--ym-bg-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              fontSize: '12px',
              color: 'var(--ym-text-muted)',
            }}>
              {imagePreview ? (
                <img src={imagePreview} alt="预览" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                '无图片'
              )}
            </div>
            <div>
              <input
                id="create-image"
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                style={{ fontSize: '13px', color: 'var(--ym-text-secondary)' }}
              />
              {hasLinkType(workTypes.join(',')) ? (
                <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)', marginTop: '4px' }}>
                  不上传时将自动截取网址页面作为缩略图
                </div>
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)', marginTop: '4px' }}>
                  支持 PNG/JPG/GIF/WebP，≤5MB
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 状态 / 可见性 / 分组 */}
        <div className="ym-create-step ym-stagger-item" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '14px', marginBottom: '20px', '--ym-stagger-index': 5 }}>
          <div>
            <label style={labelStyle}>创作状态</label>
            <ThemeSelect value={status} onChange={setStatus} ariaLabel="创作状态" options={[{ value: '', label: '未设置' }, ...WORK_STATUS.map((s) => ({ value: s.id, label: s.label }))]} />
          </div>
          <div>
            <label style={labelStyle}>可见性</label>
            <ThemeSelect value={visibility} onChange={setVisibility} ariaLabel="可见性" options={[{ value: 'public', label: '公开' }, { value: 'private', label: '私密' }]} />
          </div>
          <div>
            <label style={labelStyle}>分组（可选）</label>
            <ThemeSelect value={groupId} onChange={setGroupId} ariaLabel="分组" options={[{ value: '', label: '未分组' }, ...groups.map((g) => ({ value: g.id, label: g.name }))]} />
          </div>
        </div>

                {/* Issue #13 & #237-01：拖拽上传静态网站（仅公开作品可选） */}
                <div
                  style={{
                    marginBottom: '16px',
                    padding: '18px',
                    border: '2px dashed var(--ym-border)',
                    borderRadius: 'var(--ym-radius-md)',
                    textAlign: 'center',
                    cursor: visibility === 'private' ? 'not-allowed' : 'pointer',
                    opacity: visibility === 'private' ? 0.65 : 1,
                    backgroundColor: 'var(--ym-bg-subtle)',
                    transition: 'border-color var(--ym-transition)',
                  }}
                  onClick={() => {
                    if (visibility === 'private') {
                      setDeployMsg('⚠️ ' + PRIVATE_DEPLOY_BLOCK_MESSAGE);
                      return;
                    }
                    deployInputRef.current?.click();
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (visibility === 'private') {
                      setDeployMsg('⚠️ ' + PRIVATE_DEPLOY_BLOCK_MESSAGE);
                      return;
                    }
                    const f = e.dataTransfer.files?.[0];
                    if (f) handlePickDeploy(f);
                  }}
                >
                  <input ref={deployInputRef} type='file' accept='.zip' style={{ display: 'none' }} onChange={(e) => handlePickDeploy(e.target.files?.[0])} />
                  <div style={{ fontSize: '15px', color: 'var(--ym-text-secondary)' }}>📦 拖拽 zip 到此处，或点击选择（可选）</div>
                  <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)', marginTop: '4px', lineHeight: 1.6 }}>
                    {visibility === 'private'
                      ? PRIVATE_DEPLOY_BLOCK_MESSAGE
                      : deployFile
                        ? `已选择：${deployFile.name}（创建成功后自动部署）`
                        : '静态网站文件包 ≤50MB；仅支持公开纯静态站点（HTML/CSS/JS），不支持后端'}
                  </div>
                  {deployFile && (
                    <button type='button' onClick={(e) => { e.stopPropagation(); setDeployFile(null); setDeployMsg(''); }} style={{ marginTop: '8px', padding: '4px 14px', border: '1px solid var(--ym-danger)', color: 'var(--ym-danger)', background: 'transparent', borderRadius: '8px', cursor: 'pointer', fontSize: '12px' }}>
                      移除文件
                    </button>
                  )}
                  {deployMsg && (
                    <div style={{ marginTop: '8px', fontSize: '12px', color: deployMsg.startsWith('✅') ? 'var(--ym-success)' : 'var(--ym-danger)', wordBreak: 'break-all' }}>{deployMsg}</div>
                  )}
                </div>
        {/* Issue #39 P1：创作标签与信息 */}
        <div className="ym-create-step ym-create-meta ym-stagger-item" style={{ marginBottom: '20px', '--ym-stagger-index': 6 }}>
          <div style={{ fontSize: '15px', fontWeight: '500', color: 'var(--ym-text-primary)', marginBottom: '10px' }}>
            创作标签与信息（除 AI 参与程度外均可选）
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label style={labelStyle}>AI 参与程度（必填，合规标识）</label>
            <ThemeSelect value={aiDegree} onChange={setAiDegree} ariaLabel="AI 参与程度" options={AI_DEGREES.map((d) => ({ value: d.id, label: d.label }))} />
            <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)', marginTop: '4px' }}>
              依据《人工智能生成合成内容标识办法》，AI 生成内容需显式+隐式标识；选「未知」时平台会加注风险提示。
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label style={labelStyle}>创作类型</label>
              <ThemeSelect value={creativeType} onChange={setCreativeType} ariaLabel="创作类型" options={[{ value: '', label: '未设置' }, ...CREATIVE_TYPES.map((c) => ({ value: c.id, label: c.label }))]} />
            </div>
            <div>
              <label style={labelStyle}>完成度（0-100）</label>
              <input type="number" min="0" max="100" value={completion} onChange={(e) => setCompletion(e.target.value)} placeholder="如 60" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>适合受众</label>
              <ThemeSelect value={audience} onChange={setAudience} ariaLabel="适合受众" options={[{ value: '', label: '未设置' }, ...AUDIENCES.map((a) => ({ value: a.id, label: a.label }))]} />
            </div>
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label style={labelStyle}>标签（逗号分隔，最多 10 个，每个 ≤20 字）</label>
            <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="如：AI 工具, 开源, 效率" style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label style={labelStyle}>风格（逗号分隔）</label>
              <input value={stylesText} onChange={(e) => setStylesText(e.target.value)} placeholder="如：极简, 像素" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>使用工具（逗号分隔）</label>
              <input value={toolsText} onChange={(e) => setToolsText(e.target.value)} placeholder="如：Figma, PS" style={inputStyle} />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginBottom: '12px', fontSize: '14px', color: 'var(--ym-text-secondary)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
              <input type="checkbox" checked={seekingCollab} onChange={(e) => setSeekingCollab(e.target.checked)} />
              寻找合作
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
              <input type="checkbox" checked={derivativeAllowed} onChange={(e) => setDerivativeAllowed(e.target.checked)} />
              允许二次创作
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
              <input type="checkbox" checked={commercialUse} onChange={(e) => setCommercialUse(e.target.checked)} />
              可商用
            </label>
          </div>

          <div style={{ marginBottom: '4px' }}>
            <label style={labelStyle}>内容警告（可多选）</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {CONTENT_WARNINGS.map((cw) => (
                <label key={cw.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '13px', color: 'var(--ym-text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={contentWarning.includes(cw.id)}
                    onChange={(e) => {
                      setContentWarning((prev) =>
                        e.target.checked ? [...prev, cw.id] : prev.filter((x) => x !== cw.id)
                      );
                    }}
                  />
                  {cw.label}
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* 更新日志 */}
        <div className="ym-create-step ym-stagger-item" style={{ marginBottom: '20px', '--ym-stagger-index': 7 }}>
          <label htmlFor="create-changelog" style={labelStyle}>更新日志（可选）</label>
          <textarea
            id="create-changelog"
            value={changelog}
            onChange={(e) => setChangelog(e.target.value)}
            placeholder="记录作品的更新内容..."
            rows="2"
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </div>

        {/* 消息 */}
        {message.text && (
          <div className="ym-create-message ym-stagger-item" style={{
            padding: '12px 16px',
            marginBottom: '16px',
            borderRadius: 'var(--ym-radius-sm)',
            backgroundColor: message.type === 'error'
              ? 'var(--ym-danger-bg)'
              : message.type === 'info'
                ? 'var(--ym-bg-subtle)'
                : 'var(--ym-success-bg)',
            color: message.type === 'error'
              ? 'var(--ym-danger)'
              : message.type === 'info'
                ? 'var(--ym-text-secondary)'
                : 'var(--ym-success)',
            borderLeft: `4px solid ${
              message.type === 'error'
                ? 'var(--ym-danger)'
                : message.type === 'info'
                  ? 'var(--ym-border-strong)'
                  : 'var(--ym-success)'
            }`,
            fontSize: '14px',
            '--ym-stagger-index': 8,
          }}>
            {message.text}
            {linkFailure && (
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={handleRetryLinkIdea}
                  disabled={retryingLink}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 'var(--ym-radius-sm)',
                    border: 'none',
                    backgroundColor: 'var(--ym-accent)',
                    color: 'var(--ym-accent-text-on)',
                    fontSize: '13px',
                    cursor: retryingLink ? 'not-allowed' : 'pointer',
                  }}
                >
                  {retryingLink ? '重试关联中…' : '重试关联想法'}
                </button>
                <Link
                  to={`/website/${linkFailure.workId}`}
                  style={{ fontSize: '13px', color: 'var(--ym-accent)', textDecoration: 'none' }}
                >
                  查看已发布作品 →
                </Link>
                <Link
                  to={`/ideas/${linkFailure.ideaId}`}
                  style={{ fontSize: '13px', color: 'var(--ym-text-secondary)', textDecoration: 'none' }}
                >
                  返回原想法 →
                </Link>
              </div>
            )}
          </div>
        )}

        {/* 提交按钮 */}
        <button
          className="ym-create-submit ym-stagger-item"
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
            '--ym-stagger-index': 9,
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
              {uploading ? '截图中...' : '提交中...'}
            </>
          ) : '提交作品'}
        </button>
      </form>

      <div className="ym-create-return ym-stagger-item" style={{ marginTop: '16px', textAlign: 'center', '--ym-stagger-index': 10 }}>
        <Link to="/" style={{ color: 'var(--ym-text-secondary)', fontSize: '14px', textDecoration: 'none' }}>← 返回首页</Link>
      </div>
      </div>

      <aside className="ym-detail-side ym-create-aside ym-stagger-item" style={{ '--ym-stagger-index': 11 }}>
        <div className="ym-section-block">
          <h3 className="ym-section-title" style={{ margin: '0 0 12px' }}>提交提示</h3>
          <div style={{ fontSize: '13px', lineHeight: 1.8, color: 'var(--ym-text-secondary)' }}>
            <p>网站类作品必须填写完整 URL（含协议）。</p>
            <p>不上传大图时，提交网站会自动截取首页作为封面。</p>
            <p>私密作品只有自己可见，公开作品会展示在首页。</p>
            <p>演示视频链接留空则不在详情页展示。</p>
            <p>软件下载链接留空则不在详情页展示。</p>
          </div>
        </div>
      </aside>
    </div>
  );
}
