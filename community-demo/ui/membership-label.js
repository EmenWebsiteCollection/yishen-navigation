// #304 资格状态文案：纯展示逻辑，单独成模块便于测试（不依赖 React）。
// 输入为服务端 /api/community 返回的 `membership`：{state, expiresAt?, daysLeft?}。
export function expiryLabel(value) {
  const date = new Date(Number(value));
  return Number.isFinite(date.getTime()) ? `${date.getMonth() + 1} 月 ${date.getDate()} 日` : "";
}

export function membershipLabel(membership) {
  if (!membership) return "已加入试点";
  if (membership.state === "active") return `资格到期 ${expiryLabel(membership.expiresAt)}（剩 ${membership.daysLeft} 天）`;
  if (membership.state === "mentor") return "长期有效";
  if (membership.state === "expired") return `资格已于 ${expiryLabel(membership.expiresAt)} 到期`;
  if (membership.state === "suspended") return "资格已停用";
  return "已加入试点";
}
