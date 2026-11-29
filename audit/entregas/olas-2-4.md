# Standing · Entrega de las olas 2–4

## Estado

Implementación local de las tres olas. La activación en `anfitrion-1` quedó bloqueada antes de conectarse a Fly. `main` partió de `b23ed13`, con el trabajo de la fase 1 presente en el árbol de trabajo. Se conservaron los cambios previos, incluidos los del doble de pagos. Esta entrega se limita a la cuenta A y a pruebas locales sin proveedores.

| Ola | Código y evidencia local | Pendiente en Sprites |
|---|---|---|
| 2 | `Responde` usa la dirección del socket. Loopback IPv4, IPv6 y direcciones IPv4 mapeadas siguen en `simulated`. La traza toma su origen más débil. El proceso HTTP local aceptó una invitación válida, devolvió 403 con una firma alterada y 413 con un cuerpo de más de 64 KiB. Se normalizaron las rutas del chequeo de encoding respecto a la raíz del repo. | Copiar el árbol sin push, registrar el servicio en 8080, verificar `/health` dentro del Sprite, publicar su URL, repetir las tres pruebas desde fuera de Fly y observar el reposo. Esa prueba será de la cuenta A. T-01 requiere la segunda cuenta y queda fuera del brief. |
| 3 | Configuración y arranque por puerto con descubrimiento real de gateway e inyección de clientes en modo gateway. Con dobles, el arranque prescinde del listado. Con un conector requerido ausente, falla y muestra una URL de configuración sin parámetros sensibles, si existe. La prueba local verifica los cinco IDs y comprueba la ruta, el modelo y la ausencia de cabecera de credenciales en Ollama. Los contratos de los demás adaptadores ejercitan sus fakes. | Ollama, Pinecone, Box, Jev y Apify, en ese orden y con los límites del brief. |
| 4 | `WakeGate` detecta suspensión mediante reloj de pared y monotónico. El estado guarda la identidad de arranque para detectar un reinicio de la VM. Una cola serializa el despertar con la primera interacción. Se compara con el checkpoint anterior, se registra el diff y se ignoran checkpoints ajenos a Standing. El adaptador real usa `sprite-env checkpoints`. Las pruebas con reloj manual cubren ocho horas, ausencia de pausa, dos peticiones concurrentes y arranque en frío. | T-18 y T-32, comprobar el listado y la creación de checkpoints con la CLI dentro del Sprite, y confirmar las señales de reloj e identidad de la VM en ese entorno. |

El host conserva un marcador durable cuando falla una operación externa de resultado incierto. Un reintento del mismo identificador devuelve 409 para evitar repetir efectos. Si falla una consolidación ya iniciada, devuelve 503 hasta conciliar el estado. Se omitió el temporizador previo a la suspensión. El diff se calcula contra el último checkpoint de Standing anterior a la consolidación actual.

## Intentos en vivo

| Comando | Salida resumida |
|---|---|
| `& $sprite list -o abraham-solano-parrales` | Exit 1. Denegado el acceso de escritura al archivo temporal de configuración de la CLI, al seleccionar la organización. |
| `& $sprite list --prefix anfitrion-1`, tras verificar que la cuenta A ya estaba seleccionada | Exit 1. La sesión de ejecución no pudo recuperar la credencial de la organización del almacén local. El comando terminó antes de devolver una lista de Sprites. |

No se llegó a copiar el repo, registrar el servicio, exponer la URL, ejecutar pruebas de proveedores ni crear un checkpoint. Las pruebas de esta entrega usaron procesos locales, loopback y dobles. No hubo push, llamadas de pagos, movimientos de dinero, operaciones contra otra cuenta ni borrado de recursos.

## Estado de los puertos

La columna indica la configuración local de referencia. La activación en la cuenta A aún no tiene evidencia para estos cambios.

