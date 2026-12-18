/**
 * Lightweight entry point: `@mcarvin/smart-diff/chunking`.
 *
 * Exposes only the pure unified-diff chunking helpers so consumers that
 * batch diffs themselves don't load the git client or LLM provider code
 * bundled into the main entry point.
 */
export type {
  DiffParseErrorReason,
  SplitUnifiedDiffOptions,
} from "./ai/diffChunking.js";
export {
  DiffParseError,
  groupDiffChunksByBudget,
  splitUnifiedDiffIntoFileChunks,
} from "./ai/diffChunking.js";
export type { FileDiffChunk } from "./ai/diffPathPairing.js";
export { splitUnifiedDiffByPaths } from "./ai/diffPathPairing.js";
