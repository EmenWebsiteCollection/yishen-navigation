export const uidLimit = 9_999_999;
export const joinCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function formatUid(uid) {
  return String(uid).padStart(7,"0");
}

export function formatJoinCode(code) {
  return [code.slice(0,4),code.slice(4,8),code.slice(8,12)].join("-");
}

export function invitationTarget(input) {
  const value = input.trim().toUpperCase();
  if (/^[0-9A-F]{64}$/.test(value)) return {owner:value.toLowerCase()};
  if (/^\d{1,7}$/.test(value) && Number(value)>0) return {uid:Number(value)};
  const code = value.replace(/[\s-]/g,"");
  if (code.length === 12 && [...code].every(char => joinCodeAlphabet.includes(char))) return {joinCode:code};
  return null;
}
