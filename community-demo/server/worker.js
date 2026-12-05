import {serve} from "./serve.js";

// 正式部署入口：只分发不带预览身份的请求，平台注入的身份走 COMMUNITY_AUTH 配置的会话核验。
// 本机预览所需的 fetchLocalPreview 单独放在 dev/preview-worker.js，不进入这个产物。
export default {fetch:(request,env)=>serve(request,env)};
