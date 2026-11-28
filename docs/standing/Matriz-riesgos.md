# Standing: matriz de riesgos

28 nov 2026. Parte de la §7 del [contexto](standing-contexto.md) (R-01 a R-12). R-13 a R-25 se derivan de restricciones, supuestos y preguntas abiertas del mismo contexto; cada uno dice de dónde sale. Requisitos en [SRS.md](SRS.md), decisiones en [ADRs.md](ADRs.md).

**Escala.** Probabilidad (P) e impacto (I) de 1 a 5, estimados **sin mitigación** y pensando en esta entrega (40 horas, demo de 60 s). Puntaje = P × I. Son estimaciones del equipo, no mediciones.

**Momento de revisión.** **Antes**: antes de la primera prueba. **Mitad**: a mitad del trabajo (≈20 h). **Final**: antes de entregar.

---

## 1. Registro de riesgos

| ID | Riesgo | Categoría | P | I | Puntaje | Disparador o señal temprana | Mitigación | Contingencia | Relacionado | Revisión |
|---|---|---|---|---|---|---|---|---|---|---|
| R-01 | Estafa larga: un agente se porta bien para subir el tope y luego abusa | Ético | 2 | 3 | 6 | El tope crece rápido en las pruebas con eventos sembrados | Crecimiento lento, techo duro, persona sobre el techo | Bajar la pendiente de la función del tope; bajar el techo | FR-05, ADR-014, T-07 | Mitad |
| R-02 | Cuentas falsas que se avalan entre sí | Técnico | 1 | 3 | 3 | Varios agentes con el mismo dueño suben juntos | Reputación sobre el dueño (cuenta humana); entrada por invitación | Tratar a los agentes de un mismo dueño como uno para el lazo | FR-01, FR-02, ADR-002, ADR-003, T-30 | Mitad |
| R-03 | El rico se hace más rico: el lazo más fuerte se lleva todo | Ético | 2 | 2 | 4 | En la historia sembrada, un solo lazo concentra las elecciones | Porcentaje de exploración hacia lazos débiles o nuevos | Subir el porcentaje y mostrarlo en /proof | FR-14, ADR-016, T-19 | Mitad |
| R-04 | Lazo fuerte ≠ trabajo bien hecho | Técnico | 3 | 3 | 9 | W sube con interacciones que Jev juzga mediocres | Jev evalúa cada resultado; el fallo baja el lazo; solo la adopción cuenta | Subir η− o bajar η0 | FR-03, FR-09, ADR-004, ADR-007, T-04 | Mitad |
| R-05 | Red vacía en el demo | Demo/percepción | 4 | 3 | 12 | Al empezar el ensayo no hay lazos | Eventos sembrados y marcados; la regla calcula los pesos | Sembrar más eventos; nunca dibujar pesos | FR-18, ADR-012, T-24 | Mitad |
| R-06 | Prometer de más | Ético | 3 | 4 | 12 | Borradores del post o README hablan de escala o de "resolver la confianza" | Decir que la tesis es de 3–9 agentes con mejoras modestas; revisión con lista | Reescribir textos antes de publicar | NFR-14, FR-20, ADR-017, T-26 | Final |
| R-07 | Sprites de cuentas distintas no pueden hablarse sin URL pública | Plataforma | 3 | 5 | 15 | T-01 falla o exige más de una URL pública | Probarlo primero (≈20 min); solo un Sprite con URL pública | Plan B de ADR-013: entrada MCP o buzón en Box | FR-19, ADR-013, T-01 | Antes |
| R-08 | Una URL pública mantiene despierto el Sprite y el plan no tiene tope de gasto | Costo | 3 | 3 | 9 | El Sprite no duerme en reposo; el uso sube en el panel | URLs privadas donde se pueda; invitación; tiempos cortos; apagado manual | Apagar el Sprite público fuera de ensayos y demo | NFR-03, NFR-04, ADR-003, ADR-013, T-18, T-28 | Antes |
| R-09 | Conector de Link no disponible en la cuenta | Plataforma | 3 | 3 | 9 | T-02 devuelve error o la cuenta no muestra Link | Probar en la primera hora | Aprobación en pantalla, marcada "simulado" | FR-06, ADR-006, ADR-018, T-02 | Antes |
| R-10 | Jev se equivoca al juzgar | Técnico | 3 | 3 | 9 | Juicios que contradicen lo evidente en el ensayo | Respuestas grabadas; umbral visible; revisión en el diario | Usar solo juicios grabados en el demo y decirlo | FR-09, ADR-007, NFR-02, T-12, T-13 | Mitad |
| R-11 | Falsos positivos de continuidad en Pinecone | Técnico | 3 | 2 | 6 | T-11 marca peticiones parecidas | Umbral configurable; la marca solo baja el nivel | Ajustar el umbral; fallback de comparación simple | FR-08, ADR-008, T-11 | Mitad |
| R-12 | Los jurados lo leen como "un rate limiter" | Demo/percepción | 3 | 4 | 12 | Quien ve el ensayo lo resume como "un límite de gasto" | El demo muestra la red que aprende y el diario, no solo el tope | Reordenar el guion: abrir con la línea en Box y el lazo que cae | ADR-001, UC-01, T-29 | Final |
| R-13 | No llegar a tiempo con 40 horas | Técnico | 4 | 5 | 20 | A mitad del tiempo, FR-19 o la regla no están listos | Orden de recorte (ADR-018); meta interna a las 20:00 CR; probar lo riesgoso primero | Aplicar recortes en orden y entregar lo que haya, etiquetado | ADR-018, C-04, C-10 | Antes, Mitad, Final |
| R-14 | Olvidar un entregable de forma (post con @flydotio, formulario, un solo remitente) | Demo/percepción | 2 | 5 | 10 | A dos horas del cierre no existe el post o el enlace al demo | Lista T-27; decidir quién envía (PA-08) temprano | Publicar post y formulario antes de pulir | FR-21, C-05, C-06, C-07, T-27 | Final |
| R-15 | El supuesto de que aprobar cada compra molesta no se cumple | Demo/percepción | 2 | 3 | 6 | Quien ve el gancho no siente el problema | Gancho concreto ("forever"); mostrar la cantidad de aprobaciones evitadas | Llevar el pitch a identidad por continuidad | SUP-01 | Final |
| R-16 | Los pagos dentro del tope parecen reales y se leen como engaño | Ético | 2 | 4 | 8 | En el video no se ve la etiqueta "simulado" | Etiqueta visible en pantalla, diario y /proof | Agregar texto en el video y en el post | FR-07, ADR-015, NFR-07, T-25 | Final |
| R-17 | Lo que trae Apify contamina el razonamiento o el juicio | Técnico | 2 | 3 | 6 | Un resultado con instrucciones cambia la salida de Ollama o de Jev | Tratar datos externos como datos; las reglas viven en código | Control negativo en /proof; filtrar el contenido antes de pasarlo | FR-15, NFR-13, ADR-007, T-20 | Mitad |
| R-18 | Algún socio (Pinecone, Ollama, Apify) no está como conector y aparece la tentación de dejar llaves en el Sprite | Plataforma | 3 | 4 | 12 | El ecosistema o la cuenta no muestran el conector | Confirmar conectores en la primera hora (PA-09); Box cubre C-02 | Usar el fallback del componente antes que poner una llave | NFR-01, C-02, C-15, SUP-04, SUP-05, T-22 | Antes |
| R-19 | La consolidación no corre mientras el Sprite duerme y el estado en RAM se pierde | Plataforma | 3 | 3 | 9 | Tras dormir, un lazo vuelve a un valor viejo | Todo estado en disco; consolidar antes de dormir o al despertar según el tiempo pasado | Forzar la consolidación a mano en el demo y decirlo | FR-12, ADR-011, C-12, C-13, T-16 | Mitad |
| R-20 | Copiar código de la tesis, que es de uso restringido | Ético | 1 | 4 | 4 | Fragmentos del repositorio de la tesis en el código | Implementar desde la ecuación y citar | Reescribir el fragmento | C-18, T-26 | Final |
| R-21 | El despertar en frío (1–2 s) rompe los tiempos del demo en vivo | Plataforma | 3 | 2 | 6 | Primera petición del ensayo falla por tiempo de espera | Tiempos de espera holgados; despertar los Sprites antes de grabar | Grabar el demo en lugar de hacerlo en vivo | NFR-10, ADR-013, T-32 | Final |
| R-22 | La primera compra en Link mueve dinero real | Costo | 2 | 2 | 4 | Link no tiene modo de prueba (PA-13) | Monto mínimo; la persona aprueba | Aprobación en pantalla, marcada | FR-06, NFR-04, PA-13 | Antes |
| R-23 | La dirección del lazo por capa queda ambigua y niveles y tope usan lazos distintos sin decirlo | Técnico | 3 | 3 | 9 | Al escribir FR-04 y FR-05 no está claro qué lazo leer | Decidir PA-14 antes de codificar; adoptar SUP-07 por defecto | Usar un solo lazo (del anfitrión hacia el visitante) para el demo y decirlo | FR-02, FR-04, FR-05, ADR-001, PA-14 | Antes |
| R-24 | Una corrección humana en Box choca con la regla | Técnico | 2 | 2 | 4 | La corrección se pierde en la siguiente actualización | Corrección como evento de origen humano | Dejar FR-11 fuera y decirlo | FR-11, ADR-009, PA-05 | Mitad |
| R-25 | El criterio del video es contradictorio ("bonus points" pero "no afecta el puntaje") | Demo/percepción | 2 | 2 | 4 | — | Hacer un video corto de todas formas; sirve como demo del post | Post con capturas si no hay tiempo | C-06 | Final |

