import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const hex = text => createHash('sha256').update(text).digest('hex');
const encode = text => encodeURIComponent(text).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// Standard Webhooks：校验原始字节、时间和 ID。绝不在校验前解析或转发验证码。
export function verifyAuthWebhook(raw, headers, secret, time = Date.now()) {
  const id = headers.get('webhook-id');
  const stamp = headers.get('webhook-timestamp');
  const sig = headers.get('webhook-signature') || '';
  if (!id || id.length > 96 || !/^\d{10,12}$/.test(stamp || '') || Math.abs(time / 1000 - Number(stamp)) > 300) return false;
  if (!secret?.startsWith('v1,whsec_')) return false;
  const key = Buffer.from(secret.slice('v1,whsec_'.length), 'base64');
  if (key.length < 24) return false;
  const want = createHmac('sha256', key).update(id + '.' + stamp + '.').update(raw).digest();
  return sig.split(/\s+/).some(version => {
    if (!version.startsWith('v1,')) return false;
    const got = Buffer.from(version.slice(3), 'base64');
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

export const deliveryConfigured = (env, channel) => channel === 'email'
  ? Boolean(env.ALIYUN_ACCESS_KEY_ID && env.ALIYUN_ACCESS_KEY_SECRET && env.EMAIL_FROM)
  : channel === 'phone' && Boolean(env.ALIYUN_SMS_ACCESS_KEY_ID && env.ALIYUN_SMS_ACCESS_KEY_SECRET
    && env.ALIYUN_SMS_SIGN_NAME && /^SMS_\d+$/.test(env.ALIYUN_SMS_TEMPLATE_CODE || ''));

export function aliyunRequest({ host, action, version, key, secret, fields, now = new Date(), nonce = randomUUID() }) {
  const body = Object.keys(fields).sort().map(k => encode(k) + '=' + encode(String(fields[k]))).join('&');
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    'host': host, 'x-acs-action': action, 'x-acs-version': version,
    'x-acs-content-sha256': hex(body), 'x-acs-date': now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'x-acs-signature-nonce': nonce,
  };
  const keys = Object.keys(headers).sort();
  const signed = keys.join(';');
  const canonical = ['POST', '/', '', keys.map(k => k + ':' + headers[k] + '\n').join(''), signed, hex(body)].join('\n');
  const algorithm = 'ACS3-HMAC-SHA256';
  const proof = createHmac('sha256', secret).update(algorithm + '\n' + hex(canonical)).digest('hex');
  headers.Authorization = algorithm + ' Credential=' + key + ',SignedHeaders=' + signed + ',Signature=' + proof;
  // Host 由 HTTPS 地址设置，不手动覆盖。
  delete headers.host;
  return ['https://' + host + '/', {method:'POST', headers, body}];
}

export async function deliverAccountCode(env, channel, contact, code, binding, fetcher = fetch) {
  if (!deliveryConfigured(env, channel)) throw new Error('发送通道未配置');
  const region = env.ALIYUN_REGION_ID || 'cn-hangzhou';
  if (!/^[a-z0-9-]+$/.test(region)) throw new Error('发信地区设置无效');
  const request = channel === 'phone'
    ? aliyunRequest({
      host:'dysmsapi.aliyuncs.com', action:'SendSms', version:'2017-05-25',
      key:env.ALIYUN_SMS_ACCESS_KEY_ID, secret:env.ALIYUN_SMS_ACCESS_KEY_SECRET,
      fields:{PhoneNumbers:contact.slice(3), SignName:env.ALIYUN_SMS_SIGN_NAME,
        TemplateCode:env.ALIYUN_SMS_TEMPLATE_CODE, TemplateParam:JSON.stringify({code})},
    })
    : aliyunRequest({
      host:region === 'cn-hangzhou' ? 'dm.aliyuncs.com' : 'dm.' + region + '.aliyuncs.com',
      action:'SingleSendMail', version:'2015-11-23', key:env.ALIYUN_ACCESS_KEY_ID, secret:env.ALIYUN_ACCESS_KEY_SECRET,
      fields:{RegionId:region, AccountName:env.EMAIL_FROM, FromAlias:env.EMAIL_FROM_NAME || '依门',
        ToAddress:contact, AddressType:'1', ReplyToAddress:'false',
        Subject:binding ? '依门｜验证联系方式' : '依门｜登录验证码',
        TextBody:'您的依门验证码是：' + code + '\n10 分钟内有效，请勿转发给他人。'},
    });
  const response = await fetcher(request[0], {...request[1], redirect:'error', signal:AbortSignal.timeout(4000)});
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || (channel === 'phone' ? result.Code !== 'OK' : (result.Code && result.Code !== 'OK'))) {
    // 不转发服务商原始响应。响应中可能含收件人、签名或请求参数。
    throw new Error('验证码未送达发送服务');
  }
}
