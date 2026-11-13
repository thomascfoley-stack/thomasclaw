export interface UltraFindingRef {
  run: string;
  worker: number;
  pass: number;
}

// A finding is the app-knowledge source `f_<run>_<worker>_p<pass>`; HydraDB's
// relation evidence names its chunk, `f_<run>_<worker>_p<pass>_chunk_0000`.
// Run ids have no underscores, so the three parts split cleanly.
const FINDING_ID = /^f_([A-Za-z0-9-]+)_(\d{1,6})_p([12])(?:_chunk_\d+)?$/;

// The run, session and pass a piece of evidence came from; null for ids that
// aren't Ultra Agent findings.
export function parseFindingChunkId(
  id: string | null | undefined,
): UltraFindingRef | null {
  if (!id) return null;
  const match = FINDING_ID.exec(id.trim());
  if (!match) return null;
  const [, run, worker, pass] = match;
  if (!run || !worker || !pass) return null;
  return { run, worker: Number(worker), pass: Number(pass) };
}

// How a session is named on graph nodes and edges: "<run>:<worker>".
export function ultraSessionKey(ref: UltraFindingRef): string {
  return `${ref.run}:${ref.worker}`;
}