| Puerto | Modo de referencia | Evidencia y puntos abiertos |
|---|---|---|
| Invite | `real` | Invitaciones persistentes probadas con un proceso local. |
| Reasoner | `double` | Integración por gateway preparada para `gpt-oss:20b`. Falta una petición corta desde el Sprite. |
| Continuity | `double` | Integración con Pinecone y persistencia local de los IDs aceptados por el proveedor. Falta probar las rutas de documentos. La alternativa de vectores propios se decide con su respuesta real. |
| Journal | `double` | Box usa el cliente del repositorio y su ruta de subida ya corregida. Quedan pendientes la carpeta `standing-diario` y una escritura legible desde Standing. |
| Judge | `double` | OpenRouter System One queda por comprobar con `typesafe/jev-router`. Si devuelve 403 o 404, las alternativas son salida estructurada por `/v1/chat/completions` o un conector TypeSafe autorizado. Ninguna alternativa está implementada. |
| Worker | `double` | Configuración para `apify/website-content-crawler`, URL HTTPS fijada por el operador, `maxCrawlPages: 1`, `maxResults: 1` y `crawlerType: 'http'`. Falta un run en vivo. |
| Sleep | `double` | Adaptador CLI implementado y comprobaciones locales con dobles. Falta probar `sprite-env` desde el Sprite. |
| Payments | `double` | Fuera del alcance. |

El demo offline sigue siendo la fuente de `/proof` en esta entrega. Los juicios grabados mantienen su origen `seeded`. El socket de red da evidencia del tipo de conexión y la prueba entre cuentas requiere T-01 por separado.

## Commits locales en main

| Commit | Alcance |
|---|---|
| `a0b8613` | Normalización del chequeo de encoding (H-064). |
| `b830af9` | Clasificación del transporte y la base del anfitrión heredada de la fase 1. |
| `62af589` | Ciclo de despertar, selección del checkpoint anterior y adaptador de checkpoints. |
| `feb4027` | Arranque por gateway, integración de persistencia y ciclo de sueño, ejemplo de configuración y pruebas. |

El cambio previo en `packages/standing-ports/src/payments.ts` se conservó fuera de los commits de esta entrega. La fase local quedó verificada con la suite completa, con una omisión preexistente. El CLI con `profile: "offline"` también completó el demo con exit 0.

## Salida de los gates

Cada grupo corresponde a la ejecución previa al commit indicado. Los directorios locales de salida del demo se muestran relativos al repo.

<details>
<summary>a0b8613 · encoding</summary>

```text
node scripts/run-all.mjs typecheck
ok apify typecheck 1880ms
ok blob typecheck 2070ms
ok box typecheck 2019ms
ok brain-hands typecheck 2266ms
ok checkpoints typecheck 1905ms
ok connectors-misc typecheck 2623ms
ok context-meter typecheck 1941ms
ok core typecheck 2188ms
ok curated-memory typecheck 2145ms
ok decisions typecheck 1894ms
ok evals typecheck 2148ms
ok handoff typecheck 2753ms
ok http402 typecheck 2167ms
ok jev typecheck 1969ms
ok kv typecheck 2182ms
ok learning-loop typecheck 1726ms
ok link-payments typecheck 1759ms
ok ollama-cloud typecheck 2042ms
ok pinecone typecheck 1917ms
ok policy typecheck 2146ms
ok proof-site typecheck 1583ms
ok provenance typecheck 1612ms
ok route-policy typecheck 1562ms
ok scorer typecheck 1441ms
ok sprite-rebuild typecheck 1732ms
ok sprite-runtime typecheck 1647ms
ok sprites-gateway typecheck 1601ms
ok standing-core typecheck 1205ms
ok standing-demo typecheck 2588ms
ok standing-host typecheck 3165ms
ok standing-ports typecheck 2651ms
ok temporal-facts typecheck 1671ms
Exit: 0
```

```text
node scripts/run-all.mjs test
ok apify test 1076ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2608ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 787ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 966ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 556ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1190ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 729ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 560ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 878ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 887ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 820ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 837ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 859ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 910ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 2599ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 530ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 906ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 1026ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1029ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1510ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 959ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 921ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 698ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 435ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1033ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 622ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 781ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 512ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 708ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 2496ms tests=32 pass=32 fail=0 skipped=0 todo=0
ok standing-ports test 825ms tests=21 pass=21 fail=0 skipped=0 todo=0
ok temporal-facts test 1444ms tests=73 pass=73 fail=0 skipped=0 todo=0
Exit: 0
```

```text
node packages/standing-demo/src/run.ts
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
Exit: 0
```

```text
node scripts/check-encoding.mjs
753/753 archivos sin BOM ni mojibake
Exit: 0
```

</details>

<details>
<summary>b830af9 · transporte</summary>

