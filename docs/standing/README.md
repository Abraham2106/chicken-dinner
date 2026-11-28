# Standing: documentación de la idea

Carpeta separada del código (`chicken-dinner/`). Aquí vive la definición de **Standing**, la entrega para Fly.io Hacksgiving 2026: una capa de confianza aprendida para agentes de dueños distintos en Fly.io Sprites.

> Today you approve every payment your agent makes, forever. With Standing you approve the first one. Trust grows with every good interaction, and shrinks the moment something goes wrong.

## Orden de lectura

| Archivo | Qué contiene |
|---|---|
| [standing-contexto.md](standing-contexto.md) | Fuente única: bases del hackatón, jurados, cronología de la idea, regla, demo, real frente a simulado, riesgos y preguntas |
| [SRS.md](SRS.md) | Requisitos: alcance, partes interesadas (J-xx, U-xx), restricciones (C-xx), supuestos (SUP-xx), FR-01 a FR-21, NFR-01 a NFR-14, demo de 60 s, pruebas T-01 a T-32, preguntas abiertas PA-01 a PA-14 |
| [ADRs.md](ADRs.md) | ADR-001 a ADR-018 en formato MADR |
| [Matriz-trazabilidad.md](Matriz-trazabilidad.md) | Necesidad → requisito → ADR → componente → prueba → riesgo → estado; tabla por jurado; huecos |
| [Matriz-riesgos.md](Matriz-riesgos.md) | R-01 a R-25 con puntaje, mapa de calor y los tres riesgos de las primeras 2 horas |
| [referencias/](referencias/) | Investigación inicial y tesis *Wired Together* (uso restringido: leer y citar) |

## Fechas clave

- Meta interna de entrega: domingo 29 nov 2026, 20:00 hora de Costa Rica.
- Corte oficial: medianoche PST del 29 nov (02:00 del lunes 30 en Costa Rica).
- Primera prueba (≈20 min): dos Sprites de cuentas distintas intercambian un JSON, y una llamada al conector de Link.
