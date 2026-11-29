import patterns from "./rule-patterns.json" with { type: "json" };

const expression = key => new RegExp(patterns[key], "i");
const rules = patterns.RULES.map(([pattern, reason]) => [new RegExp(pattern, "i"), reason]);
const idNumber = expression("ID_NUMBER"), phone = expression("PHONE_DISCLOSURE");
const admissionSale = expression("ADMISSION_SALE"), privateMedia = expression("PRIVATE_MEDIA_LINK");
const attribution = expression("ATTRIBUTION"), help = expression("HELP");
const contact = expression("CONTACT_IN_QUOTE"), invite = expression("DIRECT_INVITE");
const allegation = expression("ALLEGATION"), fakeNotice = expression("FAKE_NOTICE");
const quotation = new RegExp(patterns.QUOTATION, "g");
const compact = text => text.replace(/[^\p{L}\p{N}]/gu, "");
const revise = reason => ({decision: "revise", reason});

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
    if (idNumber.test(value) || phone.test(value)) return revise("请先遮盖证件号码或他人的私人电话号码，再发布。");
    if (privateMedia.test(field)) return revise("请移除可以访问私密影像的链接，再发布求助或投诉。");
  }
  const seekingHelp = texts.some(text => help.test(text.replace(quotation, " ")));
  for (let text of texts) {
    let quoted = false, activeContact = false;
    if (seekingHelp) text = text.replace(quotation, (...args) => {
      const match = args[0], index = args.at(-2), source = args.at(-1);
      if (!attribution.test(source.slice(Math.max(0, index - 28), index))) return match;
      quoted = true;
      if (contact.test(match) && directMessage(match)) activeContact = true;
      return " ";
    });
    if (activeContact) return revise("请先遮盖引文中的联系账号或招揽入口，再发布。");
    if (quoted && invite.test(text)) return revise("请移除面向读者的招揽，保留脱敏后的求助内容。");
    const reason = directMessage(text);
    if (reason) return revise(reason);
  }
  if (texts.some(text => allegation.test(text))) return {decision:"review", reason:"涉及可识别个人的严重指控，需要核对上下文后决定公开范围。"};
  if (texts.some(text => fakeNotice.test(text))) return {decision:"review", reason:"涉及以校方名义制作通知，需要核对发布来源。"};
  return {decision:"allow", reason:""};
}
