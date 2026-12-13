import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import assert from "node:assert/strict";
import { test } from "node:test";
import { editProfile, readProfile } from "../server/profiles.js";
import { ownProfile, Problem } from "../server/storage.js";

function createProfileDb({ existing = { id: "pub-1", handle: "alice", name: "Alice", avatarKey: null, bio: "" }, conflict = false } = {}) {
  const state = { ...existing };
  return {
    state,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              if (sql.includes("FROM community_profiles WHERE owner=?")) {
                return { ...state };
              }
              if (sql.includes("FROM community_profiles WHERE public_id=?")) {
                return params[0] === state.id ? { ...state } : null;
              }
              if (sql.includes("UPDATE community_profiles SET display_name=?,handle=?,bio=?")) {
                if (conflict) return null;
                state.name = params[0];
                state.handle = params[1];
                state.bio = params[2];
                return { ...state };
              }
              if (sql.includes("FROM pilot_members")) {
                return { verified_at: Date.now() };
              }
              return null;
            },
          };
        },
      };
    },
  };
}

test("成员可编辑并读取个人简介，同时保留现有 handle 与公开资料字段边界", async () => {
  const db = createProfileDb();
  const actor = { id: "u-alice", name: "Alice" };

  const updated = await editProfile(db, actor, {
    name: "  Alice 同学  ",
    handle: "alice_01",
    bio: "  正在做跨站导航与社区联调。  ",
  });

  assert.equal(updated.name, "Alice 同学");
  assert.equal(updated.handle, "alice_01");
  assert.equal(updated.bio, "正在做跨站导航与社区联调。");

  const fetched = await readProfile(db, "pub-1");
  assert.deepEqual(fetched, {
    id: "pub-1",
    handle: "alice_01",
    name: "Alice 同学",
    avatarUrl: null,
    bio: "正在做跨站导航与社区联调。",
    school: "",
    department: "",
  });
  assert.equal("uid" in fetched, false);
  assert.equal("joinCode" in fetched, false);
});

test("个人简介超过 300 字或包含控制字符时拒绝保存", async () => {
  const db = createProfileDb();
  const actor = { id: "u-alice", name: "Alice" };

  await assert.rejects(
    () => editProfile(db, actor, {
      name: "Alice",
      handle: "alice",
      bio: "字".repeat(301),
    }),
    (err) => err instanceof Problem && err.status === 400
  );

  await assert.rejects(
    () => editProfile(db, actor, {
      name: "Alice",
      handle: "alice",
      bio: "正常\u0007控制符",
    }),
    (err) => err instanceof Problem && err.status === 400
  );
});

test("不传 bio 字段时兼容旧客户端并保留原有简介", async () => {
  const db = createProfileDb({
    existing: { id: "pub-1", handle: "alice", name: "Alice", avatarKey: null, bio: "已有简介" },
  });
  const updated = await editProfile(db, { id: "u-alice", name: "Alice" }, {
    name: "Alice2",
    handle: "alice",
  });
  assert.equal(updated.bio, "已有简介");

  const own = await ownProfile(db, { id: "u-alice", name: "Alice2" });
  assert.equal(own.bio, "已有简介");
});
