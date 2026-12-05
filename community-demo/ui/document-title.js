// 社区页面标题（#309）：帖子、圈子、搜索、个人主页各有对应标题，
// 未入会或无权查看时只显示站点名，不在标题里露出看不到的帖子或成员名字。
export const communitySiteName = "依门社区";

const base = name => (name ? name + " · " + communitySiteName : communitySiteName);

// route 来自 shared/routes.js 的 communityPage()；data 是当前已解析出来的内容。
export function pageTitle(route, data = {}) {
  const { post, profileName, viewLabel } = data;
  switch (route?.screen) {
    case "thread":
      return post?.title ? base(post.title) : communitySiteName;
    case "member":
      return base(profileName);
    case "profile":
      return base("我的主页");
    case "security":
      return base("账号安全");
    case "review":
      return base("审核台");
    case "join":
      return base("加入试点");
    case "activities":
      return base("活动招募");
    case "missing":
      return communitySiteName;
    default: {
      const query = String(route?.query ?? "").trim();
      if (query) return base("搜索：" + query);
      if (route?.view && route.view !== "all") return base(viewLabel);
      return communitySiteName;
    }
  }
}