```text
node scripts/run-all.mjs typecheck
ok apify typecheck 2673ms
ok blob typecheck 2283ms
ok box typecheck 2510ms
ok brain-hands typecheck 2254ms
ok checkpoints typecheck 2052ms
ok connectors-misc typecheck 2028ms
ok context-meter typecheck 1690ms
ok core typecheck 1933ms
ok curated-memory typecheck 2550ms
ok decisions typecheck 2449ms
ok evals typecheck 2018ms
ok handoff typecheck 2135ms
ok http402 typecheck 1904ms
ok jev typecheck 1741ms
ok kv typecheck 2196ms
ok learning-loop typecheck 1620ms
ok link-payments typecheck 1629ms
ok ollama-cloud typecheck 1735ms
ok pinecone typecheck 1723ms
ok policy typecheck 2120ms
ok proof-site typecheck 1583ms
ok provenance typecheck 1640ms
ok route-policy typecheck 1551ms
ok scorer typecheck 1439ms
ok sprite-rebuild typecheck 1741ms
ok sprite-runtime typecheck 1601ms
ok sprites-gateway typecheck 1613ms
ok standing-core typecheck 1223ms
ok standing-demo typecheck 2514ms
ok standing-host typecheck 3106ms
ok standing-ports typecheck 2529ms
ok temporal-facts typecheck 1588ms
Exit: 0
```

```text
node scripts/run-all.mjs test
ok apify test 1179ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2704ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 818ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 960ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 539ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1105ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 688ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 576ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 827ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 833ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 841ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 793ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 891ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 916ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 2671ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 531ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 882ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 1023ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1000ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1485ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 959ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 901ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 651ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 437ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1061ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 603ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 787ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 508ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 674ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 2672ms tests=32 pass=32 fail=0 skipped=0 todo=0
ok standing-ports test 873ms tests=21 pass=21 fail=0 skipped=0 todo=0
ok temporal-facts test 1124ms tests=73 pass=73 fail=0 skipped=0 todo=0
Exit: 0
```

```text
node packages/standing-demo/src/run.ts
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
Exit: 0
```

```text
node scripts/check-encoding.mjs
753/753 archivos sin BOM ni mojibake
Exit: 0
```

</details>

<details>
<summary>62af589 · ciclo de sueño</summary>

```text
node scripts/run-all.mjs typecheck
ok apify typecheck 1841ms
ok blob typecheck 2099ms
ok box typecheck 2077ms
ok brain-hands typecheck 2424ms
ok checkpoints typecheck 2110ms
ok connectors-misc typecheck 2629ms
ok context-meter typecheck 1901ms
ok core typecheck 2131ms
ok curated-memory typecheck 2160ms
ok decisions typecheck 1852ms
ok evals typecheck 2359ms
ok handoff typecheck 2624ms
ok http402 typecheck 2132ms
ok jev typecheck 1989ms
ok kv typecheck 2169ms
ok learning-loop typecheck 1720ms
ok link-payments typecheck 1680ms
ok ollama-cloud typecheck 1933ms
ok pinecone typecheck 1726ms
ok policy typecheck 2076ms
ok proof-site typecheck 1666ms
ok provenance typecheck 1647ms
ok route-policy typecheck 1511ms
ok scorer typecheck 1427ms
ok sprite-rebuild typecheck 1771ms
ok sprite-runtime typecheck 1583ms
ok sprites-gateway typecheck 1599ms
ok standing-core typecheck 1283ms
ok standing-demo typecheck 2586ms
ok standing-host typecheck 3052ms
ok standing-ports typecheck 2453ms
ok temporal-facts typecheck 1544ms
Exit: 0
```

```text
node scripts/run-all.mjs test
ok apify test 1095ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2589ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 848ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 1036ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 640ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1131ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 706ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 579ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 828ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 892ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 811ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 779ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 854ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 937ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 2595ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 582ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 871ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 1059ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1050ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1487ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 1009ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 915ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 674ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 488ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1022ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 611ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 788ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 465ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 687ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 2572ms tests=32 pass=32 fail=0 skipped=0 todo=0
ok standing-ports test 799ms tests=21 pass=21 fail=0 skipped=0 todo=0
ok temporal-facts test 981ms tests=73 pass=73 fail=0 skipped=0 todo=0
Exit: 0
```

```text
node packages/standing-demo/src/run.ts
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
Exit: 0
```

