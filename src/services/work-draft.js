// src/services/work-draft.js
// Issue #237：新建作品草稿的 sessionStorage 持久化纯逻辑（便于 Node 单测）

const DRAFT_PREFIX = 'ym-create-work-draft:';

export function getWorkDraftKey(sourceIdeaId) {
  return `${DRAFT_PREFIX}${sourceIdeaId ? String(sourceIdeaId).trim() : 'default'}`;
}

export function hasWorkDraftContent(draft) {
  if (!draft || typeof draft !== 'object') return false;
  const textKeys = [
    'url',
    'videoUrl',
    'downloadUrl',
    'title',
    'description',
    'status',
    'groupId',
    'changelog',
    'tagsText',
    'stylesText',
    'toolsText',
    'creativeType',
    'completion',
    'audience',
  ];
  if (textKeys.some((k) => String(draft[k] || '').trim().length > 0)) {
    return true;
  }
  if (Array.isArray(draft.contentWarning) && draft.contentWarning.length > 0) {
    return true;
  }
  if (draft.visibility && draft.visibility !== 'public') return true;
  if (draft.aiDegree && draft.aiDegree !== 'unknown') return true;
  if (draft.seekingCollab === true || draft.commercialUse === true || draft.derivativeAllowed === false) {
    return true;
  }
  if (Array.isArray(draft.workTypes) && (draft.workTypes.length !== 1 || draft.workTypes[0] !== 'website')) {
    return true;
  }
  return false;
}

export function loadWorkDraft(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return hasWorkDraftContent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveWorkDraft(storage, key, draft) {
  try {
    if (!storage) return false;
    if (!hasWorkDraftContent(draft)) {
      if (typeof storage.removeItem === 'function') storage.removeItem(key);
      return true;
    }
    if (typeof storage.setItem === 'function') {
      storage.setItem(key, JSON.stringify(draft));
    }
    return true;
  } catch {
    return false;
  }
}

export function clearWorkDraft(storage, key) {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      storage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
