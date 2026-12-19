import { readFileSync } from "node:fs";
import * as chunkingEntry from "../src/chunking";
import * as main from "../src/index";
import * as redactEntry from "../src/redact";

describe("lightweight subpath entry points", () => {
  it("re-exports the redaction helpers from the main entry", () => {
    expect(redactEntry.redactSecrets).toBe(main.redactSecrets);
    expect(redactEntry.DEFAULT_SECRET_PATTERNS).toBe(
      main.DEFAULT_SECRET_PATTERNS,
    );
    expect(Object.keys(redactEntry).sort()).toEqual([
      "DEFAULT_SECRET_PATTERNS",
      "redactSecrets",
    ]);
  });

  it("re-exports the chunking helpers from the main entry", () => {
    expect(chunkingEntry.splitUnifiedDiffIntoFileChunks).toBe(
      main.splitUnifiedDiffIntoFileChunks,
    );
    expect(chunkingEntry.groupDiffChunksByBudget).toBe(
      main.groupDiffChunksByBudget,
    );
    expect(chunkingEntry.DiffParseError).toBe(main.DiffParseError);
    expect(chunkingEntry.splitUnifiedDiffByPaths).toBe(
      main.splitUnifiedDiffByPaths,
    );
    expect(Object.keys(chunkingEntry).sort()).toEqual([
      "DiffParseError",
      "groupDiffChunksByBudget",
      "splitUnifiedDiffByPaths",
      "splitUnifiedDiffIntoFileChunks",
    ]);
  });

  it("maps each subpath in package.json exports", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    for (const name of ["redact", "chunking"]) {
      expect(pkg.exports[`./${name}`]).toEqual({
        types: `./dist/typings/${name}.d.ts`,
        import: `./dist/${name}.mjs`,
        require: `./dist/${name}.cjs`,
      });
    }
    expect(pkg.exports["."].require).toBe(`./${pkg.main}`);
  });
});
