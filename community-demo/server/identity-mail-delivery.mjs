import { aliyunRequest, deliveryConfigured } from "../../workers/lib/account-delivery.mjs";

const templates = {
  pending:["依门｜有身份申请待审核","登录审核台查看待核验的依门身份申请。","review"],
  changes:["依门｜身份申请需要补交","登录依门账号查看补交说明。","join"],
  approved:["依门｜身份申请已通过","登录依门账号查看结果并接受站内邀请。","join"],
};

export function identityMailSender(env, fetcher=fetch) {
  const base=new URL(env.COMMUNITY_NOTIFICATION_URL);
  const region=env.ALIYUN_REGION_ID || "cn-hangzhou";
  if (!deliveryConfigured(env,"email") || base.protocol!=="https:" || base.username || base.password
      || base.search || base.hash || !/^[a-z0-9-]+$/.test(region)) throw new Error("邮件发送配置无效。");
  if (!base.pathname.endsWith("/")) base.pathname+="/";
  return async (delivery,email)=>{
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) return "skipped";
    const [subject,message,path]=templates[delivery.kind];
    const links=(delivery.kind==="pending" ? delivery.applications : [null]).map(id=>{
      const target=new URL(path,base);
      if (id) target.searchParams.set("identity",id);
      return target.href;
    });
    const body=links.length>1 ? `有 ${links.length} 份身份申请待审核。\n\n`+links.join("\n") : message+"\n\n"+links[0];
    const [url,request]=aliyunRequest({
      host:region==="cn-hangzhou" ? "dm.aliyuncs.com" : "dm."+region+".aliyuncs.com",
      action:"SingleSendMail",version:"2015-11-23",key:env.ALIYUN_ACCESS_KEY_ID,secret:env.ALIYUN_ACCESS_KEY_SECRET,
      fields:{RegionId:region,AccountName:env.EMAIL_FROM,FromAlias:env.EMAIL_FROM_NAME || "依门",
        ToAddress:email,AddressType:"1",ReplyToAddress:"false",Subject:subject,TextBody:body},
    });
    const response=await fetcher(url,{...request,redirect:"error",signal:AbortSignal.timeout(4000)});
    const payload=await response.json().catch(()=>null);
    if (response.ok && payload?.RequestId && (!payload.Code || payload.Code==="OK")) return "submitted";
    if (response.status>=400 && response.status<500 && response.status!==408 && payload?.Code) return "failed";
    return "unknown";
  };
}
