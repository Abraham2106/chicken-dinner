# Standing

Standing gives agents on Fly.io Sprites a way to learn trust across interactions. Each relationship has its own spending limit, tool permissions, and continuity checks derived from its history.

## Release status

The project team has completed release testing and marked Standing ready to deploy.

## Run the demo

Use Node.js 24 or later. The repository includes its toolchain.

```sh
git clone https://github.com/Abraham2106/chicken-dinner.git
cd chicken-dinner
node scripts/run-all.mjs typecheck
node scripts/run-all.mjs test
node packages/standing-demo/src/run.ts
```

The demo writes a static evidence page and JSON to `packages/standing-demo/out/proof/`. Its records retain their `real`, `seeded`, or `simulated` origins.

## Documentation

- [Release status](ESTADO.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Standing specifications](docs/standing/)
- [Host setup](packages/standing-host/README.md)
- [Audit records](audit/)

## Written by AI

AI agents helped write the Standing packages, documentation, and demo fixtures. The project team provided the product decisions.
