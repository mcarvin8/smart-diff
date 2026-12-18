import {
  DiffParseError,
  groupDiffChunksByBudget,
  splitUnifiedDiffIntoFileChunks,
} from "../src/ai/diffChunking";

describe("splitUnifiedDiffIntoFileChunks", () => {
  it("returns an empty array for empty input", () => {
    expect(splitUnifiedDiffIntoFileChunks("")).toEqual([]);
  });

  it("returns a single chunk for a diff with one file", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "index abc..def 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");
    expect(splitUnifiedDiffIntoFileChunks(diff)).toEqual([diff]);
  });

  it("splits into one chunk per file using diff --git boundaries", () => {
    const fileA = [
      "diff --git a/a.ts b/a.ts",
      "index abc..def 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");
    const fileB = [
      "diff --git a/b.ts b/b.ts",
      "index 111..222 100644",
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
    ].join("\n");
    const chunks = splitUnifiedDiffIntoFileChunks(`${fileA}\n${fileB}`);
    expect(chunks).toEqual([fileA, fileB]);
  });

  it("splits on --- file headers when diff --git lines are absent (stripped preamble)", () => {
    const fileA = [
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
    ].join("\n");
    const fileB = [
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1,1 +1,1 @@",
      "-p",
      "+q",
    ].join("\n");
    const chunks = splitUnifiedDiffIntoFileChunks(`${fileA}\n${fileB}`);
    expect(chunks).toEqual([fileA, fileB]);
  });

  it("does not split a file's +++ header line into its own chunk", () => {
    const diff = [
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
    ].join("\n");
    expect(splitUnifiedDiffIntoFileChunks(diff)).toEqual([diff]);
  });

  it("handles three files, keeping each file's diff --git/index/header lines together", () => {
    const files = ["a.ts", "b.ts", "c.ts"].map((name) =>
      [
        `diff --git a/${name} b/${name}`,
        "index 111..222 100644",
        `--- a/${name}`,
        `+++ b/${name}`,
        "@@ -1,1 +1,1 @@",
        "-old",
        "+new",
      ].join("\n"),
    );
    const chunks = splitUnifiedDiffIntoFileChunks(files.join("\n"));
    expect(chunks).toEqual(files);
  });

  it("handles a binary file diff with no hunks as its own chunk", () => {
    const fileA = [
      "diff --git a/img.png b/img.png",
      "index 111..222 100644",
      "Binary files a/img.png and b/img.png differ",
    ].join("\n");
    const fileB = [
      "diff --git a/a.ts b/a.ts",
      "index abc..def 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
    ].join("\n");
    const chunks = splitUnifiedDiffIntoFileChunks(`${fileA}\n${fileB}`);
    expect(chunks).toEqual([fileA, fileB]);
  });
});

describe("groupDiffChunksByBudget", () => {
  it("returns an empty array for empty input", () => {
    expect(groupDiffChunksByBudget([], 100)).toEqual([]);
  });

  it("packs all chunks into one batch when they fit under the budget", () => {
    const chunks = ["aaa", "bbb", "ccc"];
    expect(groupDiffChunksByBudget(chunks, 100)).toEqual(["aaa\nbbb\nccc"]);
  });

  it("splits into multiple batches when combined length exceeds the budget", () => {
    const chunks = ["a".repeat(10), "b".repeat(10), "c".repeat(10)];
    const batches = groupDiffChunksByBudget(chunks, 15);
    expect(batches).toEqual(["a".repeat(10), "b".repeat(10), "c".repeat(10)]);
  });

  it("groups chunks that fit together into the same batch", () => {
    const chunks = ["a".repeat(5), "b".repeat(5), "c".repeat(5)];
    const batches = groupDiffChunksByBudget(chunks, 11);
    expect(batches).toEqual(["aaaaa\nbbbbb", "ccccc"]);
  });

  it("puts an oversized single chunk in its own batch rather than dropping it", () => {
    const chunks = ["small", "x".repeat(50)];
    const batches = groupDiffChunksByBudget(chunks, 10);
    expect(batches).toEqual(["small", "x".repeat(50)]);
  });

  it("accounts for the newline join cost between chunks", () => {
    // "aaaaa" (5) + "\n" (1) + "bbbbb" (5) = 11, exactly the budget
    const chunks = ["a".repeat(5), "b".repeat(5)];
    expect(groupDiffChunksByBudget(chunks, 11)).toEqual(["aaaaa\nbbbbb"]);
    // one char over budget forces a split
    expect(groupDiffChunksByBudget(chunks, 10)).toEqual(["aaaaa", "bbbbb"]);
  });
});

