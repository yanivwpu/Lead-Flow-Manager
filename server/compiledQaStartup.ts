/** Compiled QA serves the production build while keeping all startup jobs held. */
export function isCompiledQaStartup(env = process.env): boolean {
  if (env.WHACHAT_COMPILED_QA !== "1") return false;
  if (
    env.APP_ENV !== "staging" ||
    env.MARKETING_SENDS_ENABLED !== "disabled" ||
    ((env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT_NAME) &&
      !["qa", "staging"].includes(env.RAILWAY_ENVIRONMENT_NAME || ""))
  ) {
    throw new Error("Compiled QA requires isolated staging with marketing disabled");
  }
  return true;
}
