import { moderatePublication, riskReviewPrefix } from "./moderate.js";

export function createPublicationScreen(recommendReview) {
  return async function screenPublication({title,body,metadata=[]}) {
    const local = moderatePublication(title,body,...metadata);
    if (local.decision !== "allow" || !recommendReview) return local;
    try {
      if (await recommendReview({title,body}) === true) {
        return {decision:"review",priority:false,reason:riskReviewPrefix+"补充评估建议人工复核"};
      }
    } catch {
      // 补充评估失败时仍使用本地规则的结果。
    }
    return local;
  };
}

export const screenPublication = createPublicationScreen();
