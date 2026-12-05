// 面向成员的失败提示（#307）。
// 约定：服务端返回的业务提示照常显示；网络失败给可操作提示；
// 其余（程序异常、响应解析失败等）一律给通用提示，细节只写控制台。
const genericMessage = "操作没有成功，内容已保留，请稍后重试。";
const networkMessage = "网络暂时不可用，内容已保留，请检查网络后重试。";

export function errorMessage(cause) {
  const status = cause?.status;
  // request() 对非 2xx 响应抛出的业务错误：保留服务端文案。
  if (status && typeof cause?.message === "string") return cause.message;
  if (cause?.network) return networkMessage;
  if (typeof console !== "undefined" && typeof console.error === "function") {
    console.error("社区操作失败：", cause);
  }
  return genericMessage;
}