describe("splitUnifiedDiffIntoFileChunks (strict)", () => {
  const modified = [
    "diff --git a/a.ts b/a.ts",
    "index abc..def 100644",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,1 +1,1 @@",
    "-old",
    "+new",
  ].join("\n");

  function parseError(fn: () => unknown): DiffParseError {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(DiffParseError);
      return error as DiffParseError;
    }
    throw new Error("expected DiffParseError");
  }

  it("returns the same chunks as lenient mode for a well-formed diff", () => {
    const other = modified.replaceAll("a.ts", "b.ts");
    const diff = `${modified}\n${other}\n`;
    expect(splitUnifiedDiffIntoFileChunks(diff, { strict: true })).toEqual(
      splitUnifiedDiffIntoFileChunks(diff),
    );
  });

  it("still returns [] for empty input", () => {
    expect(splitUnifiedDiffIntoFileChunks("", { strict: true })).toEqual([]);
  });

  it("accepts hunkless chunks for binary, mode, rename, and empty-file changes", () => {
    const hunkless = [
      ["diff --git a/i.png b/i.png", "Binary files a/i.png and b/i.png differ"],
      ["diff --git a/b.bin b/b.bin", "GIT binary patch", "literal 4"],
      ["diff --git a/run.sh b/run.sh", "old mode 100644", "new mode 100755"],
      [
        "diff --git a/old.ts b/new.ts",
        "similarity index 100%",
        "rename from old.ts",
        "rename to new.ts",
      ],
      [
        "diff --git a/c.ts b/d.ts",
        "similarity index 100%",
        "copy from c.ts",
        "copy to d.ts",
      ],
      ["diff --git a/e.txt b/e.txt", "new file mode 100644", "index 0..e69de"],
      ["diff --git a/f.txt b/f.txt", "deleted file mode 100644"],
    ].map((lines) => lines.join("\n"));
    expect(
      splitUnifiedDiffIntoFileChunks(hunkless.join("\n"), { strict: true }),
    ).toEqual(hunkless);
  });

  it("ignores blank lines before the first file header", () => {
    expect(
      splitUnifiedDiffIntoFileChunks(`\n  \n${modified}`, { strict: true }),
    ).toEqual([modified]);
  });

  it("throws no-file-headers instead of falling back to --- headers", () => {
    const stripped = modified.split("\n").slice(2).join("\n");
    expect(splitUnifiedDiffIntoFileChunks(stripped)).toHaveLength(1);
    const error = parseError(() =>
      splitUnifiedDiffIntoFileChunks(stripped, { strict: true }),
    );
    expect(error.reason).toBe("no-file-headers");
    expect(error.name).toBe("DiffParseError");
    expect(error.chunkIndex).toBeUndefined();
  });

  it("throws no-file-headers for unrecognized text", () => {
    const error = parseError(() =>
      splitUnifiedDiffIntoFileChunks("not a diff", { strict: true }),
    );
    expect(error.reason).toBe("no-file-headers");
  });

  it("throws leading-garbage for text before the first file header", () => {
    const error = parseError(() =>
      splitUnifiedDiffIntoFileChunks(
        `warning: CRLF will be replaced\n${modified}`,
        {
          strict: true,
        },
      ),
    );
    expect(error.reason).toBe("leading-garbage");
  });

  it("throws empty-chunk with the index of a truncated file chunk", () => {
    const truncated = "diff --git a/z.ts b/z.ts\nindex abc..def 100644";
    const error = parseError(() =>
      splitUnifiedDiffIntoFileChunks(`${modified}\n${truncated}`, {
        strict: true,
      }),
    );
    expect(error.reason).toBe("empty-chunk");
    expect(error.chunkIndex).toBe(1);
    expect(error.message).toContain("diff --git a/z.ts b/z.ts");
  });

  it("is lenient when strict is false or omitted", () => {
    expect(
      splitUnifiedDiffIntoFileChunks("not a diff", { strict: false }),
    ).toEqual(["not a diff"]);
  });
});

describe("splitUnifiedDiffIntoFileChunks line endings", () => {
  const crlf = (lines: string[]) => lines.join("\r\n");
  const fileA = crlf([
    "diff --git a/a.txt b/a.txt",
    "index abc..def 100644",
    "--- a/a.txt",
    "+++ b/a.txt",
    "@@ -1,1 +1,1 @@",
    "-old",
    "+new",
  ]);
  const fileB = crlf([
    "diff --git a/b.txt b/b.txt",
    "index abc..def 100644",
    "--- a/b.txt",
    "+++ b/b.txt",
    "@@ -1,1 +1,1 @@",
    "-x",
    "+y",
  ]);

  it("preserves CRLF line endings in lenient mode", () => {
    const diff = `${fileA}\r\n${fileB}\r\n`;
    const chunks = splitUnifiedDiffIntoFileChunks(diff);
    expect(chunks).toHaveLength(2);
    expect(chunks.join("\n")).toBe(diff);
    expect(chunks[1]).toContain("+y\r\n");
  });

  it("preserves CRLF line endings when falling back to --- headers", () => {
    const stripped = [fileA, fileB]
      .map((file) => file.split("\r\n").slice(2).join("\r\n"))
      .join("\r\n");
    const chunks = splitUnifiedDiffIntoFileChunks(stripped);
    expect(chunks).toHaveLength(2);
    expect(chunks.join("\n")).toBe(stripped);
  });

  it("preserves CRLF line endings in strict mode", () => {
    const diff = `${fileA}\r\n${fileB}`;
    const chunks = splitUnifiedDiffIntoFileChunks(diff, { strict: true });
    expect(chunks).toHaveLength(2);
    expect(chunks.join("\n")).toBe(diff);
  });

  it("preserves mixed line endings exactly", () => {
    const diff = `${fileA}\n${fileB.replaceAll("\r\n", "\n")}\r\n`;
    expect(splitUnifiedDiffIntoFileChunks(diff).join("\n")).toBe(diff);
  });

  it("trims the trailing CR from the header in strict-mode error messages", () => {
    const truncated = "diff --git a/z.txt b/z.txt\r\nindex abc..def 100644";
    expect(() =>
      splitUnifiedDiffIntoFileChunks(`${fileA}\r\n${truncated}`, {
        strict: true,
      }),
    ).toThrow("File chunk 2 (diff --git a/z.txt b/z.txt) has no hunks");
  });
});
