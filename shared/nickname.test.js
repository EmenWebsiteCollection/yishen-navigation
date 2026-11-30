// shared/nickname.test.js
// 共享昵称规则单测：npm test（主站）会一起运行
import assert from "node:assert";
import { test } from "node:test";
import { NICKNAME_MAX_LENGTH, validateNickname } from "./nickname.js";

test("昵称：中文、英文和 emoji 可用，首尾空白被去掉", () => {
  assert.deepStrictEqual(validateNickname("  依门小白 ✨ "), { ok: true, value: "依门小白 ✨" });
  assert.deepStrictEqual(validateNickname("Ray_2026-dev"), { ok: true, value: "Ray_2026-dev" });
});

test("昵称：空、纯空白（含全角空格）和非字符串被拒", () => {
  for (const raw of ["", "   ", "\u3000\u3000", null, undefined, 123, {}]) {
    const result = validateNickname(raw);
    assert.strictEqual(result.ok, false, `应拒绝 ${JSON.stringify(raw)}`);
    assert.strictEqual(result.error, "昵称不能为空");
  }
});

test("昵称：上限 30 个字，按字符计数", () => {
  assert.strictEqual(NICKNAME_MAX_LENGTH, 30);
  assert.strictEqual(validateNickname("字".repeat(30)).ok, true);
  assert.strictEqual(validateNickname("😀".repeat(30)).ok, true);
  assert.deepStrictEqual(validateNickname("字".repeat(31)), { ok: false, error: "昵称最多 30 个字" });
});

test("昵称：字数在去掉首尾空白后计算", () => {
  // 社区 D9 原先按去空白前计数，首尾各 2 个空格 + 29 字会被误拒
  assert.deepStrictEqual(validateNickname("  " + "字".repeat(29) + "  "), { ok: true, value: "字".repeat(29) });
});

test("昵称：NFC 编码统一，看起来一样的字存成同一个值", () => {
  const decomposed = "cafe\u0301";
  const result = validateNickname(decomposed);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.value, "caf\u00e9");
  assert.strictEqual([...result.value].length, 4);
});

test("昵称：控制字符和格式字符被拒", () => {
  const samples = {
    换行: "a\nb",
    零宽空格: "管理\u200b员",
    方向控制符: "abc\u2066def",
    从右到左覆盖: "abc\u202edef",
    软连字符: "ab\u00adcd",
    字节序标记: "ab\ufeffcd",
  };
  for (const [label, raw] of Object.entries(samples)) {
    assert.deepStrictEqual(validateNickname(raw), { ok: false, error: "昵称不能包含不可见字符" }, label);
  }
});
