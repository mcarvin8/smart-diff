import { DiffParseError } from "../src/ai/diffChunking";
import { splitUnifiedDiffByPaths } from "../src/ai/diffPathPairing";
import {
  FIXTURE_NO_PREFIX_PATCH,
  FIXTURE_PATCH,
  FIXTURE_PATHS,
} from "./fixtures/splitByPathsFixture";

function parseError(fn: () => unknown): DiffParseError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DiffParseError);
    return error as DiffParseError;
  }
  throw new Error("expected DiffParseError");
}

function swap<T>(items: readonly T[], i: number, j: number): T[] {
  const out = [...items];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const modeOnly = (header: string) =>
  [header, "old mode 100644", "new mode 100755"].join("\n");

describe("splitUnifiedDiffByPaths", () => {
  it("pairs every file in real git output with its --name-only -z path", () => {
    const files = splitUnifiedDiffByPaths(FIXTURE_PATCH, FIXTURE_PATHS);
    expect(files.map((file) => file.path)).toEqual(FIXTURE_PATHS);
    expect(files.map((file) => file.diff).join("\n")).toBe(FIXTURE_PATCH);
    expect(files[0].diff).toContain('+++ "b/caf\\303\\251.txt"');
  });

  it("returns [] for an empty diff and no paths", () => {
    expect(splitUnifiedDiffByPaths("", [])).toEqual([]);
  });

  it("throws path-count-mismatch when counts differ", () => {
    const error = parseError(() =>
      splitUnifiedDiffByPaths(FIXTURE_PATCH, FIXTURE_PATHS.slice(1)),
    );
    expect(error.reason).toBe("path-count-mismatch");
    expect(error.chunkIndex).toBeUndefined();
    expect(error.message).toBe(
      `Diff has ${FIXTURE_PATHS.length} file patches but ${FIXTURE_PATHS.length - 1} paths were supplied`,
    );
  });

  it("detects every adjacent swap at the first mismatched chunk", () => {
    for (let i = 0; i < FIXTURE_PATHS.length - 1; i++) {
      const error = parseError(() =>
        splitUnifiedDiffByPaths(FIXTURE_PATCH, swap(FIXTURE_PATHS, i, i + 1)),
      );
      expect(error.reason).toBe("path-mismatch");
      expect(error.chunkIndex).toBe(i);
    }
  });

  it("names both paths in a path-mismatch message", () => {
    const error = parseError(() =>
      splitUnifiedDiffByPaths(FIXTURE_PATCH, swap(FIXTURE_PATHS, 0, 1)),
    );
    expect(error.message).toBe(
      'File chunk 1 is for "café.txt", but the path at that position is "copied.txt"',
    );
  });

  it("propagates strict-mode parse errors", () => {
    const error = parseError(() =>
      splitUnifiedDiffByPaths("not a diff", ["a.txt"]),
    );
    expect(error.reason).toBe("no-file-headers");
  });

  it("checks --no-prefix diffs by count only", () => {
    const swapped = swap(FIXTURE_PATHS, 0, 1);
    const files = splitUnifiedDiffByPaths(FIXTURE_NO_PREFIX_PATCH, swapped);
    expect(files.map((file) => file.path)).toEqual(swapped);
    expect(
      parseError(() =>
        splitUnifiedDiffByPaths(FIXTURE_NO_PREFIX_PATCH, swapped.slice(1)),
      ).reason,
    ).toBe("path-count-mismatch");
  });

  it("verifies CRLF patches", () => {
    const crlf = FIXTURE_PATCH.replaceAll("\n", "\r\n");
    const files = splitUnifiedDiffByPaths(crlf, FIXTURE_PATHS);
    expect(files.map((file) => file.diff).join("\n")).toBe(crlf);
    expect(
      parseError(() => splitUnifiedDiffByPaths(crlf, swap(FIXTURE_PATHS, 3, 4)))
        .chunkIndex,
    ).toBe(3);
  });

  it("reads quoted diff --git paths when there are no ---/+++ lines", () => {
    const diff = [
      'diff --git "a/caf\\303\\251.bin" "b/caf\\303\\251.bin"',
      'Binary files "a/caf\\303\\251.bin" and "b/caf\\303\\251.bin" differ',
    ].join("\n");
    expect(splitUnifiedDiffByPaths(diff, ["café.bin"])).toHaveLength(1);
    expect(
      parseError(() => splitUnifiedDiffByPaths(diff, ["cafe.bin"])).reason,
    ).toBe("path-mismatch");
  });

  it("reads unquoted diff --git paths that contain ' b/'", () => {
    const diff = modeOnly("diff --git a/x b/y.sh b/x b/y.sh");
    expect(splitUnifiedDiffByPaths(diff, ["x b/y.sh"])).toHaveLength(1);
    expect(
      parseError(() => splitUnifiedDiffByPaths(diff, ["y.sh"])).reason,
    ).toBe("path-mismatch");
  });

  it("reads the old path for a deletion and the new path for an addition", () => {
    const deletion = [
      "diff --git a/old.txt b/old.txt",
      "deleted file mode 100644",
      "--- a/old.txt",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-x",
    ].join("\n");
    expect(
      parseError(() => splitUnifiedDiffByPaths(deletion, ["new.txt"])).reason,
    ).toBe("path-mismatch");
    expect(splitUnifiedDiffByPaths(deletion, ["old.txt"])).toHaveLength(1);
  });

  it("ignores ---/+++ lines inside hunk bodies", () => {
    const diff = [
      "diff --git a/notes.md b/notes.md",
      "--- a/notes.md",
      "+++ b/notes.md",
      "@@ -1 +1,2 @@",
      " text",
      "+++ b/other.md",
    ].join("\n");
    expect(splitUnifiedDiffByPaths(diff, ["notes.md"])).toHaveLength(1);
  });

  it.each([
    [
      "an unterminated quoted rename target",
      'diff --git "a/x" "b/y"\nrename from "x"\nrename to "y',
    ],
    ["a lone quote", 'diff --git "a/x" "b/y"\nrename from x\nrename to "'],
    [
      "an invalid escape",
      'diff --git "a/x" "b/y"\nrename from x\nrename to "b\\zad"',
    ],
    [
      "a dangling backslash",
      'diff --git "a/x" "b/y"\nrename from x\nrename to "bad\\"',
    ],
    [
      "+++ /dev/null without a --- line",
      "diff --git a/x b/x\n+++ /dev/null\n@@ -1 +0,0 @@\n-x",
    ],
    ["mixed quoting on diff --git", modeOnly('diff --git a/x "b/x"')],
    ["asymmetric unquoted diff --git", modeOnly("diff --git a/x b/yy")],
    ["an empty diff --git path", modeOnly("diff --git a/ b/")],
    ["mismatched symmetric halves", modeOnly("diff --git a/xyz b/abc")],
    ["a non-b/ quoted second side", modeOnly('diff --git "a/x" "c/x"')],
  ])("falls back to a count-only check for %s", (_label, diff) => {
    expect(splitUnifiedDiffByPaths(diff, ["anything"])).toEqual([
      { path: "anything", diff },
    ]);
  });
});
