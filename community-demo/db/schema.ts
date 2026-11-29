import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const authorFields = () => ({
  owner: text("owner"),
  author: text("author").notNull(),
  authorName: text("author_name").notNull(),
  date: text("date").notNull(),
  body: text("body").notNull(),
  resource: text("resource"),
  decision: text("decision").notNull().default("allow"),
  reason: text("reason").notNull().default(""),
  reviewed: integer("reviewed").notNull().default(0),
  token: text("token"),
});

export const posts = sqliteTable("posts", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  pinned: integer("pinned").notNull().default(0),
  circle: text("circle"),
  accepted: text("accepted"),
  ...authorFields(),
}, table => [uniqueIndex("post_token").on(table.owner, table.token)]);

export const replies = sqliteTable("replies", {
  id: text("id").primaryKey(),
  post: text("post").notNull().references(() => posts.id),
  parent: text("parent"),
  ...authorFields(),
}, table => [uniqueIndex("reply_token").on(table.owner, table.post, table.token)]);

export const saves = sqliteTable("saves", {
  owner: text("owner").notNull(),
  post: text("post").notNull().references(() => posts.id),
}, table => [primaryKey({columns: [table.owner, table.post]})]);

export const limits = sqliteTable("limits", {
  owner: text("owner").primaryKey(),
  window: integer("window").notNull(),
  count: integer("count").notNull(),
});
