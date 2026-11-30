# @chicken-dinner/standing-ports

Standing’s service ports return results with an explicit `origin`. Memory doubles run offline. Adapters use a client, transport, or storage implementation configured by the caller.

| Port | Offline implementation | Adapter |
|---|---|---|
| Invite | Instance-scoped HMAC invitations | File-backed invitations |
| Payments | Injected approval decisions and a simulated ledger | Link Payments |
| Continuity | Hashed bag-of-words vectors with cosine similarity | Pinecone |
| Judge | Required recordings | Jev |
| Journal | In-memory lines | Box |
| Worker | Datasets keyed by service | Apify |
| Reasoner | Deterministic template | Ollama Cloud |
| Sleep | In-memory snapshots | Checkpoint manager and FileStore |

Automatic payments are recorded as `simulated` (ADR-015). The Link adapter defaults to test cards and reports a simulated origin. Its explicit non-test mode requests a regular card. The memory invitation port recognizes only the tokens it issues. The local continuity port compares words. `sanitizeUntrusted` converts output into bounded text and marks instruction-like content as suspicious.

The Jev adapter uses textual rationale when the provider supplies one as `rationale`, `reasoning`, `explanation`, or `justification`. When System One returns scores and choices without an explanation, the adapter reports the absence of textual rationale.

The host passes a service catalog such as `{ search: 'read', edit: 'write' }` to both workers. Unknown services fail authorization. A read-only tier permits services marked `read`. The Apify worker checks authorization before starting the actor.

The Box adapter uploads one file per journal line and reads the dedicated journal folder in filename order. It supports separate files with `REVERT ...` or `CORRECT ...` commands, including the legacy spellings `REVERTIR` and `CORREGIR`. The adapter uses sequential files because the Box client exposes `uploadNewFile`. The checkpoint adapter saves the JSON and its index before creating a checkpoint, then uses the checkpoint metadata to locate that snapshot.

## Work remaining for the bulk phase

- Consider native Box file versions when the Box client supports them.
- Add durable storage for journal and sleep doubles if they need to survive process restarts.
- See the [project status](../../ESTADO.md) for the scope of live verification.