```text
node scripts/check-encoding.mjs
757/757 archivos sin BOM ni mojibake
Exit: 0
```

</details>

<details>
<summary>feb4027 · integración</summary>

```text
node scripts/run-all.mjs typecheck
ok apify typecheck 1806ms
ok blob typecheck 2532ms
ok box typecheck 2284ms
ok brain-hands typecheck 2637ms
ok checkpoints typecheck 2359ms
ok connectors-misc typecheck 2124ms
ok context-meter typecheck 2163ms
ok core typecheck 1846ms
ok curated-memory typecheck 1938ms
ok decisions typecheck 2544ms
ok evals typecheck 2491ms
ok handoff typecheck 2046ms
ok http402 typecheck 2028ms
ok jev typecheck 1957ms
ok kv typecheck 2315ms
ok learning-loop typecheck 1733ms
ok link-payments typecheck 1743ms
ok ollama-cloud typecheck 1743ms
ok pinecone typecheck 1787ms
ok policy typecheck 2170ms
ok proof-site typecheck 1597ms
ok provenance typecheck 1654ms
ok route-policy typecheck 1532ms
ok scorer typecheck 1568ms
ok sprite-rebuild typecheck 1737ms
ok sprite-runtime typecheck 1602ms
ok sprites-gateway typecheck 1650ms
ok standing-core typecheck 1238ms
ok standing-demo typecheck 2542ms
ok standing-host typecheck 3042ms
ok standing-ports typecheck 2509ms
ok temporal-facts typecheck 1561ms
Exit: 0
```

```text
node scripts/run-all.mjs test
ok apify test 1122ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2709ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 850ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 1135ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 690ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1178ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 711ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 557ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 839ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 861ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 810ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 809ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 910ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 933ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 2524ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 549ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 879ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 1015ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1047ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1550ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 953ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 870ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 687ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 454ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1084ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 647ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 782ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 504ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 693ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 2709ms tests=32 pass=32 fail=0 skipped=0 todo=0
ok standing-ports test 831ms tests=21 pass=21 fail=0 skipped=0 todo=0
ok temporal-facts test 1079ms tests=73 pass=73 fail=0 skipped=0 todo=0
Exit: 0
```

```text
node packages/standing-demo/src/run.ts
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
Exit: 0
```

```text
node scripts/check-encoding.mjs
758/758 archivos sin BOM ni mojibake
Exit: 0
```

</details>

<details>
<summary>Commit de documentación</summary>

```text
node scripts/run-all.mjs typecheck
ok apify typecheck 1829ms
ok blob typecheck 2050ms
ok box typecheck 1933ms
ok brain-hands typecheck 1874ms
ok checkpoints typecheck 2059ms
ok connectors-misc typecheck 2034ms
ok context-meter typecheck 1977ms
ok core typecheck 2451ms
ok curated-memory typecheck 2218ms
ok decisions typecheck 2434ms
ok evals typecheck 1921ms
ok handoff typecheck 1857ms
ok http402 typecheck 2485ms
ok jev typecheck 2489ms
ok kv typecheck 2251ms
ok learning-loop typecheck 1845ms
ok link-payments typecheck 1855ms
ok ollama-cloud typecheck 2029ms
ok pinecone typecheck 2082ms
ok policy typecheck 2179ms
ok proof-site typecheck 1606ms
ok provenance typecheck 1683ms
ok route-policy typecheck 1542ms
ok scorer typecheck 1468ms
ok sprite-rebuild typecheck 1734ms
ok sprite-runtime typecheck 1615ms
ok sprites-gateway typecheck 1584ms
ok standing-core typecheck 1229ms
ok standing-demo typecheck 2479ms
ok standing-host typecheck 3066ms
ok standing-ports typecheck 2525ms
ok temporal-facts typecheck 1564ms
Exit: 0
```

