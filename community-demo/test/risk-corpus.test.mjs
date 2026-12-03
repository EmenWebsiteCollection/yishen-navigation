import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicationModerator, moderatePublication } from "../server/moderate.js";
import patterns from "../server/rule-patterns.json" with {type:"json"};
import corpus from "./fixtures/risk-corpus.json" with {type:"json"};

const trialModerator = createPublicationModerator([...patterns.REVIEW_RULES,...corpus.candidates]);
const categories = new Map([
  ...Object.entries(corpus.activeCategories),
  ...corpus.candidates.map(({id,name})=>[id,name]),
]);
const validActions = new Set(["allow","risk","priority","revise"]);
const actionOf = result => result.decision === "review"
  ? (result.priority ? "priority" : "risk") : result.decision;

test("风险语料包含唯一场景、现有规则和受控候选词组",()=>{
  assert.equal(corpus.version,1);
  assert.equal(new Set(corpus.cases.map(({id})=>id)).size,corpus.cases.length);
  assert.equal(categories.size,Object.keys(corpus.activeCategories).length+corpus.candidates.length);
  assert.equal(new Set(categories.values()).size,categories.size);
  assert.deepEqual(new Set(Object.values(corpus.activeCategories)),new Set(patterns.REVIEW_RULES.map(rule=>rule.name)));
  for (const item of corpus.candidates) {
    assert.ok(!Object.hasOwn(corpus.activeCategories,item.id),item.id);
    assert.ok(item.groups.length>=2 && item.reviewNote.trim(),item.id);
    for (const group of item.groups) {
      assert.ok(group.length && group.every(term=>/^[\p{L}\p{N}]+$/u.test(term)),item.id);
      assert.equal(new Set(group).size,group.length,item.id);
    }
    const examples=corpus.cases.filter(sample=>sample.category===item.id);
    assert.ok(examples.filter(sample=>sample.current==="allow" && sample.trial==="risk").length>=2,item.id);
    assert.ok(examples.filter(sample=>sample.trial==="allow").length>=2,item.id);
  }
});

for (const sample of corpus.cases) {
  test(`风险语料 ${sample.id} ${sample.title}`,()=>{
    assert.ok(categories.has(sample.category) || ["combined","hard"].includes(sample.category));
    assert.ok(validActions.has(sample.current) && validActions.has(sample.trial));
    const fields=[sample.title,sample.text,...(sample.metadata ?? [])];
    const current=moderatePublication(...fields);
    const trial=trialModerator(...fields);
    assert.equal(actionOf(current),sample.current,`现有规则：${current.reason}`);
    assert.equal(actionOf(trial),sample.trial,`候选规则：${trial.reason}`);
    if (sample.trial==="risk" && categories.has(sample.category)) {
      assert.ok(trial.reason.includes(categories.get(sample.category)),trial.reason);
    }
  });
}
