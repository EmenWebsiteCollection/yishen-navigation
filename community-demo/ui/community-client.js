export const demo = __YIMEN_PUBLIC_PREVIEW__ ? await import("../dev/public-preview.js") : null;

export async function request(path, fields, signal) {
  const image = fields instanceof Blob;
  const form = fields instanceof FormData;
  const options = fields === undefined ? {cache:"no-store"} : {
    method:"POST", headers:form ? undefined : {"Content-Type":image ? fields.type : "application/json"},
    body:form || image ? fields : JSON.stringify(fields),
  };
  let response;
  try {
    response = await (demo?.fetchPreview ?? fetch)(path, {...options,signal});
  } catch (error) {
    // 调用方主动取消不算失败，交给原来的 aborted 判断。
    if (signal?.aborted) throw error;
    throw Object.assign(new Error("网络暂时不可用，请检查网络后重试。"), {network:true, cause:error});
  }
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw Object.assign(new Error("服务返回内容无法解析，请重试。"), {status:response.status, malformed:true});
  }
  if (!response.ok) throw Object.assign(new Error(data.error || "暂时无法完成，请重试。"), {status:response.status});
  return data;
}
