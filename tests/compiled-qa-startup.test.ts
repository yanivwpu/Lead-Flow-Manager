import assert from "node:assert/strict";
import test from "node:test";
import { isCompiledQaStartup } from "../server/compiledQaStartup";

const qa = {
  WHACHAT_COMPILED_QA: "1",
  APP_ENV: "staging",
  MARKETING_SENDS_ENABLED: "disabled",
};

test("compiled QA is opt-in and leaves the normal production path intact", () => {
  assert.equal(isCompiledQaStartup({ APP_ENV: "production" }), false);
  assert.equal(isCompiledQaStartup(qa), true);
  assert.equal(isCompiledQaStartup({ ...qa, RAILWAY_ENVIRONMENT_NAME: "staging" }), true);
});

test("compiled QA refuses production and every enabled marketing mode", () => {
  for (const env of [
    { ...qa, APP_ENV: "production" },
    { ...qa, APP_ENV: "" },
    { ...qa, RAILWAY_ENVIRONMENT_NAME: "production" },
    { ...qa, RAILWAY_ENVIRONMENT_ID: "unknown-without-name" },
    ...["", "staging-only", "staging-workspace", "production-workspace"].map(
      (mode) => ({ ...qa, MARKETING_SENDS_ENABLED: mode }),
    ),
  ]) {
    assert.throws(() => isCompiledQaStartup(env), /isolated staging with marketing disabled/);
  }
});