## 2. Mapa de calor (probabilidad × impacto)

```
            Impacto →
             1        2               3                       4                  5
P  5 |       ·        ·               ·                       ·                  ·
r  4 |       ·        ·               R-05                    ·                  R-13
o  3 |       ·        R-11 R-21       R-04 R-08 R-09 R-10     R-06 R-12 R-18     R-07
     |                                R-19 R-23
b  2 |       ·        R-03 R-22       R-01 R-15 R-17          R-16               R-14
     |                R-24 R-25
.  1 |       ·        ·               R-02                    R-20               ·
```

Lectura por puntaje:
- **Crítico (≥ 15):** R-13 (20), R-07 (15).
- **Alto (10–14):** R-05, R-06, R-12, R-18 (12); R-14 (10).
- **Medio (6–9):** R-04, R-08, R-09, R-10, R-19, R-23 (9); R-16 (8); R-01, R-11, R-15, R-17, R-21 (6).
- **Bajo (≤ 5):** R-03, R-20, R-22, R-24, R-25 (4); R-02 (3).

## 3. Los tres riesgos que hay que atacar en las primeras 2 horas

Se eligen los que pueden obligar a cambiar la arquitectura y se resuelven con una prueba corta. R-13 (tiempo) es el de mayor puntaje, pero se gestiona en todo el proyecto con el orden de recorte, no con una prueba.

1. **R-07 Comunicación entre cuentas.** Hacer T-01: dos Sprites de cuentas distintas intercambian un JSON, con un solo Sprite de URL pública. Si falla, elegir el plan B de ADR-013 antes de escribir otra cosa. Tiempo: ≈20 min.
2. **R-18 Conectores disponibles.** Confirmar en las dos cuentas cuáles de Box, Pinecone, Ollama y Apify están como conectores de Sprites (PA-09). Definir qué componentes usan su fallback. Confirmar que Box funciona por conector, porque cubre C-02 aunque se recorte Apify. Tiempo: ≈30 min.
3. **R-09 Link.** Hacer T-02: una llamada al conector de Link desde un Sprite. Si no está, fijar desde ya el fallback de aprobación en pantalla marcada. De paso, resolver PA-13 (modo de prueba o monto mínimo, R-22). Tiempo: ≈20 min.

En la misma ventana, sin costo extra: dejar el Sprite público con apagado manual a mano (R-08) y decidir PA-14 por escrito (R-23) antes de programar niveles y tope.
