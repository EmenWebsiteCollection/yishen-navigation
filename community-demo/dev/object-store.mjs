export function createObjectStore() {
  const files = new Map();
  return {
    put(key,bytes) { files.set(key,bytes.slice()); },
    get(key) {
      const bytes = files.get(key);
      return bytes ? {body:bytes.slice()} : null;
    },
    delete(key) { files.delete(key); },
  };
}
