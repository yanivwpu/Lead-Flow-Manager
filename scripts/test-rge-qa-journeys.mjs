import { spawnSync } from "node:child_process";

const childEnv = {
  ...process.env,
  DATABASE_URL: "postgres://rge_fixture@127.0.0.1:1/isolated",
  NODE_ENV: "test",
  REDIS_URL: "",
  RGE_QA_ALLOWED_PHONE_RECIPIENTS: "+15550000001",
  RGE_QA_PERSISTED_JOURNEYS: "1",
};
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-name-pattern=provider fence ignores",
  "tests/rge-whatsapp-unattended.test.ts"], { stdio: "inherit", env: childEnv });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
