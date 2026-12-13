import { sql } from "drizzle-orm";
import { type AnySQLiteColumn, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const authorFields = () => ({
  owner: text("owner"),
  author: text("author").notNull(),
  authorName: text("author_name").notNull(),
  date: text("date").notNull(),
  published: text("published"),
  body: text("body").notNull(),
  resource: text("resource"),
  attachment: text("attachment"),
  decision: text("decision").notNull().default("allow"),
  reason: text("reason").notNull().default(""),
  reviewed: integer("reviewed").notNull().default(0),
  token: text("token"),
});

export const topicRounds = sqliteTable("topic_rounds", {
  id: text("id").primaryKey().notNull(),
  title: text("title").notNull(),
  createdAt: text("created_at").notNull(),
  closed: integer("closed").notNull().default(0),
}, table => [uniqueIndex("topic_one_open").on(table.closed).where(sql`closed = 0`)]);

export const posts = sqliteTable("posts", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  pinned: integer("pinned").notNull().default(0),
  // #306 板块精选帖：与 pinned（置顶排序）区分，每个板块最多 3 篇。
  featured: integer("featured").notNull().default(0),
  featuredAt: text("featured_at"),
  circle: text("circle"),
  accepted: text("accepted"),
  locked: text("locked"),
  policy: text("policy"),
  topicRound: text("topic_round").references(() => topicRounds.id),
  topicSelected: integer("topic_selected").notNull().default(0),
  answersTopic: text("answers_topic").references((): AnySQLiteColumn => posts.id),
  ...authorFields(),
}, table => [
  uniqueIndex("post_token").on(table.owner, table.token),
  index("post_topic_round").on(table.topicRound, table.decision),
  index("post_answers_topic").on(table.answersTopic, table.decision),
]);

export const topicSupports = sqliteTable("topic_supports", {
  post: text("post").notNull().references(() => posts.id),
  owner: text("owner").notNull(),
}, table => [primaryKey({columns: [table.post,table.owner]})]);

export const replies = sqliteTable("replies", {
  id: text("id").primaryKey(),
  post: text("post").notNull().references(() => posts.id),
  parent: text("parent"),
  ...authorFields(),
}, table => [
  uniqueIndex("reply_token").on(table.owner, table.post, table.token),
  index("reply_visibility").on(table.post, table.parent, table.decision),
]);

// #305 回答「有用」：一人对一条回答最多一票，取消即删除。计数只统计仍公开的回答。
export const answerHelpful = sqliteTable("answer_helpful", {
  reply: text("reply").notNull().references(() => replies.id),
  owner: text("owner").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [primaryKey({columns: [table.reply, table.owner]})]);

export const saves = sqliteTable("saves", {
  owner: text("owner").notNull(),
  post: text("post").notNull().references(() => posts.id),
}, table => [primaryKey({columns: [table.owner, table.post]})]);

export const activities = sqliteTable("activities", {
  post: text("post").primaryKey().notNull().references(() => posts.id),
  startsAt: text("starts_at").notNull(),
  capacity: integer("capacity").notNull(),
}, table => [index("activity_schedule").on(table.startsAt,table.post)]);

export const activityRegistrations = sqliteTable("activity_registrations", {
  activity: text("activity").notNull().references(() => activities.post),
  owner: text("owner").notNull(),
}, table => [primaryKey({columns: [table.activity,table.owner]})]);

export const limits = sqliteTable("limits", {
  owner: text("owner").primaryKey(),
  window: integer("window").notNull(),
  count: integer("count").notNull(),
});

export const pilotMembers = sqliteTable("pilot_members", {
  owner: text("owner").primaryKey().notNull(),
  verifier: text("verifier").notNull(),
  codeHash: text("code_hash"),
  codeExpires: integer("code_expires").notNull(),
  attempts: integer("attempts").notNull().default(0),
  verifiedAt: integer("verified_at"),
  mentorGranted: integer("mentor_granted").notNull().default(0),
  applicationInvite: text("application_invite"),
});

export const identityApplications = sqliteTable("identity_applications", {
  id: text("id").notNull().unique(),
  owner: text("owner").primaryKey().notNull(),
  groupName: text("group_name").notNull(),
  groupNickname: text("group_nickname").notNull(),
  uid: text("uid"),
  joinCode: text("join_code"),
  status: text("status").notNull(),
  evidence: text("evidence"),
  evidenceCount: integer("evidence_count").notNull().default(0),
  note: text("note").notNull().default(""),
  revision: text("revision").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [index("identity_pending").on(table.status,table.updatedAt,table.id)]);

export const accountNumbers = sqliteTable("account_numbers", {
  uid: integer("uid").primaryKey({autoIncrement:true}),
  owner: text("owner").notNull().unique(),
  joinCode: text("join_code").notNull().unique(),
});

export const circles = sqliteTable("circles", {
  id: text("id").primaryKey().notNull(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  description: text("description").notNull().default(""),
  owner: text("owner"),
  visibility: text("visibility").notNull().default("public"),
});

// #226 圈子成员：role 为 owner / moderator / member。私密圈只对成员可见，版主只能处置本圈内容。
export const circleMembers = sqliteTable("circle_members", {
  circle: text("circle").notNull().references(() => circles.id),
  owner: text("owner").notNull(),
  role: text("role").notNull().default("member"),
  joinedAt: text("joined_at").notNull(),
}, table => [
  primaryKey({columns: [table.circle,table.owner]}),
  index("circle_member_owner").on(table.owner),
]);

export const communityProfiles = sqliteTable("community_profiles", {
  owner: text("owner").primaryKey().notNull(),
  publicId: text("public_id").notNull().unique(),
  handle: text("handle").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarKey: text("avatar_key").unique(),
  bio: text("bio").notNull().default(""),
  // #195 学校必填（界面强制）、院系选填；学校用于搜索与筛选。
  school: text("school"),
  department: text("department"),
});

export const reports = sqliteTable("reports", {
  id: text("id").primaryKey().notNull(),
  post: text("post").notNull().references(() => posts.id),
  reply: text("reply").notNull().default(""),
  reporter: text("reporter").notNull(),
  reason: text("reason").notNull(),
  date: text("date").notNull(),
  closed: integer("closed").notNull().default(0),
}, table => [uniqueIndex("report_once").on(table.reporter, table.post, table.reply)]);

export const moderationEvents = sqliteTable("moderation_events", {
  id: text("id").primaryKey().notNull(),
  target: text("target").notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  reason: text("reason").notNull(),
  date: text("date").notNull(),
});

// #303 社区站内通知：只存引用，标题和正文在读取时按当前可见性取。
export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey().notNull(),
  recipient: text("recipient").notNull(),
  kind: text("kind").notNull(),
  post: text("post").notNull().references(() => posts.id),
  reply: text("reply").notNull().default(""),
  source: text("source").notNull(),
  createdAt: text("created_at").notNull(),
  readAt: text("read_at"),
}, table => [
  uniqueIndex("notification_once").on(table.recipient, table.kind, table.source),
  index("notification_inbox").on(table.recipient, table.createdAt, table.id),
]);
