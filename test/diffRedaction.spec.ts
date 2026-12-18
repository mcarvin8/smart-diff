import { DEFAULT_SECRET_PATTERNS, redactSecrets } from "../src/git/index";

describe("redactSecrets", () => {
  it("returns text unchanged when no patterns match", () => {
    const text = "+  const result = a + b;";
    expect(redactSecrets(text)).toBe(text);
  });

  it("redacts an AWS access key id", () => {
    const key = "AKIA" + "ABCDEFGHIJKLMNOP";
    const out = redactSecrets(`+  key = ${key}`);
    expect(out).toContain("[REDACTED:aws-access-key-id]");
    expect(out).not.toContain(key);
  });

  it("redacts a PEM private key block", () => {
    const begin = "-----BEGIN " + "RSA PRIVATE KEY-----";
    const end = "-----END " + "RSA PRIVATE KEY-----";
    const body = "MIIEowIBAAKCAQEA" + "1234567890abcdef";
    const block = [`+${begin}`, `+${body}`, `+${end}`].join("\n");
    const out = redactSecrets(block);
    expect(out).toContain("[REDACTED:private-key]");
    expect(out).not.toContain(body);
  });

  it("redacts a GitHub personal access token", () => {
    const out = redactSecrets(`+GITHUB_TOKEN=ghp_${"a".repeat(36)}`);
    expect(out).toContain("[REDACTED:github-token]");
    expect(out).not.toMatch(/ghp_[a-zA-Z0-9]{36}/);
  });

  it("redacts a Slack token", () => {
    const out = redactSecrets("+slack: xoxb-FAKETESTTOKEN-notreal-value");
    expect(out).toContain("[REDACTED:slack-token]");
  });

  it("redacts a Google API key", () => {
    const out = redactSecrets(`+key = AIza${"a".repeat(35)}`);
    expect(out).toContain("[REDACTED:google-api-key]");
  });

  it("redacts a Stripe secret key", () => {
    const out = redactSecrets(`+STRIPE_KEY=sk_live_${"a".repeat(24)}`);
    expect(out).toContain("[REDACTED:stripe-key]");
  });

  it("redacts a JWT", () => {
    const jwtHeader = "eyJhbGciOiJIUzI1NiJ9";
    const jwtPayload = "eyJzdWIiOiIxMjM0NTY3ODkwIn0";
    const jwtSignature = "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const jwt = `${jwtHeader}.${jwtPayload}.${jwtSignature}`;
    const out = redactSecrets(`+Authorization: Bearer-like ${jwt}`);
    expect(out).toContain("[REDACTED:jwt]");
    expect(out).not.toContain(jwt);
  });

  it("redacts a Bearer token while keeping the prefix", () => {
    const out = redactSecrets("+Authorization: Bearer abcdef1234567890");
    expect(out).toContain("Bearer [REDACTED:bearer-token]");
    expect(out).not.toContain("abcdef1234567890");
  });

  it("redacts a basic-auth URL password while keeping user and host", () => {
    const out = redactSecrets(
      "+url = https://user:hunter2pass@example.com/repo.git",
    );
    expect(out).toContain("https://user:[REDACTED:password]@example.com");
    expect(out).not.toContain("hunter2pass");
  });

  it("redacts a labeled secret assignment (api_key = '...')", () => {
    const out = redactSecrets(`+api_key = "abcdef1234567890"`);
    expect(out).toContain('api_key = "[REDACTED]"');
    expect(out).not.toContain("abcdef1234567890");
  });

  it("redacts a labeled secret assignment with colon syntax and no quotes", () => {
    const out = redactSecrets("+password: superSecretValue123");
    expect(out).toContain("password: [REDACTED]");
    expect(out).not.toContain("superSecretValue123");
  });

  it("redacts bare values containing special characters", () => {
    const out = redactSecrets("+password=Pa$$w0rd!@#%^&*");
    expect(out).toBe("+password=[REDACTED]");
  });

  it("redacts double-quoted values containing special characters and spaces", () => {
    const out = redactSecrets(`+DB_PASSWORD="c0rrect horse!battery#staple"`);
    expect(out).toBe(`+DB_PASSWORD="[REDACTED]"`);
  });

  it("redacts single-quoted values containing special characters", () => {
    const out = redactSecrets("+client_secret: 'x9!Kq@2#Lm$4%'");
    expect(out).toBe("+client_secret: '[REDACTED]'");
  });

  it("redacts values for quoted JSON/YAML keys", () => {
    const out = redactSecrets(`+  "password": "hunter2!hunter2",`);
    expect(out).toBe(`+  "password": "[REDACTED]",`);
  });

  it("redacts a bare value at the end of the text and before a delimiter", () => {
    expect(redactSecrets("+token=abc!def$ghi")).toBe("+token=[REDACTED]");
    expect(redactSecrets("+{ token: abc!def$ghi, user: bob }")).toBe(
      "+{ token: [REDACTED], user: bob }",
    );
  });

  it("keeps the specific label when an earlier rule already redacted the value", () => {
    const out = redactSecrets(`+GITHUB_TOKEN="ghp_${"a".repeat(36)}"`);
    expect(out).toBe(`+GITHUB_TOKEN="[REDACTED:github-token]"`);
  });

  it("does not redact function calls assigned to secret-like names", () => {
    const text = "+const token = createToken(user);";
    expect(redactSecrets(text)).toBe(text);
  });

  it("does not redact environment-variable and interpolation references", () => {
    const lines = [
      "+password: process.env.DB_PASSWORD",
      "+api_key = os.environ['API_KEY']",
      "+token: import.meta.env.VITE_TOKEN",
      "+password=$DB_PASSWORD",
      "+token: ${{ secrets.GITHUB_TOKEN }}",
      '+password: "${DB_PASSWORD}"',
      "+secret: '${SECRET_VALUE}'",
    ];
    for (const line of lines) expect(redactSecrets(line)).toBe(line);
  });

  it("does not redact short, non-secret-shaped values", () => {
    const text = "+const enabled = true;";
    expect(redactSecrets(text)).toBe(text);
  });

  it("applies a custom rule set instead of the defaults", () => {
    const out = redactSecrets("+token=abcdef1234567890", [
      { name: "no-op", pattern: /nonexistent/g, replacement: "x" },
    ]);
    expect(out).toContain("abcdef1234567890");
  });

  it("redacts a GitHub fine-grained personal access token", () => {
    const token = `github_pat_${"A1b2C3d4E5".repeat(3)}_${"x".repeat(40)}`;
    const out = redactSecrets(`+GH_TOKEN=${token}`);
    expect(out).toContain("[REDACTED:github-token]");
    expect(out).not.toContain(token);
  });

  it("redacts a GitLab personal access token", () => {
    const token = `glpat-${"a1B2c3D4e5".repeat(2)}`;
    const out = redactSecrets(`+gitlab: ${token}`);
    expect(out).toContain("[REDACTED:gitlab-token]");
    expect(out).not.toContain(token);
  });

  it("redacts an npm access token", () => {
    const token = `npm_${"a1B2c3".repeat(6)}`;
    const out = redactSecrets(`+//registry.npmjs.org/:_authToken=${token}`);
    expect(out).toContain("[REDACTED:npm-token]");
    expect(out).not.toContain(token);
  });

  it("redacts an Anthropic API key with its own label", () => {
    const key = `sk-ant-api03-${"a1B2c3D4".repeat(4)}`;
    const out = redactSecrets(`+client = new Anthropic("${key}")`);
    expect(out).toContain("[REDACTED:anthropic-api-key]");
    expect(out).not.toContain("[REDACTED:openai-api-key]");
    expect(out).not.toContain(key);
  });

  it("redacts OpenAI API keys, including project keys", () => {
    const legacy = `sk-${"a1B2c3D4".repeat(6)}`;
    const project = `sk-proj-${"a1B2_c3D4-".repeat(5)}`;
    const out = redactSecrets(`+keys = ["${legacy}", "${project}"]`);
    expect(out.match(/\[REDACTED:openai-api-key\]/g)).toHaveLength(2);
    expect(out).not.toContain(legacy);
    expect(out).not.toContain(project);
  });

  it("redacts a Stripe restricted key", () => {
    const out = redactSecrets(`+const k = "rk_live_${"a".repeat(24)}";`);
    expect(out).toContain("[REDACTED:stripe-key]");
  });

  it("redacts an AWS secret access key, including quoted JSON keys", () => {
    const secret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
    const envOut = redactSecrets(`+AWS_SECRET_ACCESS_KEY=${secret}`);
    expect(envOut).toContain(
      "AWS_SECRET_ACCESS_KEY=[REDACTED:aws-secret-access-key]",
    );
    const jsonOut = redactSecrets(`+  "aws_secret_access_key": "${secret}",`);
    expect(jsonOut).toContain(
      '"aws_secret_access_key": "[REDACTED:aws-secret-access-key]"',
    );
    expect(jsonOut).not.toContain(secret);
  });

  it("redacts a Salesforce access token, even after a Bearer prefix", () => {
    const token = `00D5g000004ABCD!AQ0AQ${"Ab1.Cd2_Ef3".repeat(8)}`;
    const out = redactSecrets(`+Authorization: Bearer ${token}`);
    expect(out).toContain("[REDACTED:salesforce-access-token]");
    expect(out).not.toContain("!AQ0AQ");
  });

  it("redacts a Salesforce refresh token", () => {
    const token = `5Aep861${"Ab1.Cd2_Ef3".repeat(8)}`;
    const out = redactSecrets(`+refresh = ${token}`);
    expect(out).toContain("[REDACTED:salesforce-refresh-token]");
    expect(out).not.toContain(token);
  });

  it("does not treat ordinary sk-/org-id-like text as secrets", () => {
    const text = "+// see sk-learn docs; org 00D5g000004ABCD is the sandbox";
    expect(redactSecrets(text)).toBe(text);
  });

  it("exposes DEFAULT_SECRET_PATTERNS with unique rule names", () => {
    const names = DEFAULT_SECRET_PATTERNS.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThan(0);
  });
});