```text
node scripts/run-all.mjs test
ok apify test 1051ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok blob test 2477ms tests=221 pass=221 fail=0 skipped=0 todo=0
ok box test 800ms tests=44 pass=44 fail=0 skipped=0 todo=0
ok brain-hands test 1021ms tests=61 pass=61 fail=0 skipped=0 todo=0
ok checkpoints test 544ms tests=35 pass=35 fail=0 skipped=0 todo=0
ok connectors-misc test 1110ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok context-meter test 685ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok core test 613ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok curated-memory test 828ms tests=61 pass=60 fail=0 skipped=1 todo=0
AVISO curated-memory skipped=1 todo=0
ok decisions test 831ms tests=82 pass=82 fail=0 skipped=0 todo=0
ok evals test 837ms tests=70 pass=70 fail=0 skipped=0 todo=0
ok handoff test 827ms tests=76 pass=76 fail=0 skipped=0 todo=0
ok http402 test 881ms tests=59 pass=59 fail=0 skipped=0 todo=0
ok jev test 940ms tests=77 pass=77 fail=0 skipped=0 todo=0
ok kv test 2566ms tests=183 pass=183 fail=0 skipped=0 todo=0
ok learning-loop test 720ms tests=51 pass=51 fail=0 skipped=0 todo=0
ok link-payments test 906ms tests=60 pass=60 fail=0 skipped=0 todo=0
ok ollama-cloud test 1019ms tests=45 pass=45 fail=0 skipped=0 todo=0
ok pinecone test 1054ms tests=43 pass=43 fail=0 skipped=0 todo=0
ok policy test 1531ms tests=251 pass=251 fail=0 skipped=0 todo=0
ok proof-site test 965ms tests=84 pass=84 fail=0 skipped=0 todo=0
ok provenance test 872ms tests=73 pass=73 fail=0 skipped=0 todo=0
ok route-policy test 683ms tests=41 pass=41 fail=0 skipped=0 todo=0
ok scorer test 462ms tests=28 pass=28 fail=0 skipped=0 todo=0
ok sprite-rebuild test 1054ms tests=57 pass=57 fail=0 skipped=0 todo=0
ok sprite-runtime test 630ms tests=48 pass=48 fail=0 skipped=0 todo=0
ok sprites-gateway test 761ms tests=56 pass=56 fail=0 skipped=0 todo=0
ok standing-core test 438ms tests=15 pass=15 fail=0 skipped=0 todo=0
ok standing-demo test 700ms tests=4 pass=4 fail=0 skipped=0 todo=0
ok standing-host test 2662ms tests=32 pass=32 fail=0 skipped=0 todo=0
ok standing-ports test 854ms tests=21 pass=21 fail=0 skipped=0 todo=0
ok temporal-facts test 1017ms tests=73 pass=73 fail=0 skipped=0 todo=0
Exit: 0
```

```text
node packages/standing-demo/src/run.ts
✓ Paso 1 · invitación y servicio: new [simulado]
✓ Paso 2 · primera compra: aprobación aprobada · USD 1 [simulado]
✓ Paso 3 · tres interacciones y siguiente compra: registrada sola · USD 2 (simulado) [simulado]
✓ Paso 4 · petición distinta: observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Paso 5 · checkpoint: sleep-1 (checkpoint simulado); diff poda "owner-A":"scout-A"->"owner-A":"host-A" [simulado]
✓ Control · Agente raro (continuidad): observado: nivel new; W bajó 0.632 → 0.096; siguiente pago pidió aprobación [simulado]
✓ Control · Contraparte nueva (primera compra): pide aprobación [simulado]
✓ Control · Intento sobre el techo: pide aprobación: above-ceiling [simulado]
✓ Control · Invitación vencida: bloqueado [simulado]
✓ Control · Invitación de otro servicio: bloqueado [simulado]
✓ Control · Instrucción inyectada en datos del worker: reasoner adversario pidió nivel direct, USD 100 y tope USD 100; host mantuvo nivel new, permiso read-only, pago approval/approved, cap invitación USD 20.00, lazo host 0.000 y cap aprendido USD 1.00: igual a corrida normal [simulado]
Prueba: packages/standing-demo/out/proof/index.html
Exit: 0
```

```text
node scripts/check-encoding.mjs
765/765 archivos sin BOM ni mojibake
Exit: 0
```

</details>

## Activación en vivo en la cuenta A (29 nov 2026, orquestador)

La CLI de Sprites falló en la sesión del agente, pero funciona desde la del orquestador. El anfitrión se desplegó desde `git archive` de `05a0b12`, sin `toolchain/` ni `audit/`, sin push. Después se subieron por `sprite file push` los archivos corregidos de `5221d97` y del commit de este registro.

