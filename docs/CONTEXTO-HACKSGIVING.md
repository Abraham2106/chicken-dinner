# Contexto: Fly.io Hacksgiving 2026 (brief para agentes delegados)

Investigado el 2026-11-27. Fuente principal: https://fly.io/hacksgiving/

## La hackathon
- Fechas: 23–29 nov 2026. **Cierre: antes de medianoche PST del domingo 29 nov.** Ganadores: martes 1 dic (por email).
- Requisito duro: **un agente que corre en Fly.io Sprites y usa al menos un connector.** Hecho durante la semana.
- Una entrada por persona. Se permite cualquier herramienta de IA.
- Entrega: (1) repo con el código, (2) demo publicada en X / Bluesky / LinkedIn / Reddit etiquetando @flydotio (un video da "puntos extra" pero no cambia la nota), (3) formulario de Google con link al código, al demo y 1–2 frases de qué hace el agente.
- Premios: Grand Prize $2,500 · Segundo $1,500 · "Weird Uncle Award" $1,000 (el agente más raro).
- Sin rúbrica publicada. Jueces de TypeSafe AI, Box, Fly.io, Pinecone, Ollama, Apify (los mismos sponsors con connector).
- Cómputo: plan Free de Fly ($5/mes de uso, hasta 3 Machines y 3 Sprites, 1 usuario).

## Sprites (lo que el agente necesita saber)
- MicroVM Linux persistente y aislada por hardware (Firecracker). 8 vCPU, 100 GB de disco ext4 persistente. Duerme al estar inactiva (warm ~30 s, luego cold); procesos y memoria no persisten tras cold, el disco sí.
- CLI `sprite`: `sprite login`, `sprite create --skip-console <nombre>`, `sprite use`, `sprite exec -- <cmd>`, `sprite console`, `sprite file push/pull`, `sprite url update --auth public`, `sprite checkpoint create|list`, `sprite restore vN`.
- Instalación Windows: `iwr https://sprites.dev/install.ps1 -useb | iex`.
- URL pública: `https://<sprite>-<org>.sprites.app`, enruta al puerto 8080 (o al `--http-port` de un service).
- Services (dentro del Sprite): `sprite-env services create web --cmd ... --http-port 8080`; reinician en crash y vuelven tras cold wake. No hay systemd. Los services NO mantienen despierto el Sprite (para eso, Tasks API vía `/.sprite/api.sock`).
- Checkpoints: snapshot del filesystem (no de procesos). `restore` es destructivo. No reemplazan git.
- Preinstalado: Node.js, Python, Go, Git, Claude Code, Codex, Gemini CLI, Cursor, etc.
- SDKs: JS `@fly/sprites`, Go `sprites-go`, Elixir; adaptadores Python (Pydantic AI, OpenAI Agents SDK, Google ADK).
- MCP remoto: `https://sprites.dev/mcp`.

## Connectors (requisito clave)
- Credencial guardada cifrada en la org; **el Sprite nunca ve el token**. Política deny-by-default (por prefijo de nombre o labels).
- Llamada desde el Sprite: `https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>` sin header Authorization. Listar: `curl -s https://api.sprites.dev/v1/gateway/list`.
- Se crean en el dashboard (Sprites → Connectors → Add) → **acción humana**.
- Sponsors/jueces: TypeSafe AI, Box, Fly.io Machines, Ollama Cloud, Pinecone, Apify. Otros útiles: Anthropic, OpenAI, OpenRouter, GitHub, Slack, AgentMail, Resend, Exa, Tavily, Firecrawl, Deepgram, AssemblyAI, ElevenLabs, Notion, Linear, Supabase, Neon, Upstash, Tigris, Custom API.
- Timeout del gateway: 120 s por request.

## Fly Machines (opcional)
- Para una landing/app pública "de producción": `fly launch --yes` → `fly deploy`. Escuchar en `0.0.0.0:8080`. Secretos con `fly secrets set`, nunca en `fly.toml`.
- Org objetivo: `abraham-solano-parrales`.
- El prompt oficial "Set me up on Fly.io and launch this project…" apunta a https://fly.io/agent-ready.md, que distingue Machines (deploy) de Sprites (agente personal). **Para Hacksgiving el agente debe vivir en un Sprite**; Machines solo como extra.

## Proyectos de referencia (entradas públicas)
| Repo | Idea | Stack | Connectors |
|---|---|---|---|
| tomcandev/hacksgiving-scout | Digest diario de hackathons como issue de GitHub | Python stdlib, service diario | GitHub |
| swarmdeepsea/do-over | Se hace checkpoint, prueba 3 "futuros", restaura el mejor y abre PR | Python + landing en fly.dev | GitHub |
| flujo-app/seagulled-sprites | "Todd" contrata Sprites trabajadores, juzga y despide | JavaScript | Gemini/Ollama, TypeSafe, Pinecone, Box, Slack |
| Daveboycyber/Alfred | Agente con política que limita gasto y tools | TypeScript, 20 tests | Custom API (xAI), Exa, Box |
| harshbhx/probate | Agentes de email que "mueren" y heredan aprendizaje | Python + TS, 500+ tests | varios |
| adamckirst/kai-hacksgiving | Transcribe grabaciones y extrae to-dos, MCP | TypeScript | Anthropic, AssemblyAI |

Patrones que se repiten: usar de verdad las features únicas de Sprites (checkpoint/restore, persistencia, crear Sprites hijos), demo en vivo en `*.sprites.app`, README con evidencia (video, capturas, métricas), tests, y varios connectors de sponsors.

## Stack recomendado
- **TypeScript sobre Node** (preinstalado en el Sprite) con un servidor HTTP ligero (Hono o Node `http`) como `sprite-env` service en el puerto 8080; estado en JSON/SQLite en el disco persistente.
- LLM vía connector (Anthropic, OpenAI u OpenRouter); 1–2 connectors de sponsors (Box, Pinecone, Apify, Ollama, TypeSafe) para sumar con los jueces.
- `@fly/sprites` si el agente crea/gestiona otros Sprites.
- Alternativa igual de válida: Python solo con stdlib (como hacksgiving-scout) si se quiere evitar instalaciones.

## Acciones que solo puede hacer el humano
- `fly auth login` / `sprite login` (aprobación en el navegador).
- Crear connectors con sus credenciales en el dashboard.
- Publicar el demo en redes y enviar el formulario de Google.
- Cualquier plan pago o tarjeta.
