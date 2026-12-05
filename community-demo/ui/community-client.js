export const demo = __YIMEN_PUBLIC_PREVIEW__ ? await import("../dev/public-preview.js") : null;

export async function request(path, fields, signal) {
  const image = fields instanceof Blob;
  const form = fields instanceof FormData;
  const options = fields === undefined ? {cache:"no-store"} : {
    method:"POST", headers:form ? undefined : {"Content-Type":image ? fields.type : "application/json"},
    body:form || image ? fields : JSON.stringify(fields),
  };
  const response = await (demo?.fetchPreview ?? fetch)(path, {...options,signal});
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "暂时无法完成，请重试。"), {status:response.status});
  return data;
}
