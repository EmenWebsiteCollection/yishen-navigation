import assert from "node:assert/strict";
import { test } from "node:test";
import { errorMessage } from "../ui/error-message.js";

const quiet = run => {
  const original = console.error;
  const seen = [];
  console.error = (...args) => seen.push(args);
  try { return {value: run(), logged: seen}; } finally { console.error = original; }
};

test("服务端业务提示原样显示", () => {
  const business = Object.assign(new Error("提交内容过长。"), {status: 413});
  assert.equal(errorMessage(business), "提交内容过长。");
  assert.equal(errorMessage(Object.assign(new Error("活动名额已满。"), {status: 409})), "活动名额已满。");
});

test("网络失败给可操作提示", () => {
  const cause = Object.assign(new Error("网络暂时不可用，请检查网络后重试。"), {network: true});
  assert.equal(errorMessage(cause), "网络暂时不可用，内容已保留，请检查网络后重试。");
});

test("程序异常不把原文给成员，只写控制台", () => {
  for (const cause of [new ReferenceError("topicPublication is not defined"), new TypeError("x is undefined"), "boom"]) {
    const {value, logged} = quiet(() => errorMessage(cause));
    assert.equal(value, "操作没有成功，内容已保留，请稍后重试。");
    assert.ok(!/is not defined|undefined|boom/.test(value), "通用提示里不应出现异常原文");
    assert.equal(logged.length, 1, "异常细节应写入控制台");
  }
});

test("响应解析失败与无异常对象也有兜底文案", () => {
  const malformed = Object.assign(new Error("服务返回内容无法解析，请重试。"), {status: 502, malformed: true});
  assert.equal(errorMessage(malformed), "服务返回内容无法解析，请重试。");
  const {value} = quiet(() => errorMessage(undefined));
  assert.equal(value, "操作没有成功，内容已保留，请稍后重试。");
});
