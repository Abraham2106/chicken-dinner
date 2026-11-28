# toolchain (vendorizado)

Copia mínima del toolchain que el repo necesita para `typecheck`, sin red y sin `npm install`:

- `node_modules/typescript` 5.9.3 (sin las carpetas de mensajes traducidos)
- `node_modules/@types/node` 24 y su dependencia `node_modules/undici-types`

Origen: `../toolchain` (instalado antes con npm). Se vendoriza porque la máquina de desarrollo y la verificación trabajan sin red (hallazgo H-002).
Las pruebas no necesitan nada de esto: corren con `node --test` y el type stripping nativo de Node ≥ 24.
