// Where Ultra Agent runs keep what they find. A run is a swarm of agent
// sessions writing into ONE collection per person, in the database that
// person's own HydraDB key points to (never the app's database, and never
// behind HYDRADB_COLLECTION). The command-line runner in `scripts/swarm`
// uses the same values; change them in both places or not at all.

// Every finding from every run: the graph the explorer draws.
export const ULTRA_AGENT_COLLECTION = "ultra_agent";

// Run and session bookkeeping. Never drawn.
export const ULTRA_AGENT_OPS_COLLECTION = "ultra_agent_ops";

// A run's bookkeeping source in the ops collection is `run_<run>`, tagged
// `{ kind: "run", run, topic, status, itemCount, harness, startedAt }`.
export const ULTRA_AGENT_RUN_SOURCE_PREFIX = "run_";
export const ULTRA_AGENT_RUN_KIND = "run";
