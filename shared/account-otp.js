// 两站共用的输入规则。真正的权限和发码限制仍由服务端校验。
export const otpChannels = { phone: '手机号', email: '邮箱' };
export const otpSent = '如果可以发送，验证码会很快到达。邮件也请查看垃圾箱。';
export const otpInvalid = '验证码不正确或已过期，请检查后重试。';
export const otpUnavailable = '验证码服务暂时不可用，请稍后再试，或换一种已绑定的方式。';

export function normalizeOtpContact(channel, raw) {
  if (typeof raw !== 'string' || raw.length > 254) return '';
  if (channel === 'phone') {
    const phone = raw.trim().replace(/[\s-]/g, '').replace(/^(?:\+86|86)(?=1\d{10}$)/, '');
    return /^1[3-9]\d{9}$/.test(phone) ? '+86' + phone : '';
  }
  if (channel !== 'email') return '';
  const email = raw.trim().toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
    && !email.endsWith('.local') ? email : '';
}

// 主站「账号安全」与社区活动发布共用的手机核验判据：auth.users 里该通道的联系方式
// 规范化后非空，且对应通道的 confirmed_at 已写入。绑定接口写的是 phone + phone_confirm，
// Supabase 会同时置上 phone_confirmed_at；旧账号与切站时间等额外判断仍留在主站服务端。
export function confirmedOtpContact(user, channel) {
  const contact = normalizeOtpContact(channel, user?.[channel]);
  if (!contact || !user?.[channel + '_confirmed_at']) return '';
  return contact;
}

export function maskOtpContact(channel, raw) {
  const contact = normalizeOtpContact(channel, raw);
  if (!contact) return '';
  if (channel === 'phone') return contact.slice(0, 5) + '••••' + contact.slice(-4);
  const [name, domain] = contact.split('@');
  return name[0] + '•••@' + domain;
}

export const isOtpCode = value => typeof value === 'string' && /^\d{6}$/.test(value);
export const legacyLoginEmail = value => {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && !name.includes('@') ? name + '@nav.local' : name;
};
