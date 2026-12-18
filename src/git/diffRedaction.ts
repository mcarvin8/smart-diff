/**
 * A single secret-detection rule applied to unified diff text before it is
 * sent to an LLM. `replacement` follows `String.prototype.replace` semantics:
 * a plain string replaces the whole match; a function receives the match and
 * capture groups and returns the replacement, letting a rule keep context
 * (e.g. a `Bearer ` prefix or a variable name) while redacting only the
 * secret value itself.
 */
export type SecretRedactionRule = {
  /** Identifier for the rule, useful in tests/debugging. */
  name: string;
  /** Must be a global (`g`) regex; `redactSecrets` reuses it across the whole text. */
  pattern: RegExp;
  replacement: string | ((substring: string, ...args: any[]) => string);
};

/**
 * Built-in rules covering common credential shapes: cloud provider keys,
 * VCS/chat/package-registry tokens, LLM provider API keys, Salesforce access
 * and refresh tokens, PEM private key blocks, JWTs, `Bearer` headers,
 * HTTP basic-auth URL passwords, and generic `KEY=value` / `key: value`
 * assignments for common secret-like variable names.
 *
 * These are heuristics, not a secret scanner — they catch the common cases
 * that show up in accidentally-committed diffs, not every possible credential
 * format.
 */
export const DEFAULT_SECRET_PATTERNS: readonly SecretRedactionRule[] = [
  {
    name: "aws-access-key-id",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED:aws-access-key-id]",
  },
  {
    name: "private-key-block",
    pattern:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
    replacement: "[REDACTED:private-key]",
  },
  {
    name: "aws-secret-access-key",
    pattern:
      /((?:aws_?secret_?access_?key|aws_?secret_?key)["']?\s*[:=]\s*)(["']?)([A-Za-z0-9/+=]{40})(\2)/gi,
    replacement: (
      _match: string,
      prefix: string,
      quote: string,
      _value: string,
      closeQuote: string,
    ) => `${prefix}${quote}[REDACTED:aws-secret-access-key]${closeQuote}`,
  },
  {
    name: "github-token",
    pattern: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,
    replacement: "[REDACTED:github-token]",
  },
  {
    name: "github-fine-grained-token",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g,
    replacement: "[REDACTED:github-token]",
  },
  {
    name: "gitlab-token",
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}/g,
    replacement: "[REDACTED:gitlab-token]",
  },
  {
    name: "npm-token",
    pattern: /\bnpm_[A-Za-z0-9]{36}\b/g,
    replacement: "[REDACTED:npm-token]",
  },
  {
    // Must run before `openai-api-key`, which would otherwise also match `sk-ant-…`.
    name: "anthropic-api-key",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
    replacement: "[REDACTED:anthropic-api-key]",
  },
  {
    name: "openai-api-key",
    pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g,
    replacement: "[REDACTED:openai-api-key]",
  },
  {
    // Session IDs / OAuth access tokens: 15- or 18-char org ID, `!`, opaque token.
    // Runs before `bearer-header`, whose character class stops at the `!`.
    name: "salesforce-access-token",
    pattern: /\b00D[A-Za-z0-9]{12,15}![A-Za-z0-9._]{40,}/g,
    replacement: "[REDACTED:salesforce-access-token]",
  },
  {
    name: "salesforce-refresh-token",
    pattern: /\b5Aep861[A-Za-z0-9._]{70,}/g,
    replacement: "[REDACTED:salesforce-refresh-token]",
  },
  {
    name: "slack-token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,72}\b/g,
    replacement: "[REDACTED:slack-token]",
  },
  {
    name: "google-api-key",
    pattern: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
    replacement: "[REDACTED:google-api-key]",
  },
  {
    name: "stripe-key",
    pattern: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
    replacement: "[REDACTED:stripe-key]",
  },
  {
    name: "jwt",
    pattern:
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED:jwt]",
  },
  {
    name: "bearer-header",
    pattern: /\b(Bearer\s+)([A-Za-z0-9\-_.=]{10,})/gi,
    replacement: (_match: string, prefix: string) =>
      `${prefix}[REDACTED:bearer-token]`,
  },
  {
    name: "basic-auth-url",
    pattern: /(:\/\/[^/\s:@]+:)([^@/\s]+)(@)/g,
    replacement: (
      _match: string,
      prefix: string,
      _password: string,
      at: string,
    ) => `${prefix}[REDACTED:password]${at}`,
  },
  {
    // Matches `name = value` / `name: value` / `"name": "value"` for common
    // secret-like names. Values may contain any character (passwords and
    // tokens often include `!@$#%^&*`):
    //   - quoted: anything up to the closing quote on the same line, unless
    //     it is a `${...}` interpolation or was already redacted (and
    //     labeled) by an earlier rule;
    //   - bare: a run of non-delimiter characters that must end at a
    //     delimiter, so `getToken()` isn't partially redacted, and that
    //     isn't a variable or env reference (`$VAR`, `process.env.X`,
    //     `os.environ[...]`, `import.meta.env.X`).
    name: "labeled-secret-assignment",
    pattern:
      /((?:api[_-]?key|secret|token|password|passwd|pwd|access[_-]?key|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*)(?:"(?!\$\{|\[REDACTED)([^"\r\n]{8,})"|'(?!\$\{|\[REDACTED)([^'\r\n]{8,})'|(?!(?:process\.env|os\.environ|import\.meta\.env)\b|\$)([^\s'"`,;(){}[\]<>]{8,})(?=[\s'"`,;)}\]>]|$))/gi,
    replacement: (
      _match: string,
      prefix: string,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
    ) => {
      if (doubleQuoted !== undefined) return `${prefix}"[REDACTED]"`;
      if (singleQuoted !== undefined) return `${prefix}'[REDACTED]'`;
      return `${prefix}[REDACTED]`;
    },
  },
];

/**
 * Redact likely secrets/credentials from diff text using the given rules
 * (defaults to {@link DEFAULT_SECRET_PATTERNS}). Applied before the diff is
 * sent to an LLM so accidentally-committed credentials aren't forwarded to a
 * third-party provider.
 */
export function redactSecrets(
  text: string,
  patterns: readonly SecretRedactionRule[] = DEFAULT_SECRET_PATTERNS,
): string {
  let out = text;
  for (const rule of patterns) {
    out =
      typeof rule.replacement === "string"
        ? out.replace(rule.pattern, rule.replacement)
        : out.replace(rule.pattern, rule.replacement);
  }
  return out;
}
