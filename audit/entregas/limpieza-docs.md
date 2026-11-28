# Entrega: limpieza de documentación

Rama `silka/tk-bba984f9`, base `c0a1c76`.

## Cambios y hallazgos resueltos

- **H-014:** añadí `scripts/loc.mjs`, que cuenta líneas TypeScript no vacías en `src` y `test` por paquete y total; añadí el script raíz `loc` y dejé `npm run loc` en la regla 9 de `AGENTS.md`.
- **H-015:** actualicé `AGENTS.md` con las instrucciones de Standing y el toolchain local. Reemplacé las rutas absolutas en los 22 README que las contenían. No agregué scripts de build ni lint.
- **H-037:** añadí el README de `handoff`, basado en su API exportada, con comandos y límites observables en el código.
- **H-047:** quité los BOM de los dos README afectados y de `packages/standing-core/package.json`; corregí el texto mojibake de `packages/policy/README.md`.

## Verificaciones

`node scripts/loc.mjs` (salida):

```text
Paquete              src     test    total
apify               1617     1000     2617
blob                1735     1501     3236
box                 1304      436     1740
brain-hands         1572      804     2376
checkpoints         1144      427     1571
connectors-misc     1692     1212     2904
context-meter        968      825     1793
core                1309      685     1994
curated-memory      1544     1192     2736
decisions           1425      954     2379
evals               1539      944     2483
handoff             1167     1036     2203
http402             1018      921     1939
jev                 1110      854     1964
kv                  1748      942     2690
learning-loop       1022      701     1723
link-payments       1128     1070     2198
ollama-cloud        1285     1114     2399
pinecone            1796      840     2636
policy              2881     2125     5006
proof-site          1178      795     1973
provenance          1281     1097     2378
route-policy        1021      649     1670
scorer              1024      423     1447
sprite-rebuild      1293     1325     2618
sprite-runtime      1436      692     2128
sprites-gateway     1193      846     2039
standing-core        200       94      294
standing-demo        153       59      212
standing-host        217      159      376
standing-ports       125       43      168
temporal-facts        996      760     1756
TOTAL              39121    26525    65646
```

`node scripts/check-encoding.mjs`:

```text
68/68 archivos sin BOM ni mojibake
```

La comprobación pedida `grep -rn "C:/Users" AGENTS.md packages/*/README.md` no se pudo ejecutar porque `grep` no está instalado en este entorno PowerShell. Usé `rg -n -F 'C:/Users' AGENTS.md packages -g README.md`; no imprimió coincidencias (código 1, que significa que no encontró rutas).

`npm.cmd run typecheck`: terminó con código 0; todos los paquetes reportaron `ok`.

`npm.cmd test`: terminó con código 0; todos los paquetes reportaron `ok`. `curated-memory` reportó 60 pasados y 1 omitido, sin fallos.

`git diff --check`: terminó con código 0, sin errores de whitespace. Git emitió su aviso habitual de normalización LF/CRLF para `AGENTS.md`.

## LoC añadidas

Según `npm run loc`, total actual: 39,121 líneas en `src` y 26,525 en `test` (65,646 combinadas). El conteo cubre el monorepo, no solo esta entrega.
