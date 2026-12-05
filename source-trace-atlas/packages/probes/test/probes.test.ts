import assert from "node:assert/strict";
import { test } from "node:test";
import { at, decision } from "@atlas/probes";

test("调用探针执行一次并原样返回同步结果", () => {
  const result = { count: 1 };
  let calls = 0;

  assert.equal(at("example.call", () => {
    calls += 1;
    return result;
  }), result);
  assert.equal(calls, 1);
});

test("调用探针保留同步抛出的异常对象", () => {
  const original = new Error("sync failure");

  assert.throws(() => at("example.call", () => {
    throw original;
  }), (error: unknown) => error === original);
});

test("调用探针保留 Promise 对象与原始拒绝原因", async () => {
  const original = new Error("async failure");
  const pending = Promise.resolve().then(() => {
    throw original;
  });
  const result = at("example.call", () => pending);

  assert.equal(result, pending);
  await assert.rejects(result, (error: unknown) => error === original);
});

test("条件探针原样返回布尔值且表达式只求值一次", () => {
  let evaluations = 0;
  const evaluate = () => ++evaluations === 1;

  assert.equal(decision("example.condition", evaluate()), true);
  assert.equal(decision("example.condition", evaluate()), false);
  assert.equal(evaluations, 2);

  const literal: true = decision("example.literal", true);
  assert.equal(literal, true);
});
