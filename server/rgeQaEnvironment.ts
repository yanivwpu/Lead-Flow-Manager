export const rgeQaOwner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";

export function isRgeQaRailwayService(env = process.env) {
  return env.RAILWAY_PROJECT_ID === "628f296c-d744-4868-96b4-c5f7bbd06253" &&
    env.RAILWAY_ENVIRONMENT_ID === "a1b6e020-ede9-4c83-9652-e5ab6f185217" &&
    env.RAILWAY_ENVIRONMENT_NAME === "qa" && env.RAILWAY_SERVICE_ID === "354b8058-f60a-49e6-935d-7d834bbe5598";
}

export function isDedicatedRgeQa(env = process.env) {
  if (!isRgeQaRailwayService(env) || !URL.canParse(env.DATABASE_URL ?? "")) return false;
  const url = new URL(env.DATABASE_URL!);
  return ["postgresql:", "postgres:"].includes(url.protocol) && url.host === "postgres.railway.internal:5432" &&
    url.pathname === "/rge_qa" && url.username === "rge_qa" &&
    [...url.searchParams.keys()].every(key => ["sslmode", "ssl"].includes(key));
}

export const rgeQaRevision = (value = "") => /^[0-9a-f]{40}$/u.test(value);
export const rgeQaJobId = (value = "") => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value);
