# ADR-0013: No approximate vector index until a query uses it

## Status

Accepted (2026-12-26). Changes D11.

## Context

D11 put an HNSW index on `chunk_embeddings_1536` for workspaces with many passages. The benchmark later showed that no query uses it (0 of 15 cases, [`performance.md`](../scribe2/benchmarks/performance.md)): below 20,000 passages the search is exact, and above that the planner reads the passages of the workspace by primary key. What the index costs was not measured then. It showed when an end-to-end test needed 40 seconds for a CSV file:

| Local stack, same machine, similar load | With the index | Without it |
|---|---|---|
| Index 1 MB of text, 927 passages | 78 s | 22 s |
| Index a CSV file with 5,000 rows, 349 passages | 33 s | 16 s |
| Insert one embedding | 26 to 139 ms | 0.2 ms |
| Size of the embeddings table for 927 passages | 15 MB | 7.7 MB |

Each new vector is compared with many others to find its place in the graph, and one 1,536-dimensional vector fills most of a database page.

## Decision

Migration `0026` drops the index. The `ann` query stays as it is, because it is faster than `exact` for a large workspace also without the index.

## Consequences

- A document can be searched sooner, and its embeddings take half the space, which is what limits Neon's free tier (D20).
- Results do not change. The search was exact before.
- Exact search takes about 14 µs for each passage: 300 ms at 21,000. When a workspace gets near 20,000 passages, build the index again (`drizzle/rollback/0026_drop_unused_vector_index.down.sql`), together with a query that is shown to use it on Neon. Compare `halfvec` then, which halves the index.
- A half-precision index alone would not have helped: inserts took 41 to 88 ms with it.
