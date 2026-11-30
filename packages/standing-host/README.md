# @chicken-dinner/standing-host

The Standing host assembles the public APIs of `standing-core` and `standing-ports`. The entry point at `src/main.ts` serves the host, runs the wallet client, or starts the reproducible offline demo.

## Request flow

1. **Arrives.** Verify the invitation, service, visitor identity, owner, and expiry. Reject invalid requests before creating a relationship or running the worker.
2. **Checks continuity.** Compare the request with private relationship history. A continuity flag records an event and resets the request to tier `new`.
3. **Selects tier.** Read `W` from the host-to-visitor relationship. Reject services that require write access when the tier allows read-only access.
4. **Pays.** The visitor wallet decides before the worker runs. A pending or denied payment, or an amount above the invitation cap, stops the flow.
5. **Works.** Run the worker after approval or a recorded payment. Pass its output through `sanitizeUntrusted` and retain it as data.
6. **Reasons.** Give the reasoner the private history and sanitized data. The host derives access, spending, and learning decisions separately.
7. **Evaluates.** The judge evaluates the sanitized worker output and returns a score, failure flag, and rationale.
8. **Learns.** Append the host-to-visitor event to the host store.
9. **Records.** Write relationship, tier, and limit changes with their causes and origins.
10. **Responds.** Return the interaction trace with each step’s result, origin, and cause.

The host uses its outgoing relationship for continuity and tool permissions. The payer uses its outgoing relationship for its spending limit. The same interaction retains its ID, score, and failure outcome in both stores. Adoption describes receipt of the result on the corresponding side (PA-14, SUP-07).

`runNight` applies decay and pruning, then writes an event snapshot to the sleep port. The wake cycle compares that state with the prior Standing checkpoint (SUP-08).

## Run the HTTP host

From the repository root, copy `standing.config.example.json` to `standing.config.json` and run:

```sh
node packages/standing-host/src/main.ts serve --config standing.config.json
node packages/standing-host/src/main.ts invite --config standing.config.json --agent account-b/visitor --services catalog-search --cap 20 --days 7
```

Run `invite` in a private session and share the token out of band. `GET /health` reports availability. `POST /request` takes a Bearer token. The body limit is 64 KiB, with 60 requests per minute per authenticated invitation during the process lifetime.

Example wallet configuration:

```json
{"profile":"live","role":"wallet","agent":{"ownerId":"account-b","agentId":"visitor"},"hostUrl":"http://127.0.0.1:8080"}
```

Save a request with `interactionId`, `service`, and `requestText` in a JSON file. The optional fields are `amountUsd`, `requestedTool`, and `adopted`. Run `send --config wallet.json --request request.json` with the invitation on stdin. To revoke it, run `revoke --config standing.config.json` with the token on stdin. For the offline demo, use `{"profile":"offline"}` and run the `demo` command.

Use one `serve` process per private state directory. The server writes the interaction and its result together before acknowledging it. Retrying with the same invitation, visitor, ID, and content returns the stored response. Changing the content for the same ID returns HTTP 409. Invitations can be issued and revoked from a second process. The HTTP response step uses the socket address to distinguish loopback from network transport.

## Enable connectors

In the `live` profile, enable one port at a time and set its entry in `connectors`. Startup checks that the gateway lists the required provider and connection ID.

| Port | Settings |
|---|---|
| `reasoner` | `connectors.ollama`, `ollama.model` |
| `continuity` | `connectors.pinecone`, `pinecone.indexName` |
| `journal` | `connectors.box`, `box.folderId` |
| `judge` | `connectors[jev.provider]`, `jev.provider`, `jev.model` |
| `worker` | `connectors.apify`, `apify.actors`, operator-configured HTTPS `apify.startUrl` |
| `sleep` | `ports.sleep: "real"`, using `sprite-env` inside the Sprite |

A failed interaction that may have reached an external provider requires reconciliation. Retrying its ID returns HTTP 409. A failed consolidation with a stored start marker leaves the host returning HTTP 503 until the state is reconciled. Journal entries and checkpoints may contain private relationship data.

## Verification

Run `node toolchain/node_modules/typescript/bin/tsc -p packages/standing-host/tsconfig.json` and `node --test "packages/standing-host/test/**/*.test.ts"` from the repository root. See the [project status](../../ESTADO.md) for live evidence. The tier, continuity, and spending parameters remain provisional, and the caller declares adoption.