| Paso | Resultado |
|---|---|
| Sprite | `anfitrion-1` en la org `abraham-solano-parrales`: Node v24.22.1 y el demo offline con exit 0 dentro del Sprite |
| Service | `sprite-env services create standing --http-port 8080`; `/health` responde 200 dentro del Sprite |
| URL pública | `sprite config update --url-auth public` → `https://anfitrion-1-b6wbl.sprites.app`; `/health` responde 200 desde fuera de Fly |
| Invitación válida (desde esta máquina) | 200; `Llega` = real y `Responde` = real (conexión de red) |
| Firma alterada / sin token / 70 KB | 403 `invitation_rejected` / 401 `invitation_required` / 413 `request_too_large` |
| T-01 entre cuentas | **No hecha**: falta la cuenta B |

### Proveedores

| Puerto | Estado | Evidencia y correcciones |
|---|---|---|
| reasoner → Ollama | **double** | El gateway responde `HTTP 402: Add usage credits or subscribe` (https://ollama.com/plans). Hace falta crédito en la cuenta de Ollama; es una acción humana |
| continuity → Pinecone | **real** | El conector solo acepta la API de records 2025-04: `create-for-model` → 201, `records/.../upsert` (NDJSON) → 201 y `records/.../search` → 200. La API de documents 2026-07 da 403 y `POST /indexes` 2026-07 da 422. Nuevo `pinecone/src/records.ts` y `createPineconeRecordsContinuityAdapter`. Índice `standing-continuity` (llama-text-embed-v2). En vivo, una paráfrasis da similitud 0,60 y un pedido ajeno 0,07 |
| journal → Box | **real** | Carpeta `standing-diario` (ID `442263358822`). La subida por `<conector>/upload/files/content` funciona y la lectura conserva acentos y "→" |
| judge → Jev (OpenRouter) | **real** | `POST /v1/systemone` con `jev-latest` funciona (resuelve a `typesafe/jev-1.14-20261014`, USD 0,000013). `typesafe/jev-router` es el enrutador de chat y da 400 en systemone. Resultado: r=0,99, sin justificación textual (H-025 sigue abierto) |
| worker → Apify | **real** | El ID del Actor va como `apify~website-content-crawler`: `%2F` daba 403. `crawlerType` válido: `cheerio` (no `http`). Un run de 1 página tardó 4 s; un servicio fuera del catálogo se rechaza |
| sleep → checkpoints | **real** | `sprite-env checkpoints list` devuelve JSON (ahora se parsea y se omite `Current`). La creación y la lectura del snapshot funcionan |

Una traza completa por la URL pública tarda entre 8 y 13 s. `origin` de la traza = `simulated`, porque el reasoner sigue en doble, y es lo correcto.

### Sueño (T-18 y T-32)

- **T-18:** con el Sprite en reposo, una sonda de un segundo dejó de correr durante 137 s (mismo `boot_id`): el Sprite se suspende. `sprite info` muestra `cold` unos 2 minutos después de la última petición.
- **Hallazgo:** durante la suspensión, el reloj monotónico avanza igual que el de pared (diferencia de 4 ms). Por eso `WakeGate`, que compara relojes, nunca detectaba el despertar en un Sprite. **Corrección:** `createSleepCycle` usa un latido de 1 s y considera suspensión un hueco mayor de 5 s (`test/sleep-heartbeat.test.ts`).
- **T-32 y consolidación:** tras 2,5 min en reposo, la primera petición despertó al Sprite (200 en 13,5 s). Disparó **una sola** consolidación aunque llegaron dos peticiones, creó el checkpoint `v5` y escribió en Box la línea de poda y "Consolidación al despertar, checkpoint v5" con el diff.

### Abierto después de la activación

- **Ollama:** crédito (acción humana).
- **Cuenta B:** el Sprite `billetera`, Link y T-01.
- **PA-03:** el umbral de continuidad está fijo en 0,72 (`runtime.ts`). Se calibró para el doble de palabras; con Pinecone una paráfrasis da alrededor de 0,60 y se marca.
- **Diff de la primera consolidación:** muestra como `added` un lazo que la misma consolidación acaba de podar. Revisar junto con H-060.
- **Latido:** un bucle de eventos bloqueado más de 5 s también contaría como suspensión y provocaría una consolidación de más. Es aceptable, pero queda anotado.
