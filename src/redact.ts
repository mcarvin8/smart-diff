/**
 * Lightweight entry point: `@mcarvin/smart-diff/redact`.
 *
 * Exposes only the secret-redaction helpers so consumers that just need to
 * mask credentials in diff text don't load the git client or LLM provider
 * code bundled into the main entry point.
 */
export type { SecretRedactionRule } from "./git/diffRedaction.js";
export {
  DEFAULT_SECRET_PATTERNS,
  redactSecrets,
} from "./git/diffRedaction.js";
