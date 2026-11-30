# @chicken-dinner/standing-demo

A reproducible offline Standing demo that writes a static evidence page to `out/proof/`. Node.js 24 or later runs the TypeScript source directly.

```powershell
node packages/standing-demo/src/run.ts
node packages/standing-demo/src/run.ts --out $env:TEMP/standing-proof
node toolchain/node_modules/typescript/bin/tsc -p packages/standing-demo/tsconfig.json
node --test "packages/standing-demo/test/**/*.test.ts"
```

The demo exercises five steps and six negative controls. It writes `proof.json` and exits with code 1 when an observed result differs from the expected result. The judge loads recordings by `interactionId` from `fixtures/jev-recorded.json` and stops when a recording is missing. Standing replays the events in `fixtures/seed-events.json` to calculate relationship weights.

## Evidence labels

- **Real.** The local code runs the relationship rule, tiers, spending limits, continuity comparisons, consolidation, and network diff.
- **Seeded.** Prior events and recorded Jev judgments come from the fixtures.
- **Simulated.** Invitations, worker output, reasoning, journaling, checkpoints, Link payments, and transport use local doubles in this demo.

The continuity double compares words. The journal and checkpoint doubles keep data in memory. New relationships start at zero and first purchases require approval.

## Written by AI

AI agents wrote the code and fixtures and checked them against the repository requirements. The demo uses the public APIs of `standing-core`, `standing-ports`, and `standing-host`.

## Limits and live integration

The offline demo establishes policy behavior on fixed inputs. Cross-account transport and Link test-card approval require an independent live run. The referenced thesis studied networks of three to nine agents. The spending limit uses the provisional policy in `standing-core`. See the [deployment status](../../ESTADO.md) for live evidence.
