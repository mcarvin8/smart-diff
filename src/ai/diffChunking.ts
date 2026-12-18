/**
 * True for a unified diff's file-header start line (`--- a/...`, `--- b/...`,
 * `--- /dev/null`, or the quoted variants). Used only as a fallback boundary
 * marker when `diff --git` lines have been stripped from the text (see
 * `DiffShapingOptions.stripDiffPreamble`); `+++` isn't matched so a file's
 * `--- `/`+++ ` header pair isn't split into two chunks.
 */
function isFileHeaderStart(line: string): boolean {
  return /^--- (a\/|"a\/|\/dev\/null)/.test(line);
}

/**
 * Why strict-mode parsing in {@link splitUnifiedDiffIntoFileChunks}, or path
 * pairing in `splitUnifiedDiffByPaths`, rejected its input.
 */
export type DiffParseErrorReason =
  | "no-file-headers"
  | "leading-garbage"
  | "empty-chunk"
  | "path-count-mismatch"
  | "path-mismatch";

/**
 * Thrown by {@link splitUnifiedDiffIntoFileChunks} when `strict` is enabled
 * and the input isn't a well-formed `git diff` patch, and by
 * `splitUnifiedDiffByPaths` when chunks and paths don't line up. Branch on
 * `reason` rather than the message text.
 */
export class DiffParseError extends Error {
  readonly reason: DiffParseErrorReason;
  /** Zero-based index of the offending file chunk, for `empty-chunk` and `path-mismatch`. */
  readonly chunkIndex?: number;

  constructor(
    reason: DiffParseErrorReason,
    message: string,
    chunkIndex?: number,
  ) {
    super(message);
    this.name = "DiffParseError";
    this.reason = reason;
    if (chunkIndex !== undefined) this.chunkIndex = chunkIndex;
  }
}

export type SplitUnifiedDiffOptions = {
  /**
   * Reject input that isn't a well-formed `git diff` patch instead of
   * guessing. When `true`, throws a {@link DiffParseError} if:
   * - there are no `diff --git ` lines (no `--- a/...` fallback and no
   *   single-chunk result) — reason `no-file-headers`;
   * - non-blank text appears before the first `diff --git ` line — reason
   *   `leading-garbage`;
   * - a file chunk has no `@@` hunk and no binary, mode, rename/copy, or
   *   new/deleted-file marker, which usually means a truncated patch —
   *   reason `empty-chunk`.
   *
   * Empty input still returns `[]`. Defaults to `false` (lenient).
   */
  strict?: boolean;
};

/**
 * Lines that make a `git diff` file chunk meaningful even without an `@@`
 * hunk: binary changes, mode-only changes, pure renames/copies, and empty
 * added/deleted files.
 */
const HUNKLESS_CHANGE_MARKER =
  /^(?:Binary files |GIT binary patch|old mode |new mode |new file mode |deleted file mode |rename from |copy from |similarity index )/;

function hasChangeContent(chunkLines: string[]): boolean {
  return chunkLines.some(
    (line) => line.startsWith("@@ ") || HUNKLESS_CHANGE_MARKER.test(line),
  );
}

function splitStrict(lines: string[]): string[] {
  const firstBoundary = lines.findIndex((line) =>
    line.startsWith("diff --git "),
  );
  if (firstBoundary === -1) {
    throw new DiffParseError(
      "no-file-headers",
      "Diff contains no `diff --git` file headers",
    );
  }
  if (lines.slice(0, firstBoundary).some((line) => line.trim() !== "")) {
    throw new DiffParseError(
      "leading-garbage",
      "Diff has non-blank text before the first `diff --git` file header",
    );
  }

  const chunks: string[][] = [];
  for (const line of lines.slice(firstBoundary)) {
    if (line.startsWith("diff --git ")) chunks.push([]);
    chunks[chunks.length - 1].push(line);
  }
  chunks.forEach((chunkLines, index) => {
    if (!hasChangeContent(chunkLines)) {
      throw new DiffParseError(
        "empty-chunk",
        `File chunk ${index + 1} (${chunkLines[0].trimEnd()}) has no hunks or change markers`,
        index,
      );
    }
  });
  return chunks.map((chunkLines) => chunkLines.join("\n"));
}

/**
 * Split a unified diff into one chunk per file. Prefers `diff --git ` lines
 * as the boundary marker — unambiguous, since hunk body lines always start
 * with `+`, `-`, or a space and can never literally begin with `diff --git `.
 * Falls back to `--- a/...` file-header lines when no `diff --git` lines are
 * present (e.g. after `stripDiffPreamble`).
 *
 * Returns an empty array for empty input, and a single chunk for a diff with
 * no detectable file boundaries (already-small or unrecognized input).
 * Line endings are preserved: joining the chunks with `\n` reproduces the
 * input exactly, including CRLF lines.
 *
 * Pass `{ strict: true }` to throw a {@link DiffParseError} on malformed
 * input instead of falling back; see {@link SplitUnifiedDiffOptions}.
 */
export function splitUnifiedDiffIntoFileChunks(
  diffText: string,
  options: SplitUnifiedDiffOptions = {},
): string[] {
  if (diffText.length === 0) return [];

  // Split on `\n` only so a CRLF line keeps its trailing `\r`; rejoining
  // with `\n` then reproduces the input byte-for-byte. Boundary and marker
  // checks only look at line prefixes, so the `\r` doesn't affect them.
  const lines = diffText.split("\n");
  if (options.strict) return splitStrict(lines);

  const hasDiffGitLines = lines.some((line) => line.startsWith("diff --git "));
  const isBoundary = hasDiffGitLines
    ? (line: string) => line.startsWith("diff --git ")
    : isFileHeaderStart;

  const chunks: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (isBoundary(line) && current.length > 0) {
      chunks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  chunks.push(current.join("\n"));
  return chunks;
}

/**
 * Greedily pack file chunks (in order) into batches whose combined length
 * stays within `maxCharsPerBatch`. A single chunk larger than the budget
 * becomes its own oversized batch rather than being split mid-file — the
 * caller is expected to apply a per-batch safety truncation on top of this.
 */
export function groupDiffChunksByBudget(
  chunks: string[],
  maxCharsPerBatch: number,
): string[] {
  const batches: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const chunk of chunks) {
    const addLen = chunk.length + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && currentLen + addLen > maxCharsPerBatch) {
      batches.push(current.join("\n"));
      current = [chunk];
      currentLen = chunk.length;
    } else {
      current.push(chunk);
      currentLen += addLen;
    }
  }
  if (current.length > 0) batches.push(current.join("\n"));
  return batches;
}
