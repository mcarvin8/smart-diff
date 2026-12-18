import {
  DiffParseError,
  splitUnifiedDiffIntoFileChunks,
} from "./diffChunking.js";

/** One file's patch from {@link splitUnifiedDiffByPaths}, labeled with its path. */
export type FileDiffChunk = {
  /** The path supplied by the caller for this chunk. */
  path: string;
  /** The file's patch text, exactly as it appeared in the input. */
  diff: string;
};

const C_ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92,
};

const QUOTED_TOKEN = String.raw`"(?:[^"\\]|\\.)*"`;
const QUOTED_PAIR = new RegExp(`^${QUOTED_TOKEN} (${QUOTED_TOKEN})$`);

/**
 * Decode a path token as git writes it in patch headers. Paths with special
 * or non-ASCII characters are wrapped in double quotes with C-style escapes,
 * where `\ooo` octal escapes are raw UTF-8 bytes. Unquoted tokens are
 * returned as-is; malformed quoting returns `undefined`.
 */
function unquoteGitPath(token: string): string | undefined {
  if (!token.startsWith('"')) return token;
  if (token.length < 2 || !token.endsWith('"')) return undefined;

  const encoder = new TextEncoder();
  const bytes: number[] = [];
  for (const match of token
    .slice(1, -1)
    .matchAll(/\\([0-7]{3}|[abtnvfr"\\])|([^\\]+)|(\\)/g)) {
    const [, escapeCode, literal] = match;
    if (literal !== undefined) bytes.push(...encoder.encode(literal));
    else if (escapeCode === undefined) return undefined;
    else
      bytes.push(
        escapeCode.length === 3
          ? parseInt(escapeCode, 8)
          : C_ESCAPES[escapeCode],
      );
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Unquote a header path token and remove its `a/` or `b/` prefix. */
function stripPrefix(token: string, prefix: "a/" | "b/"): string | undefined {
  const path = unquoteGitPath(token);
  return path?.startsWith(prefix) ? path.slice(prefix.length) : undefined;
}

/** git appends a tab to unquoted `---`/`+++` paths that contain a space. */
function headerValue(line: string): string {
  const value = line.slice(4);
  return value.endsWith("\t") ? value.slice(0, -1) : value;
}

/**
 * Path from a `diff --git a/X b/Y` line. Only used for chunks without
 * `---`/`+++` or rename/copy lines (binary, mode-only, empty added or deleted
 * files), where both sides name the same path. Unquoted sides are split by
 * that symmetry, since a path may itself contain ` b/`.
 */
function pathFromDiffGitLine(line: string): string | undefined {
  const rest = line.slice("diff --git ".length);
  const quoted = QUOTED_PAIR.exec(rest);
  if (quoted) return stripPrefix(quoted[1], "b/");

  const length = (rest.length - 5) / 2;
  if (!Number.isInteger(length) || length < 1) return undefined;
  const path = rest.slice(2, 2 + length);
  return rest === `a/${path} b/${path}` ? path : undefined;
}

/**
 * The post-image path a chunk's headers name, matching what
 * `git diff --name-only` reports (the new path for renames and copies, the
 * old path for deletions). Returns `undefined` when it can't be determined
 * reliably, e.g. for `--no-prefix` or custom-prefix diffs.
 */
function headerPath(chunk: string): string | undefined {
  const lines = chunk
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (!/^diff --git "?a\//.test(lines[0])) return undefined;

  const firstHunk = lines.findIndex((line) => line.startsWith("@@ "));
  const header = firstHunk === -1 ? lines : lines.slice(0, firstHunk);

  for (const line of header) {
    if (line.startsWith("rename to ")) return unquoteGitPath(line.slice(10));
    if (line.startsWith("copy to ")) return unquoteGitPath(line.slice(8));
  }

  const newFile = header.find((line) => line.startsWith("+++ "));
  if (newFile !== undefined) {
    const value = headerValue(newFile);
    if (value !== "/dev/null") return stripPrefix(value, "b/");
    const oldFile = header.find((line) => line.startsWith("--- "));
    return oldFile === undefined
      ? undefined
      : stripPrefix(headerValue(oldFile), "a/");
  }
  return pathFromDiffGitLine(lines[0]);
}

/**
 * Split a `git diff` patch into per-file chunks and pair each one with a
 * caller-supplied path, such as the output of
 * `git diff --name-only -z` for the **same** invocation.
 *
 * Splitting uses `splitUnifiedDiffIntoFileChunks` in strict mode, so a
 * malformed patch throws a {@link DiffParseError}. Pairing then throws:
 * - `path-count-mismatch` when the number of chunks and paths differ;
 * - `path-mismatch` (with `chunkIndex`) when a chunk's headers name a
 *   different path than the one at the same position — e.g. the lists came
 *   from differently configured `git diff` runs and are ordered differently.
 *
 * Header paths are read from `rename to`/`copy to`, then `+++ b/` (or
 * `--- a/` for deletions), then the `diff --git` line, with git's quoting
 * and escapes decoded. A chunk whose path can't be read reliably — notably
 * `--no-prefix` or custom-prefix diffs — is checked by count only.
 */
export function splitUnifiedDiffByPaths(
  diffText: string,
  paths: readonly string[],
): FileDiffChunk[] {
  const chunks = splitUnifiedDiffIntoFileChunks(diffText, { strict: true });
  if (chunks.length !== paths.length) {
    throw new DiffParseError(
      "path-count-mismatch",
      `Diff has ${chunks.length} file patches but ${paths.length} paths were supplied`,
    );
  }
  return chunks.map((diff, index) => {
    const path = paths[index];
    const named = headerPath(diff);
    if (named !== undefined && named !== path) {
      throw new DiffParseError(
        "path-mismatch",
        `File chunk ${index + 1} is for ${JSON.stringify(named)}, but the path at that position is ${JSON.stringify(path)}`,
        index,
      );
    }
    return { path, diff };
  });
}
