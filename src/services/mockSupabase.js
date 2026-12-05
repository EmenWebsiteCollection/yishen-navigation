// src/services/mockSupabase.js
// 本地预览/无 Supabase 环境变量时的内存回退客户端。
// 保留与 @supabase/supabase-js 一致的链式查询、Auth、RPC 和 Storage 接口，
// 仅在未配置 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 时启用。

import * as maintainersLogic from './work-maintainers-logic.js';

const now = Date.now();
const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

function makeCoverSvg(title, subtitle, c1, c2) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#g)"/>
    <circle cx="540" cy="70" r="110" fill="rgba(255,255,255,0.12)"/>
    <circle cx="90" cy="310" r="130" fill="rgba(255,255,255,0.08)"/>
    <rect x="44" y="48" width="552" height="264" rx="18" fill="rgba(15,23,42,0.18)" stroke="rgba(255,255,255,0.22)"/>
    <text x="76" y="168" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="34" font-weight="700">${title}</text>
    <text x="76" y="214" fill="rgba(255,255,255,0.88)" font-family="system-ui,-apple-system,sans-serif" font-size="18">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createInitialDb() {
  const profiles = [
    {
      id: 'user-yishen',
      username: '依神站长',
      avatar_url: '/yili.webp',
      bio: '依门网站汇总与创作导航维护者，热爱 AI 工具、互动网页与独立小游戏。',
      cover_url: null,
      expertise: ['前端开发', 'AI 工作流', '交互设计'],
      tools: ['React', 'Vite', 'Supabase'],
      style_tags: ['极简', '实验性'],
      current_project: '依门创作者导航 2.1',
      creation_progress: '持续迭代中',
      collab_status: 'open',
      commission_status: 'closed',
      services: [],
      website_link: 'https://github.com/EmenWebsiteCollection/yishen-navigation',
      socials: [],
      accent_color: null,
      bg_color: null,
      is_admin: true,
      email: 'admin@yishen.local',
      phone: null,
      created_at: daysAgo(90),
      updated_at: daysAgo(1),
    },
    {
      id: 'user-linxi',
      username: '林汐工作室',
      avatar_url: '/yili-small.jpg',
      bio: '独立像素游戏与音频工具作者，专注浏览器端轻量级创作体验。',
      cover_url: null,
      expertise: ['像素美术', 'Web Audio', '小游戏'],
      tools: ['Canvas', 'Aseprite', 'Tone.js'],
      style_tags: ['像素风', '治愈'],
      current_project: '星尘调音台 v2',
      creation_progress: '75%',
      collab_status: 'open',
      commission_status: 'open',
      services: ['像素立绘', '网页音效'],
      website_link: 'https://example.com/linxi',
      socials: [],
      accent_color: null,
      bg_color: null,
      is_admin: false,
      email: null,
      phone: null,
      created_at: daysAgo(60),
      updated_at: daysAgo(2),
    },
    {
      id: 'user-moqing',
      username: '墨青',
      avatar_url: null,
      bio: 'AI 辅助世界观构建与互动小说作者，整理各类提示词与设定集工具。',
      cover_url: null,
      expertise: ['世界观设定', '提示词工程', '互动叙事'],
      tools: ['Markdown', 'Gemini', 'Figma'],
      style_tags: ['东方奇幻', '叙事'],
      current_project: '山海辞典互动版',
      creation_progress: '连载更新中',
      collab_status: 'limited',
      commission_status: 'closed',
      services: [],
      website_link: 'https://example.com/moqing',
      socials: [],
      accent_color: null,
      bg_color: null,
      is_admin: false,
      email: null,
      phone: null,
      created_at: daysAgo(45),
      updated_at: daysAgo(3),
    },
  ];

  const partitions = [
    { id: 'website', name: '网站', work_type: 'website', sort_order: 10, created_by: 'user-yishen' },
    { id: 'novel', name: '小说', work_type: 'novel', sort_order: 20, created_by: 'user-yishen' },
    { id: 'illustration', name: '插画', work_type: 'illustration', sort_order: 30, created_by: 'user-yishen' },
    { id: 'game', name: '游戏', work_type: 'game', sort_order: 40, created_by: 'user-yishen' },
    { id: 'music', name: '音乐', work_type: 'music', sort_order: 50, created_by: 'user-yishen' },
    { id: 'video', name: '视频', work_type: 'video', sort_order: 60, created_by: 'user-yishen' },
    { id: 'photo', name: '摄影', work_type: 'photo', sort_order: 70, created_by: 'user-yishen' },
    { id: 'other', name: '其他', work_type: 'other', sort_order: 80, created_by: 'user-yishen' },
  ];

  const works = [
    {
      id: 'work-1',
      url: 'https://yishen-tools.example.com/prompt-studio',
      title: '灵感提示词工坊',
      description: '面向中文创作者的结构化 Prompt 调试与模板管理站，支持角色卡对比、版本回溯和一键导出。',
      image_url: makeCoverSvg('灵感提示词工坊', '结构化 Prompt 调试 · 版本回溯 · 一键导出', '#3b82f6', '#1e3a8a'),
      cover_url: makeCoverSvg('灵感提示词工坊', '结构化 Prompt 调试 · 版本回溯 · 一键导出', '#3b82f6', '#1e3a8a'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'website',
      featured: true,
      status: 'completed',
      visibility: 'public',
      group_id: null,
      changelog: 'v1.4 新增多模型对比视图与 Markdown 导出',
      source_idea_id: 'idea-1',
      tags: ['AI工具', '提示词', '效率'],
      styles: ['清爽', '工具型'],
      tools: ['React', 'Vite'],
      creative_type: 'original',
      completion: 100,
      seeking_collab: true,
      derivative_allowed: true,
      commercial_use: false,
      ai_degree: 'assisted',
      audience: 'all',
      content_warning: [],
      view_count: 328,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-yishen',
      created_at: daysAgo(1),
      updated_at: daysAgo(1),
    },
    {
      id: 'work-2',
      url: 'https://linxi-studio.example.com/stardust-synth',
      title: '星尘网页合成器',
      description: '无需安装的浏览器多轨 Lo-Fi 氛围音乐生成器，内置 12 套像素音色包与节拍循环器。',
      image_url: makeCoverSvg('星尘网页合成器', '浏览器多轨 Lo-Fi 合成 · 12 套像素音色包', '#7c3aed', '#312e81'),
      cover_url: makeCoverSvg('星尘网页合成器', '浏览器多轨 Lo-Fi 合成 · 12 套像素音色包', '#7c3aed', '#312e81'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'music,website',
      featured: true,
      status: 'ongoing',
      visibility: 'public',
      group_id: null,
      changelog: '新增钢琴混响与 WAV 录音导出',
      source_idea_id: null,
      tags: ['音乐', 'Lo-Fi', 'WebAudio'],
      styles: ['像素风', '治愈'],
      tools: ['Web Audio API', 'Canvas'],
      creative_type: 'original',
      completion: 85,
      seeking_collab: true,
      derivative_allowed: true,
      commercial_use: false,
      ai_degree: 'none',
      audience: 'all',
      content_warning: [],
      view_count: 256,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-linxi',
      created_at: daysAgo(2),
      updated_at: daysAgo(2),
    },
    {
      id: 'work-3',
      url: 'https://moqing.example.com/shanhai-atlas',
      title: '山海异闻交互图鉴',
      description: '结合手绘设定与 AI 辅助考据的交互式山海经地志网站，支持按地域探索异兽与故事分支。',
      image_url: makeCoverSvg('山海异闻交互图鉴', '交互式山海地志 · 地域探索 · 故事分支', '#0f766e', '#134e4a'),
      cover_url: makeCoverSvg('山海异闻交互图鉴', '交互式山海地志 · 地域探索 · 故事分支', '#0f766e', '#134e4a'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'novel,website',
      featured: false,
      status: 'ongoing',
      visibility: 'public',
      group_id: null,
      changelog: '收录东山经 18 条词条与插图注释',
      source_idea_id: null,
      tags: ['互动小说', '东方奇幻', '图鉴'],
      styles: ['国风', '叙事'],
      tools: ['Vite', 'SVG'],
      creative_type: 'original',
      completion: 65,
      seeking_collab: true,
      derivative_allowed: true,
      commercial_use: false,
      ai_degree: 'mixed',
      audience: 'all',
      content_warning: [],
      view_count: 194,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-moqing',
      created_at: daysAgo(4),
      updated_at: daysAgo(3),
    },
    {
      id: 'work-4',
      url: 'https://linxi-studio.example.com/neon-courier',
      title: '雨夜信使 · 像素解谜',
      description: '一款 15 分钟通关的网页短篇像素解谜游戏，在霓虹雨城中替居民传递遗失的信件。',
      image_url: makeCoverSvg('雨夜信使 · 像素解谜', '网页短篇像素解谜 · 霓虹雨城物语', '#db2777', '#4c1d95'),
      cover_url: makeCoverSvg('雨夜信使 · 像素解谜', '网页短篇像素解谜 · 霓虹雨城物语', '#db2777', '#4c1d95'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'game',
      featured: true,
      status: 'completed',
      visibility: 'public',
      group_id: null,
      changelog: '修复移动端虚拟按键适配问题',
      source_idea_id: null,
      tags: ['像素游戏', '解谜', '短篇'],
      styles: ['赛博雨夜', '像素风'],
      tools: ['HTML5 Canvas'],
      creative_type: 'original',
      completion: 100,
      seeking_collab: false,
      derivative_allowed: true,
      commercial_use: false,
      ai_degree: 'assisted',
      audience: 'all',
      content_warning: [],
      view_count: 412,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-linxi',
      created_at: daysAgo(5),
      updated_at: daysAgo(4),
    },
    {
      id: 'work-5',
      url: 'https://yishen-tools.example.com/palette-lab',
      title: '配色与字体排版实验室',
      description: '实时预览深浅双主题对比度、WCAG 可读性评分与中英混排字号的在线设计小工具。',
      image_url: makeCoverSvg('配色与字体排版实验室', '双主题对比度 · WCAG 可读性 · 排版调试', '#ea580c', '#7c2d12'),
      cover_url: makeCoverSvg('配色与字体排版实验室', '双主题对比度 · WCAG 可读性 · 排版调试', '#ea580c', '#7c2d12'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'website',
      featured: false,
      status: 'completed',
      visibility: 'public',
      group_id: null,
      changelog: '新增 Catppuccin / TokyoNight 预设',
      source_idea_id: null,
      tags: ['设计工具', '配色', 'CSS'],
      styles: ['极简', '实用'],
      tools: ['CSS Variables', 'React'],
      creative_type: 'original',
      completion: 100,
      seeking_collab: false,
      derivative_allowed: true,
      commercial_use: true,
      ai_degree: 'none',
      audience: 'all',
      content_warning: [],
      view_count: 175,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-yishen',
      created_at: daysAgo(8),
      updated_at: daysAgo(6),
    },
    {
      id: 'work-6',
      url: null,
      title: '云端灯塔 · 概念插画集',
      description: '围绕「浮空岛与信标」主题创作的 6 张概念氛围插画，附带构图草稿与光影拆解笔记。',
      image_url: makeCoverSvg('云端灯塔 · 概念插画集', '浮空岛与信标 · 6 张概念氛围原画', '#0284c7', '#1e293b'),
      cover_url: makeCoverSvg('云端灯塔 · 概念插画集', '浮空岛与信标 · 6 张概念氛围原画', '#0284c7', '#1e293b'),
      media_url: null,
      video_url: null,
      download_url: null,
      work_type: 'illustration',
      featured: false,
      status: 'completed',
      visibility: 'public',
      group_id: null,
      changelog: '补全第 5-6 张高分辨率成图',
      source_idea_id: null,
      tags: ['概念设计', '插画', '光影'],
      styles: ['厚涂', '奇幻'],
      tools: ['Procreate', 'Photoshop'],
      creative_type: 'original',
      completion: 100,
      seeking_collab: true,
      derivative_allowed: false,
      commercial_use: false,
      ai_degree: 'none',
      audience: 'all',
      content_warning: [],
      view_count: 142,
      deploy_url: null,
      deploy_updated_at: null,
      user_id: 'user-moqing',
      created_at: daysAgo(10),
      updated_at: daysAgo(9),
    },
  ];

  const website_likes = [
    { id: 'like-1', website_id: 'work-1', user_id: 'user-linxi', created_at: daysAgo(1) },
    { id: 'like-2', website_id: 'work-1', user_id: 'user-moqing', created_at: daysAgo(1) },
    { id: 'like-3', website_id: 'work-2', user_id: 'user-yishen', created_at: daysAgo(2) },
    { id: 'like-4', website_id: 'work-4', user_id: 'user-yishen', created_at: daysAgo(4) },
    { id: 'like-5', website_id: 'work-4', user_id: 'user-moqing', created_at: daysAgo(4) },
    { id: 'like-6', website_id: 'work-3', user_id: 'user-yishen', created_at: daysAgo(3) },
  ];

  const favorites = [
    { id: 'fav-1', work_id: 'work-1', user_id: 'user-linxi', created_at: daysAgo(1) },
    { id: 'fav-2', work_id: 'work-4', user_id: 'user-yishen', created_at: daysAgo(4) },
  ];

  const comments = [
    {
      id: 'comment-1',
      website_id: 'work-1',
      user_id: 'user-linxi',
      content: '模板对比视图非常实用，如果后续能支持 JSON 导入导出就更顺手了！',
      feedback_type: 'suggestion',
      feedback_status: 'resolving',
      anchor: null,
      adopted: true,
      parent_id: null,
      created_at: daysAgo(1),
    },
    {
      id: 'comment-2',
      website_id: 'work-1',
      user_id: 'user-yishen',
      content: '感谢建议，JSON 导入导出已列入下个版本计划。',
      feedback_type: 'appreciate',
      feedback_status: 'open',
      anchor: null,
      adopted: false,
      parent_id: 'comment-1',
      created_at: daysAgo(0.5),
    },
    {
      id: 'comment-3',
      website_id: 'work-4',
      user_id: 'user-moqing',
      content: '雨夜配乐和光影氛围特别棒，第三关的小反转很惊喜。',
      feedback_type: 'appreciate',
      feedback_status: 'open',
      anchor: null,
      adopted: false,
      parent_id: null,
      created_at: daysAgo(3),
    },
  ];

  const comment_feedback = [
    { id: 'cf-1', comment_id: 'comment-1', user_id: 'user-yishen', feedback_type: 'helpful', created_at: daysAgo(1) },
  ];

  const work_revisions = [
    {
      id: 'rev-1',
      work_id: 'work-1',
      revision_no: 1,
      version_label: 'first',
      title: '灵感提示词工坊',
      description: '初版发布，支持基础提示词卡片编辑与收藏。',
      image_url: '/1.png',
      cover_url: '/1.png',
      changelog: 'v1.0 首发上线',
      note: '首个公开版本',
      adopted_comment_ids: [],
      adopted_summary: null,
      created_by: 'user-yishen',
      created_at: daysAgo(7),
    },
    {
      id: 'rev-2',
      work_id: 'work-1',
      revision_no: 2,
      version_label: 'revised',
      title: '灵感提示词工坊',
      description: '面向中文创作者的结构化 Prompt 调试与模板管理站，支持角色卡对比、版本回溯和一键导出。',
      image_url: '/1.png',
      cover_url: '/1.png',
      changelog: 'v1.4 新增多模型对比视图与 Markdown 导出',
      note: '采纳社区建议，完善导出体验',
      adopted_comment_ids: ['comment-1'],
      adopted_summary: '加入结构化导出支持',
      created_by: 'user-yishen',
      created_at: daysAgo(1),
    },
  ];

  const ideas = [
    {
      id: 'idea-1',
      user_id: 'user-moqing',
      title: '支持作品合集一键打包成主题展厅链接',
      description: '希望可以把同一主题的网站、插画和音乐作品放进一个展厅页面，方便在活动或社团纳新时统一分享。',
      category: 'tool',
      tags: ['合集', '分享', '展厅'],
      status: 'developing',
      related_work_id: 'work-1',
      pinned: true,
      github_issue_number: null,
      created_at: daysAgo(6),
      updated_at: daysAgo(2),
    },
    {
      id: 'idea-2',
      user_id: 'user-linxi',
      title: '给网页小游戏和音频工具增加全屏试玩模式',
      description: '在作品详情页增加全屏试玩按钮，避免小窗口里操作键盘方向键时页面跟着滚动。',
      category: 'game',
      tags: ['游戏', '全屏', '体验'],
      status: 'idea',
      related_work_id: null,
      pinned: false,
      github_issue_number: null,
      created_at: daysAgo(3),
      updated_at: daysAgo(3),
    },
    {
      id: 'idea-3',
      user_id: 'user-yishen',
      title: '每周主题创作挑战：48 小时做一个单页小工具',
      description: '定期发起轻量级共创活动，鼓励大家围绕一个有趣的小问题在周末做出可在线体验的原型。',
      category: 'community',
      tags: ['共创', '活动', '原型'],
      status: 'developing',
      related_work_id: null,
      pinned: false,
      github_issue_number: null,
      created_at: daysAgo(2),
      updated_at: daysAgo(1),
    },
  ];

  const idea_votes = [
    { id: 'iv-1', idea_id: 'idea-1', user_id: 'user-yishen', created_at: daysAgo(5) },
    { id: 'iv-2', idea_id: 'idea-1', user_id: 'user-linxi', created_at: daysAgo(5) },
    { id: 'iv-3', idea_id: 'idea-2', user_id: 'user-yishen', created_at: daysAgo(2) },
    { id: 'iv-4', idea_id: 'idea-3', user_id: 'user-moqing', created_at: daysAgo(1) },
  ];

  const idea_favorites = [
    { id: 'if-1', idea_id: 'idea-1', user_id: 'user-yishen', created_at: daysAgo(5) },
  ];

  const idea_comments = [
    {
      id: 'ic-1',
      idea_id: 'idea-1',
      user_id: 'user-yishen',
      parent_id: null,
      content: '很棒的建议，可以和现有的个人分组结合起来做公开分享页！',
      created_at: daysAgo(4),
    },
  ];

  const idea_updates = [
    {
      id: 'iu-1',
      idea_id: 'idea-1',
      user_id: 'user-yishen',
      kind: 'status',
      content: '状态从「想法」改为「已计划」：正在梳理公开分组链接的数据结构。',
      created_at: daysAgo(2),
    },
  ];

  const follows = [
    { id: 'fol-1', follower_id: 'user-linxi', following_id: 'user-yishen', created_at: daysAgo(10) },
    { id: 'fol-2', follower_id: 'user-moqing', following_id: 'user-yishen', created_at: daysAgo(8) },
    { id: 'fol-3', follower_id: 'user-yishen', following_id: 'user-linxi', created_at: daysAgo(7) },
  ];

  const groups = [
    { id: 'grp-1', user_id: 'user-yishen', name: '效率工具', created_at: daysAgo(20) },
  ];

  const work_relations = [
    {
      id: 'rel-1',
      source_work_id: 'work-2',
      target_work_id: 'work-4',
      relation_type: 'same_inspiration',
      created_by: 'user-linxi',
      created_at: daysAgo(2),
    },
  ];

  const user_memories = [];

  return {
    profiles,
    partitions,
    works,
    website_likes,
    favorites,
    comments,
    comment_feedback,
    work_revisions,
    ideas,
    idea_votes,
    idea_favorites,
    idea_comments,
    idea_updates,
    follows,
    groups,
    work_relations,
    user_memories,
    // #237-05：共同维护与交接示例数据
    work_maintainers: [
      { work_id: 'work-1', user_id: 'user-linxi', added_by: 'user-yishen', created_at: daysAgo(5) },
    ],
    work_ownership_requests: [
      {
        id: 'req-demo-1',
        work_id: 'work-2',
        kind: 'invite',
        requester_id: 'user-linxi',
        target_user_id: 'user-yishen',
        status: 'pending',
        evidence: null,
        result: null,
        decided_by: null,
        decision_note: null,
        created_at: daysAgo(1),
        expires_at: new Date(now + 13 * 24 * 60 * 60 * 1000).toISOString(),
        decided_at: null,
      },
      {
        id: 'req-demo-claim-1',
        work_id: 'work-5',
        kind: 'claim',
        requester_id: 'user-moqing',
        target_user_id: 'user-moqing',
        status: 'pending',
        evidence: '这个作品最早是我做的，原仓库提交记录见 https://example.com/moqing/repo',
        result: null,
        decided_by: null,
        decision_note: null,
        owner_response: null,
        owner_responded_at: null,
        created_at: daysAgo(8),
        expires_at: '9999-12-31T00:00:00.000Z',
        decided_at: null,
      },
    ],
    work_ownership_events: [],
  };
}

let idCounter = 1000;
const nextId = (prefix) => `${prefix}-${++idCounter}-${Math.random().toString(36).slice(2, 7)}`;

function matchLike(value, pattern, caseInsensitive = false) {
  if (value === null || value === undefined) return false;
  let str = String(value);
  let pat = String(pattern);
  // PostgREST 支持 * 和 % 作为通配符
  if (caseInsensitive) {
    str = str.toLowerCase();
    pat = pat.toLowerCase();
  }
  const escaped = pat
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[*%]/g, '.*');
  return new RegExp(`^${escaped}$`, 's').test(str);
}

function parseOrClause(clause) {
  // 解析 PostgREST or() 字符串，支持双引号包裹值和数组字面量
  const tokens = [];
  let current = '';
  let inQuotes = false;
  let braceDepth = 0;
  for (let i = 0; i < clause.length; i += 1) {
    const ch = clause[i];
    if (ch === '"' && clause[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === '{') {
      braceDepth += 1;
      current += ch;
    } else if (!inQuotes && ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      current += ch;
    } else if (!inQuotes && braceDepth === 0 && ch === ',') {
      if (current.trim()) tokens.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function unquote(val) {
  let s = String(val).trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\(["\\_%])/g, '$1');
  }
  return s;
}

function evalOrCondition(row, expr) {
  const firstDot = expr.indexOf('.');
  if (firstDot < 0) return false;
  const col = expr.slice(0, firstDot);
  const rest = expr.slice(firstDot + 1);
  const secondDot = rest.indexOf('.');
  if (secondDot < 0) return false;
  const op = rest.slice(0, secondDot);
  const rawVal = rest.slice(secondDot + 1);
  const rowVal = row[col];

  if (op === 'eq') return String(rowVal ?? '') === unquote(rawVal);
  if (op === 'ilike') return matchLike(rowVal, unquote(rawVal), true);
  if (op === 'like') return matchLike(rowVal, unquote(rawVal), false);
  if (op === 'cs') {
    const trimmed = rawVal.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const inner = trimmed.slice(1, -1);
      const items = inner
        .split(',')
        .map((x) => unquote(x))
        .filter(Boolean);
      const arr = Array.isArray(rowVal) ? rowVal : [];
      return items.every((item) => arr.includes(item));
    }
    return false;
  }
  return false;
}

function parseNotInList(raw) {
  const s = String(raw || '').trim();
  const inner = s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s;
  return inner.split(',').map((item) => unquote(item));
}

export function createMockSupabaseClient(seedOverride = null) {
  const db = seedOverride || createInitialDb();
  const credentials = new Map([
    ['admin@nav.local', { password: 'password123', userId: 'user-yishen' }],
    ['linxi@nav.local', { password: 'password123', userId: 'user-linxi' }],
    ['moqing@nav.local', { password: 'password123', userId: 'user-moqing' }],
  ]);

  let currentSession = null;
  const authListeners = new Set();
  const storageFiles = new Map();

  const emitAuth = (event, session) => {
    authListeners.forEach((cb) => {
      try {
        cb(event, session);
      } catch {
        // 忽略监听器异常
      }
    });
  };

  const makeSession = (user) => ({
    access_token: `mock-token-${user.id}`,
    token_type: 'bearer',
    user,
  });

  const getProfileById = (id) => db.profiles.find((p) => p.id === id) || null;

  const buildWorksView = () =>
    db.works.map((w) => {
      const author = getProfileById(w.user_id);
      const like_count = db.website_likes.filter((l) => l.website_id === w.id).length;
      const comment_count = db.comments.filter((c) => c.website_id === w.id).length;
      const favorite_count = db.favorites.filter((f) => f.work_id === w.id).length;
      return {
        ...w,
        like_count,
        comment_count,
        favorite_count,
        username: author?.username || '用户',
        avatar_url: author?.avatar_url || null,
      };
    });

  const buildIdeasView = () =>
    db.ideas.map((idea) => {
      const author = getProfileById(idea.user_id);
      const relatedWork = idea.related_work_id
        ? db.works.find((w) => w.id === idea.related_work_id)
        : null;
      return {
        ...idea,
        username: author?.username || '用户',
        avatar_url: author?.avatar_url || null,
        vote_count: db.idea_votes.filter((v) => v.idea_id === idea.id).length,
        comment_count: db.idea_comments.filter((c) => c.idea_id === idea.id).length,
        favorite_count: db.idea_favorites.filter((f) => f.idea_id === idea.id).length,
        related_work_title: relatedWork?.title || null,
        related_work_url: relatedWork?.url || null,
        related_work_type: relatedWork?.work_type || null,
      };
    });

  const getTableRows = (table) => {
    if (table === 'works_with_likes' || table === 'works_discovery' || table === 'websites') {
      return buildWorksView();
    }
    if (table === 'ideas_with_stats') {
      return buildIdeasView();
    }
    return db[table] || [];
  };

  const enrichRow = (table, row, selectStr) => {
    const out = { ...row };
    const sel = String(selectStr || '');
    if (sel.includes('profiles') && row.user_id && !sel.includes('follower:profiles') && !sel.includes('following:profiles')) {
      const p = getProfileById(row.user_id);
      out.profiles = p ? { username: p.username, avatar_url: p.avatar_url } : null;
    }
    if (table === 'follows') {
      if (sel.includes('follower:profiles')) {
        const p = getProfileById(row.follower_id);
        out.follower = p
          ? { id: p.id, username: p.username, avatar_url: p.avatar_url, bio: p.bio, created_at: p.created_at }
          : null;
      }
      if (sel.includes('following:profiles')) {
        const p = getProfileById(row.following_id);
        out.following = p
          ? { id: p.id, username: p.username, avatar_url: p.avatar_url, bio: p.bio, created_at: p.created_at }
          : null;
      }
    }
    if (table === 'favorites' && sel.includes('works')) {
      const w = db.works.find((x) => x.id === row.work_id);
      if (w) {
        const author = getProfileById(w.user_id);
        out.works = {
          ...w,
          profiles: author ? { username: author.username, avatar_url: author.avatar_url } : null,
        };
      } else {
        out.works = null;
      }
    }
    if (table === 'idea_favorites' && sel.includes('ideas')) {
      const idea = db.ideas.find((x) => x.id === row.idea_id);
      out.ideas = idea
        ? { id: idea.id, title: idea.title, status: idea.status, category: idea.category, created_at: idea.created_at }
        : null;
    }
    return out;
  };

  const makeQueryBuilder = (table) => {
    const state = {
      action: 'select',
      selectCols: '*',
      selectOpts: {},
      payload: null,
      filters: [],
      orders: [],
      limitCount: null,
      rangeBounds: null,
      singleMode: null,
    };

    const applyFilters = (rows) =>
      rows.filter((row) => state.filters.every((fn) => fn(row)));

    const execute = async () => {
      if (state.action === 'insert') {
        const target = db[table];
        if (!target) return { data: null, error: { message: `Table ${table} not found` } };
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = [];
        for (const raw of items) {
          // 唯一约束模拟
          if (table === 'website_likes') {
            if (target.some((l) => l.website_id === raw.website_id && l.user_id === raw.user_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'favorites') {
            if (target.some((f) => f.work_id === raw.work_id && f.user_id === raw.user_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'idea_votes') {
            if (target.some((v) => v.idea_id === raw.idea_id && v.user_id === raw.user_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'idea_favorites') {
            if (target.some((f) => f.idea_id === raw.idea_id && f.user_id === raw.user_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'groups') {
            if (target.some((g) => g.user_id === raw.user_id && g.name === raw.name)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'partitions') {
            if (target.some((p) => p.name === raw.name || p.work_type === raw.work_type)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          if (table === 'works' && raw.url) {
            if (target.some((w) => w.url === raw.url)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
          }
          const ts = new Date().toISOString();
          const row = {
            id: raw.id || nextId(table.slice(0, 4)),
            created_at: raw.created_at || ts,
            updated_at: raw.updated_at || ts,
            ...raw,
          };
          if (table === 'works') {
            row.view_count = row.view_count ?? 0;
            row.featured = !!row.featured;
          }
          if (table === 'ideas') {
            row.status = row.status || 'idea';
            row.pinned = !!row.pinned;
            row.related_work_id = row.related_work_id || null;
          }
          if (table === 'partitions') {
            row.sort_order = row.sort_order ?? (target.length + 1) * 10;
          }
          target.push(row);
          inserted.push(enrichRow(table, row, state.selectCols));
        }
        if (state.singleMode === 'single') return { data: inserted[0] || null, error: null };
        if (state.singleMode === 'maybeSingle') return { data: inserted[0] || null, error: null };
        return { data: inserted, error: null };
      }

      if (state.action === 'update') {
        const target = db[table];
        if (!target) return { data: null, error: { message: `Table ${table} not found` } };
        const matched = applyFilters(target);
        const ts = new Date().toISOString();
        const updated = matched.map((row) => {
          Object.assign(row, state.payload, { updated_at: ts });
          return enrichRow(table, row, state.selectCols);
        });
        if (state.singleMode === 'single') {
          if (!updated.length) return { data: null, error: { code: 'PGRST116', message: 'No rows updated' } };
          return { data: updated[0], error: null };
        }
        if (state.singleMode === 'maybeSingle') return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      if (state.action === 'delete') {
        const target = db[table];
        if (!target) return { data: null, error: { message: `Table ${table} not found` } };
        const toDelete = new Set(applyFilters(target));
        const kept = target.filter((row) => !toDelete.has(row));
        db[table] = kept;
        return { data: Array.from(toDelete), error: null };
      }

      // SELECT
      let rows = getTableRows(table).map((r) => enrichRow(table, r, state.selectCols));
      rows = applyFilters(rows);
      const totalCount = rows.length;

      if (state.orders.length > 0) {
        rows = rows.slice().sort((a, b) => {
          for (const { col, ascending } of state.orders) {
            const va = a[col];
            const vb = b[col];
            if (va === vb) continue;
            if (va === null || va === undefined) return 1;
            if (vb === null || vb === undefined) return -1;
            const cmp = typeof va === 'number' && typeof vb === 'number'
              ? va - vb
              : typeof va === 'boolean' && typeof vb === 'boolean'
                ? Number(va) - Number(vb)
                : String(va).localeCompare(String(vb));
            if (cmp !== 0) return ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      if (state.rangeBounds) {
        const [from, to] = state.rangeBounds;
        rows = rows.slice(from, to + 1);
      } else if (state.limitCount !== null) {
        rows = rows.slice(0, state.limitCount);
      }

      const count = state.selectOpts?.count === 'exact' ? totalCount : null;
      if (state.selectOpts?.head) {
        return { data: null, error: null, count };
      }
      if (state.singleMode === 'single') {
        if (!rows.length) return { data: null, error: { code: 'PGRST116', message: 'Row not found' }, count };
        return { data: rows[0], error: null, count };
      }
      if (state.singleMode === 'maybeSingle') {
        return { data: rows[0] || null, error: null, count };
      }
      return { data: rows, error: null, count };
    };

    const builder = {
      select(cols = '*', opts = {}) {
        if (state.action === 'select') {
          state.selectCols = cols;
          state.selectOpts = opts || {};
        } else {
          state.selectCols = cols;
        }
        return builder;
      },
      insert(payload) {
        state.action = 'insert';
        state.payload = payload;
        return builder;
      },
      update(payload) {
        state.action = 'update';
        state.payload = payload;
        return builder;
      },
      delete() {
        state.action = 'delete';
        return builder;
      },
      eq(col, val) {
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col, val) {
        state.filters.push((r) => r[col] !== val);
        return builder;
      },
      gte(col, val) {
        state.filters.push((r) => r[col] !== null && r[col] !== undefined && r[col] >= val);
        return builder;
      },
      lte(col, val) {
        state.filters.push((r) => r[col] !== null && r[col] !== undefined && r[col] <= val);
        return builder;
      },
      gt(col, val) {
        state.filters.push((r) => r[col] !== null && r[col] !== undefined && r[col] > val);
        return builder;
      },
      lt(col, val) {
        state.filters.push((r) => r[col] !== null && r[col] !== undefined && r[col] < val);
        return builder;
      },
      in(col, list) {
        const set = new Set(list || []);
        state.filters.push((r) => set.has(r[col]));
        return builder;
      },
      is(col, val) {
        state.filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      like(col, pattern) {
        state.filters.push((r) => matchLike(r[col], pattern, false));
        return builder;
      },
      ilike(col, pattern) {
        state.filters.push((r) => matchLike(r[col], pattern, true));
        return builder;
      },
      contains(col, values) {
        const arr = Array.isArray(values) ? values : [values];
        state.filters.push((r) => Array.isArray(r[col]) && arr.every((v) => r[col].includes(v)));
        return builder;
      },
      not(col, op, val) {
        if (op === 'in') {
          const excluded = new Set(parseNotInList(val));
          state.filters.push((r) => !excluded.has(r[col]));
        } else if (op === 'eq') {
          state.filters.push((r) => r[col] !== val);
        } else if (op === 'is' && val === null) {
          state.filters.push((r) => r[col] !== null && r[col] !== undefined);
        }
        return builder;
      },
      or(clause) {
        const parts = parseOrClause(clause);
        state.filters.push((r) => parts.some((expr) => evalOrCondition(r, expr)));
        return builder;
      },
      order(col, opts = {}) {
        state.orders.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      limit(n) {
        state.limitCount = Number(n);
        return builder;
      },
      range(from, to) {
        state.rangeBounds = [Number(from), Number(to)];
        return builder;
      },
      single() {
        state.singleMode = 'single';
        return builder;
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return builder;
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
      catch(reject) {
        return execute().catch(reject);
      },
      finally(cb) {
        return execute().finally(cb);
      },
    };

    return builder;
  };

  const rpc = async (name, params = {}) => {
    const uid = currentSession?.user?.id || null;

    switch (name) {
      case 'is_admin': {
        const p = uid ? getProfileById(uid) : null;
        return { data: !!p?.is_admin, error: null };
      }
      case 'get_discovery_rail': {
        const { p_rail = 'latest', p_user_id = null, p_limit = 12, p_exclude_ids = [] } = params;
        const excluded = new Set(p_exclude_ids || []);
        let list = buildWorksView().filter((w) => w.visibility === 'public' && !excluded.has(w.id));
        if (p_rail === 'featured') {
          list = list.filter((w) => w.featured);
        } else if (p_rail === 'rising') {
          list.sort((a, b) => (b.like_count + b.comment_count * 2) - (a.like_count + a.comment_count * 2));
        } else if (p_rail === 'underrated') {
          list = list.filter((w) => w.like_count <= 2).sort((a, b) => b.favorite_count - a.favorite_count);
        } else if (p_rail === 'growing') {
          list = list.filter((w) => w.status === 'ongoing');
        } else if (p_rail === 'zero_comment') {
          list = list.filter((w) => w.comment_count === 0);
        } else if (p_rail === 'following' && p_user_id) {
          const ids = new Set(db.follows.filter((f) => f.follower_id === p_user_id).map((f) => f.following_id));
          list = list.filter((w) => ids.has(w.user_id));
        } else if (p_rail === 'favorites' && p_user_id) {
          const ids = new Set(db.favorites.filter((f) => f.user_id === p_user_id).map((f) => f.work_id));
          list = list.filter((w) => ids.has(w.id));
        } else {
          list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        }
        return { data: list.slice(0, p_limit), error: null };
      }
      case 'get_random_work': {
        const minLikes = Number(params.p_min_likes ?? 0);
        const pool = buildWorksView().filter((w) => w.visibility === 'public' && w.like_count >= minLikes);
        const pick = pool.length ? [pool[Math.floor(Math.random() * pool.length)]] : [];
        return { data: pick, error: null };
      }
      case 'set_featured': {
        const work = db.works.find((w) => w.id === params.p_work_id);
        if (!work) return { data: null, error: { message: '作品不存在' } };
        work.featured = !!params.p_featured;
        return { data: true, error: null };
      }
      case 'rpc_delete_website': {
        db.works = db.works.filter((w) => w.id !== params.website_id);
        return { data: true, error: null };
      }
      case 'rpc_unlike': {
        if (!uid) return { data: null, error: { message: '请先登录' } };
        db.website_likes = db.website_likes.filter(
          (l) => !(l.website_id === params.target_website_id && l.user_id === uid)
        );
        return { data: true, error: null };
      }
      case 'get_work_favorite_count': {
        const cnt = db.favorites.filter((f) => f.work_id === params.p_work_id).length;
        return { data: cnt, error: null };
      }
      case 'rpc_unfavorite': {
        if (!uid) return { data: null, error: { message: '请先登录' } };
        db.favorites = db.favorites.filter(
          (f) => !(f.work_id === params.target_work_id && f.user_id === uid)
        );
        return { data: true, error: null };
      }
      case 'rpc_delete_group': {
        db.groups = db.groups.filter((g) => g.id !== params.target_group_id);
        db.works.forEach((w) => {
          if (w.group_id === params.target_group_id) w.group_id = null;
        });
        return { data: true, error: null };
      }
      case 'rpc_increment_view': {
        const work = db.works.find((w) => w.id === params.p_work_id);
        if (!work) return { data: null, error: null };
        work.view_count = (work.view_count || 0) + 1;
        return { data: work.view_count, error: null };
      }
      case 'rpc_delete_comment': {
        db.comments = db.comments.filter(
          (c) => c.id !== params.comment_id && c.parent_id !== params.comment_id
        );
        return { data: true, error: null };
      }
      case 'rpc_delete_idea_comment': {
        db.idea_comments = db.idea_comments.filter(
          (c) => c.id !== params.comment_id && c.parent_id !== params.comment_id
        );
        return { data: true, error: null };
      }
      case 'merge_ideas': {
        const sources = new Set(params.p_source_ids || []);
        db.ideas.forEach((idea) => {
          if (sources.has(idea.id)) idea.status = 'closed';
        });
        return { data: true, error: null };
      }
      case 'bind_contact': {
        const p = uid ? getProfileById(uid) : null;
        if (!p) return { data: null, error: { message: '请先登录' } };
        if (params.p_email !== undefined) p.email = params.p_email;
        if (params.p_phone !== undefined) p.phone = params.p_phone;
        return { data: p, error: null };
      }
      case 'get_my_recovery_contact_status': {
        const p = uid ? getProfileById(uid) : null;
        return {
          data: {
            has_email: !!p?.email,
            has_phone: !!p?.phone,
            masked_email: p?.email ? p.email.replace(/(.).+(@.+)/, '$1***$2') : null,
            masked_phone: p?.phone ? p.phone.replace(/(\d{3})\d+(\d{4})/, '$1****$2') : null,
          },
          error: null,
        };
      }
      case 'get_creator_stats': {
        const targetId = params.p_user_id;
        const userWorks = db.works.filter((w) => w.user_id === targetId && w.visibility === 'public');
        const workIds = new Set(userWorks.map((w) => w.id));
        return {
          data: {
            work_count: userWorks.length,
            like_count: db.website_likes.filter((l) => workIds.has(l.website_id)).length,
            favorite_count: db.favorites.filter((f) => workIds.has(f.work_id)).length,
            comment_count: db.comments.filter((c) => workIds.has(c.website_id)).length,
          },
          error: null,
        };
      }
      case 'get_commenter_reputation': {
        const targetId = params.p_user_id;
        const userComments = db.comments.filter((c) => c.user_id === targetId);
        const ids = new Set(userComments.map((c) => c.id));
        const fb = db.comment_feedback.filter((f) => ids.has(f.comment_id));
        return {
          data: {
            adopted_count: userComments.filter((c) => c.adopted).length,
            helpful: fb.filter((f) => f.feedback_type === 'helpful').length,
            insightful: fb.filter((f) => f.feedback_type === 'insightful').length,
            professional: fb.filter((f) => f.feedback_type === 'professional').length,
            friendly: fb.filter((f) => f.feedback_type === 'friendly').length,
          },
          error: null,
        };
      }
      case 'append_adopted_comment': {
        const rev = db.work_revisions.find((r) => r.id === params.p_revision_id);
        if (rev) {
          rev.adopted_comment_ids = Array.from(new Set([...(rev.adopted_comment_ids || []), params.p_comment_id]));
        }
        return { data: true, error: null };
      }
      case 'get_yili_samples': {
        return { data: [], error: null };
      }
      // #237-05：共同维护与交接，规则与 20261205000100_work_maintainers.sql 一致
      case 'can_maintain_work':
      case 'get_work_maintainers':
      case 'invite_work_maintainer':
      case 'request_work_transfer':
      case 'respond_work_request':
      case 'withdraw_work_request':
      case 'remove_work_maintainer':
      case 'list_work_requests':
      case 'list_my_maintained_works':
      case 'search_profiles_for_work':
      case 'request_work_claim':
      case 'respond_work_claim':
      case 'decide_work_claim':
      case 'list_work_claims': {
        const ctx = {
          uid,
          isAnonymous: !!currentSession?.user?.is_anonymous,
          isAdmin: !!(uid && getProfileById(uid)?.is_admin),
        };
        try {
          const L = maintainersLogic;
          const handlers = {
            can_maintain_work: () => L.canMaintainWorkMem(db, ctx, params.p_work_id),
            get_work_maintainers: () => L.getMaintainers(db, params.p_work_id),
            invite_work_maintainer: () => L.inviteMaintainer(db, ctx, params.p_work_id, params.p_user_id),
            request_work_transfer: () => L.requestTransfer(db, ctx, params.p_work_id, params.p_user_id),
            respond_work_request: () => L.respondRequest(db, ctx, params.p_request_id, params.p_accept),
            withdraw_work_request: () => L.withdrawRequest(db, ctx, params.p_request_id),
            remove_work_maintainer: () => L.removeMaintainer(db, ctx, params.p_work_id, params.p_user_id),
            list_work_requests: () => L.listRequests(db, ctx, params.p_work_id || null),
            list_my_maintained_works: () => L.listMaintainedWorks(db, ctx),
            search_profiles_for_work: () => L.searchProfiles(db, ctx, params.p_query),
            request_work_claim: () => L.requestClaim(db, ctx, params.p_work_id, params.p_evidence),
            respond_work_claim: () => L.respondClaim(db, ctx, params.p_request_id, params.p_agree),
            decide_work_claim: () => L.decideClaim(db, ctx, params.p_request_id, params.p_decision, params.p_note, params.p_keep_original),
            list_work_claims: () => L.listClaims(db, ctx, { admin: !!params.p_admin, workId: params.p_work_id || null }),
          };
          return { data: handlers[name]() ?? null, error: null };
        } catch (e) {
          return { data: null, error: { message: e.message } };
        }
      }
      default:
        return { data: null, error: null };
    }
  };

  const auth = {
    async getSession() {
      return { data: { session: currentSession }, error: null };
    },
    async getUser() {
      return { data: { user: currentSession?.user || null }, error: null };
    },
    async signInAnonymously() {
      const anonUser = {
        id: 'anon-guest',
        email: null,
        is_anonymous: true,
        app_metadata: { provider: 'anonymous' },
        user_metadata: {},
      };
      currentSession = makeSession(anonUser);
      emitAuth('SIGNED_IN', currentSession);
      return { data: { user: anonUser, session: currentSession }, error: null };
    },
    async signUp({ email, password }) {
      const key = String(email || '').trim().toLowerCase();
      if (!key || !password) {
        return { data: null, error: { message: '请输入用户名和密码' } };
      }
      if (credentials.has(key)) {
        return { data: null, error: { message: 'User already registered' } };
      }
      const userId = nextId('user');
      const username = key.replace(/@nav\.local$/, '') || '新用户';
      const ts = new Date().toISOString();
      db.profiles.push({
        id: userId,
        username,
        avatar_url: null,
        bio: '',
        cover_url: null,
        expertise: [],
        tools: [],
        style_tags: [],
        current_project: '',
        creation_progress: '',
        collab_status: 'closed',
        commission_status: 'closed',
        services: [],
        website_link: '',
        socials: [],
        accent_color: null,
        bg_color: null,
        is_admin: false,
        email: null,
        phone: null,
        created_at: ts,
        updated_at: ts,
      });
      credentials.set(key, { password, userId });
      const user = {
        id: userId,
        email: key,
        is_anonymous: false,
        app_metadata: { provider: 'email' },
        user_metadata: { username },
      };
      currentSession = makeSession(user);
      emitAuth('SIGNED_IN', currentSession);
      return { data: { user, session: currentSession }, error: null };
    },
    async signInWithPassword({ email, password }) {
      const key = String(email || '').trim().toLowerCase();
      const rec = credentials.get(key);
      if (!rec || rec.password !== password) {
        return { data: null, error: { message: 'Invalid login credentials' } };
      }
      const profile = getProfileById(rec.userId);
      const user = {
        id: rec.userId,
        email: key,
        is_anonymous: false,
        app_metadata: { provider: 'email' },
        user_metadata: { username: profile?.username || key.split('@')[0] },
      };
      currentSession = makeSession(user);
      emitAuth('SIGNED_IN', currentSession);
      return { data: { user, session: currentSession }, error: null };
    },
    async signOut() {
      currentSession = null;
      emitAuth('SIGNED_OUT', null);
      return { error: null };
    },
    async verifyOtp() {
      return { data: null, error: { status: 503, message: '本地预览模式暂不支持短信或邮箱验证码' } };
    },
    onAuthStateChange(cb) {
      authListeners.add(cb);
      return {
        data: {
          subscription: {
            unsubscribe() {
              authListeners.delete(cb);
            },
          },
        },
      };
    },
  };

  const storage = {
    from(bucket) {
      return {
        async upload(path, file) {
          const key = `${bucket}/${path}`;
          storageFiles.set(key, { id: nextId('file'), name: path, file });
          return { data: { path }, error: null };
        },
        async list(prefix = '') {
          const base = `${bucket}/${prefix ? `${prefix}/` : ''}`;
          const items = [];
          for (const [key, val] of storageFiles.entries()) {
            if (key.startsWith(base)) {
              items.push({ id: val.id, name: key.slice(base.length) });
            }
          }
          return { data: items, error: null };
        },
        async remove(paths = []) {
          for (const p of paths) storageFiles.delete(`${bucket}/${p}`);
          return { data: [], error: null };
        },
        getPublicUrl(path) {
          return { data: { publicUrl: `/mock-storage/${bucket}/${path}` } };
        },
      };
    },
  };

  return {
    supabaseUrl: 'http://localhost:3000',
    from: makeQueryBuilder,
    rpc,
    auth,
    storage,
    __isMock: true,
  };
}
