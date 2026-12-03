import patterns from "./rule-patterns.json" with { type: "json" };

const expression = key => new RegExp(patterns[key], "i");
const compile = entries => entries.map(([pattern, reason]) => [new RegExp(pattern, "i"), reason]);
const rules = compile(patterns.RULES);
const termWindow = 14;
export const riskReviewPrefix = "风险待复核 · ";
export const priorityReviewPrefix = "优先复核 · ";
const idNumber = expression("ID_NUMBER"), phone = expression("PHONE_DISCLOSURE");
const admissionSale = expression("ADMISSION_SALE"), privateMedia = expression("PRIVATE_MEDIA_LINK");
const attribution = expression("ATTRIBUTION"), help = expression("HELP");
const contact = expression("CONTACT_IN_QUOTE"), invite = expression("DIRECT_INVITE");
const allegation = expression("ALLEGATION"), fakeNotice = expression("FAKE_NOTICE");
const quotation = new RegExp(patterns.QUOTATION, "g");
const compact = text => text.replace(/[^\p{L}\p{N}]/gu, "");
const revise = reason => ({decision: "revise", reason});
const sentences = text => text.split(/[。.!?;\n]+/);
const askingForHelp = texts => texts.some(text => help.test(text.replace(quotation," ")));
const attributedQuote = (source,index) => attribution.test(source.slice(Math.max(0,index-28),index));

function directMessage(text) {
  for (const sentence of text.split(/[。!?;\n]+/)) {
    const value = compact(sentence);
    const hit = rules.find(([pattern]) => pattern.test(value));
    if (hit) return hit[1];
    if (admissionSale.test(value)) return "请移除有偿出售或锁定升学名额的招揽。";
  }
  return "";
}

export function moderate(...fields) {
  const texts = fields.map(text => text.normalize("NFKC"));
  for (const field of texts) {
    const value = compact(field);
    if (idNumber.test(value) || phone.test(value)) return revise("请先遮盖证件号码或手机号码，再提交。");
    if (privateMedia.test(field)) return revise("请移除可以访问私密影像的链接，再发布求助或投诉。");
  }
  const seekingHelp = askingForHelp(texts);
  for (let text of texts) {
    let quoted = false, activeContact = false;
    if (seekingHelp) text = text.replace(quotation, (...args) => {
      const match = args[0], index = args.at(-2), source = args.at(-1);
      if (!attributedQuote(source,index)) return match;
      quoted = true;
      if (contact.test(match) && directMessage(match)) activeContact = true;
      return " ";
    });
    if (activeContact) return revise("请先遮盖引文中的联系账号或招揽入口，再发布。");
    if (quoted && invite.test(text)) return revise("请移除面向读者的招揽，保留脱敏后的求助内容。");
    const reason = directMessage(text);
    if (reason) return revise(reason);
  }
  if (texts.some(text => allegation.test(text))) return revise("请隐去可识别个人的信息，再描述经过或发起求助。");
  if (texts.some(text => fakeNotice.test(text))) return revise("请以个人名义讨论通知，并引用可核对的校方出处。");
  return {decision:"allow", reason:""};
}

export function createPublicationModerator(entries) {
  const reviewRules = entries.map(({name,groups}) => ({name,groups:groups.map(group=>new Set(group))}));
  const phrases = [...new Set(entries.flatMap(rule=>rule.groups.flat()))].sort((a,b)=>b.length-a.length)
    .map(phrase=>phrase.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  const wordPattern = new RegExp([...phrases,"\\p{N}+","\\p{L}"].join("|"),"gu");

  return function moderatePublication(title,body,...metadata) {
    const preflight = moderate(title,body,...metadata);
    if (preflight.decision === "revise") return preflight;
    const text = [title,body].map(field => field.normalize("NFKC"));
    const seekingHelp = askingForHelp(text);
    const segments = text.flatMap(field => {
      const ownWords = seekingHelp ? field.replace(quotation,(match,...groups) => {
        const [index,source] = groups.slice(-2);
        return attributedQuote(source,index) ? "。" : match;
      }) : field;
      return sentences(ownWords).map(sentence=>compact(sentence).match(wordPattern) ?? []);
    });
    const categories = reviewRules.filter(({groups})=>segments.some(tokens=>tokens.some((token,index)=>{
      if (!groups.some(group=>group.has(token))) return false;
      const nearby = tokens.slice(index,index+termWindow);
      return groups.every(group=>nearby.some(word=>group.has(word)));
    }))).map(({name})=>name);
    if (!categories.length) return preflight;
    const priority = categories.length > 1;
    return {decision:"review",priority,reason:(priority ? priorityReviewPrefix : riskReviewPrefix) + categories.join("、")};
  };
}

export const moderatePublication = createPublicationModerator(patterns.REVIEW_RULES);
