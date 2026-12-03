export const uidLimit = 9_999_999;
export const joinCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const joinCodeLength = 8;

export function formatUid(uid) {
  return String(uid).padStart(7,"0");
}

export function formatJoinCode(code) {
  return code.match(/.{1,4}/g)?.join("-") ?? "";
}

export function invitationTarget(input) {
  const value = input.trim().toUpperCase();
  if (/^[0-9A-F]{64}$/.test(value)) return {owner:value.toLowerCase()};
  if (/^\d{1,7}$/.test(value) && Number(value)>0) return {uid:Number(value)};
  const code = value.replace(/[\s-]/g,"");
  if ([joinCodeLength,12].includes(code.length) && [...code].every(char => joinCodeAlphabet.includes(char))) return {joinCode:code};
  return null;
}
