# TASKS_BOARD.md — Tablero de coordinación

Última actualización: 2026-12-10. Rama base: `main` (commit `c0480906`).

## Bloqueo de archivos calientes
| Archivo | Bloqueado por | Desde |
|---|---|---|
| src-tauri/src/lib.rs | libre | — |
| src-tauri/src/backup.rs | libre | — |
| src/config/views/GeneralConfigView.tsx | libre | — |
| src-tauri/src/sales.rs | libre | — |
| src/ventas/components/NuevaVenta.tsx | libre | — |
| src/compras/components/NuevaCompra.tsx | libre | — |
| src/App.tsx | libre | — |
| src/shared/moduleHelp/moduleHelpContent.ts | libre | — |
| supabase/schema_ferre_pos_completo.sql | libre | — |
| scripts/check-sync-schema.mjs | libre | — |
| scripts/check-rust-panics.mjs | libre | — |
| scripts/check-rust-sql-mappers.mjs | libre | — |
| package.json, package-lock.json | libre | — |

## Línea base (T-01, 2026-12-09)
| Paso | Resultado |
|---|---|
| check:sync-schema | OK |
| check:rust-panics | FALLA: 54 hallazgos (incluye código de prueba, H-002) |
| check:rust-sql-mappers | FALLA: "consultas sin mapper central: register_sale" |
| check:tauri-blocking-work | OK (deuda 0) |
| check:frontend-lifecycle | OK |
| check:frontend-heavy-imports | OK |
| check:frontend (tsc) | OK |
| check:backend (cargo check) | OK |
| check:backend-tests (cargo test) | OK: 145 pruebas, 0 fallidas |
| build | OK |
Nota: `npm run qa` se detiene en el primer fallo (check:rust-panics). Los pasos de la lista se corrieron por separado.

## Sprint 1 — Base y coordinación
| Id | Tarea | Responsable | Estado | Archivos permitidos |
|---|---|---|---|---|
| T-01 | Línea base | Dev 1 | Hecho (ver tabla de línea base) | ninguno |
| T-02 | Corregir cifras y referencias en docs/arquitectura/00-overview.md, 01-stack-tecnologico.md y 04-seguridad.md | Antigravity | Hecho y auditado 2026-12-09 (3 archivos, condiciones 1-5 cumplidas). Pendiente: alinear cajas ASCII de 00-overview.md | docs/arquitectura/00-overview.md, docs/arquitectura/01-stack-tecnologico.md, docs/arquitectura/04-seguridad.md |
| T-03 | Higiene: .ai/planes/ en .gitignore | Dev 1 | Hecho en el árbol, sin commit | .gitignore |
| T-04 | Hallazgo I: restringir consolidado y stock crítico por sucursal | Antigravity | Cerrado 2026-12-10: mergeado en main por PR #3 (merge ea178a01; commit 9bf0fa00). En Windows: cargo test 149 pruebas OK y npm run qa OK (incluido build). Pendiente operativo, fuera de este tablero: respaldo de ferreteria.db en las tres sucursales, verificar grants de ADMIN, instalador de respaldo y prueba en matriz antes de instalar | src-tauri/src/lib.rs (get_inventario_consolidado: línea ~24297; get_stock_critico_sucursales: ~24361) |
| T-05 | Checker anti-panic: excluir código de prueba (#[cfg(test)] y #[test]) | Antigravity | Build hecho y verificado 2026-12-09. Quedan 5 hallazgos de producción (ver T-06) | scripts/check-rust-panics.mjs |
| T-06 | Eliminar unwrap/expect/panic! de producción que queden tras T-05 | Antigravity | Hecho 2026-12-10: check-rust-panics pasa (código 0). Pendiente de Dev 1: cargo test (146) y npm run qa en Windows, luego commit | según conteo tras T-05 |
| T-07 | target/ rastreado por git (48,428 archivos) | Dev 1 (decisión) | Recomendada: commit aparte. Lo ejecuta Dev 1 (H-001) | .gitignore, índice de git |
| T-08 | check:rust-sql-mappers: "register_sale" sin mapper central. Investigar si es falso positivo del checker o consulta real sin mapper | Antigravity (plan primero) | Build hecho y verificado 2026-12-09: check:rust-sql-mappers pasa (exit 0). Cerrar H-003 | scripts/check-rust-sql-mappers.mjs o src-tauri/src/sales.rs, según diagnóstico |
| T-11 | Auditoría completa del proyecto (solo lectura, sin cambios de código) | Antigravity | Pendiente de ejecutar. Prompt en .ai/planes/T-11.md | todo el repo; resultado en .ai/planes/T-11-resultado.md |
| T-12 | Críticos de seguridad parte 1: credenciales SMTP y respaldos versionados (A-01, A-11) | Antigravity (plan) / Dev 1 (rotación y git) | Mergeado en main por PR #4 (merge 5308bcd7). cargo test 150 OK en main. Rama borrada (local y remota). Luego: instalar en Matriz y Centro, la dueña rota la contraseña SMTP y la reingresa, y limpieza de Supabase con UPDATE aprobado. Lock de lib.rs, backup.rs y GeneralConfigView.tsx se libera al merge. Ver .ai/planes/T-12.md | .gitignore, src-tauri/src/backup.rs, src-tauri/src/email.rs, src/config/views/SincronizacionConfigView.tsx |
| T-13 | Auditoría del módulo de ventas (solo lectura, sin cambios de código) | Antigravity | Pendiente de ejecutar. Prompt en .ai/planes/T-13.md | ventas, caja, devoluciones, apartados, crédito, inventario (solo lectura); resultado en .ai/planes/T-13-resultado.md |
| T-14 | V-01: contabilidad de caja en devoluciones de venta (fase 1: pruebas que reproducen; fase 2 bloqueada por decisión de negocio) | Antigravity (pruebas) / Dev 1 (verificación en cortes) | Plan pendiente de revisión. Ver .ai/planes/T-14.md | src-tauri/src/sales.rs (solo módulo de pruebas en fase 1) |

## Plan aprobado (T-02, 2026-12-09) con estas decisiones
1. Módulos Rust: el grep de Antigravity da 30 declaraciones en `lib.rs:17-46`, pero `grep -c '^mod \|^pub mod '` da 31. Antes de editar, identifica la línea extra y reporta ambas cifras. La cifra del documento debe ser la verificada tras esa explicación.
2. Cifras de líneas Rust en 01-stack-tecnologico.md: usar cifras exactas con fecha de referencia ("al 2026-12-09"), no aproximadas.
3. 02-modelo-datos.md queda fuera de T-02 y pasa al backlog como T-09.
4. 04-seguridad.md: al documentar el revert, cita solo el commit `c0480906`. Antes de escribir que el bloqueo se introdujo en `0e3a0108`, verifícalo con `git show --stat 0e3a0108` (solo lectura).
5. Antes de editar, confirma con grep en supabase/schema_ferre_pos_completo.sql el número de CREATE TABLE (45), que el plan usa.

## Backlog
- Productos: ordenar los resultados de búsqueda por relevancia como el POS (hoy por descripción; "ajustable 15" deja PET-15X en la página 2) — detectado en OT-036.
- Búsqueda sin distinguir acentos (no existe normalización hoy) — OT-036.
- `cancelar_apartado_blocking` verifica la contraseña (bcrypt ~0.7 s) dentro de su transacción IMMEDIATE: mover la verificación antes, como en OT-033 (detectado en OT-033).
- Permitir que un cajero sin permiso de nivel de precio cobre una cotización vigente hecha a precio de mayoreo/distribuidor (hoy, con el permiso restringido, se rechaza) — detectado en OT-015.
- Validar precio_minimo_venta en la rama MANUAL (OT-015.md lo mencionaba; no existe hoy).
- Saldo a favor del cliente (devolución a crédito de una venta pagada) — pedido en OT-010 P-2.
- Devolución parcial en efectivo de una venta electrónica — OT-010 P-5.
- Empaquetar los iconos de Iconify dentro de la app (sin descarga desde api.iconify.design): el POS debe verse completo sin internet. Al hacerlo, quitar los 3 orígenes de Iconify de la CSP (detectado en OT-013).
- T-09: alinear docs/arquitectura/02-modelo-datos.md (53 tablas, deleted_at, SOFT_DELETE_TABLES, BACKUP_TABLES). Hay que revisar también 03, 05, 06 y 07.
- Dividir lib.rs por dominio (requiere ADR antes de empezar).
- Dividir NuevaVenta.tsx por subcomponentes.
- Decidir sobre ROL_ARQUITECTA.md: ignorar o mover fuera del repo.
- Revisar si catalogo.csv (rastreado) debe seguir en el repo.
- Agregar pruebas al frontend (hoy no hay vitest ni jest).

## Decisiones
- 2026-12-09: el bloqueo por inactividad se mantiene revertido (decisión del cliente, commit c0480906).

## Historial de PR
| PR | Rama | Título | Estado |
|---|---|---|---|
| — | — | (sin registros todavía) | — |

## Plan aprobado (T-05, 2026-12-09) con estas decisiones
1. Corregir en .ai/planes/T-05.md la frase "16 bloques #[cfg(test)] mod tests". La grep de referencia cuenta 16 archivos con #[cfg(test)], no bloques. Cuenta los bloques y reporta ambas cifras.
2. Corregir la línea "sales.rs y sales.rs" de la lista de hallazgos de producción.
3. El criterio de alcance debe contar llaves, no solo líneas. Ignorar llaves dentro de cadenas y comentarios. Si el parser no puede resolver un caso, el checker debe fallar con mensaje explícito, no excluir en silencio.
4. Mantener la lista de hallazgos de producción restantes como entrega para T-06.

## Plan aprobado (T-08, 2026-12-09) con estas decisiones
1. Opción A: falso positivo. Cambio en scripts/check-rust-sql-mappers.mjs, no en sales.rs.
2. El checker debe aceptar la delegación register_sale → query_producto_con_stock (sales.rs:325, products.rs:469) solo si query_producto_con_stock contiene map_producto_con_stock. No basta con relajar la regla: si la función delegada no contiene el mapper, el checker sigue fallando.
3. Las demás consultas de queriesUsingMapper deben seguir validándose igual.

## Hallazgos cerrados por auditoría
- H-003 (register_sale): falso positivo confirmado. Cierre tras build de T-08.
- H-002 (checker sin exclusión de pruebas): confirmado en código. Cierre tras build de T-05.

## Plan aprobado (T-06, 2026-12-09) con estas decisiones
1. lib.rs (pull_delta_table): antes de escribir el if let, verifica el tipo de cursor_col (Option<&str> u Option<String>) y revisa el bloque else que sigue. Si cursor_col se mueve al desempaquetar y el else lo usa después, el build debe usar cursor_col.as_deref() o pasar a referencia. No aceptes el compilador como prueba de equivalencia: lee el código y explica por qué el comportamiento es idéntico.
2. sales.rs (cancel_sale): el mensaje del AppError::Conflict debe ser idéntico al del guard de la línea 636. Conserva el orden: UPDATE cajas_sesiones (solo EFECTIVO) antes del INSERT en caja_movimientos.
3. Incluir la prueba mínima cancellation_with_refund_fails_without_open_cash_session. Cubre el guard de la línea 636, del que depende el unwrap eliminado. Con eso son 146 pruebas.
4. Bloqueos: lib.rs y sales.rs quedan bajo T-06 hasta cerrar. T-04 no inicia mientras tanto.
5. Verificación: check-rust-panics debe dar código 0; cargo check; cargo test con 146 pruebas en verde; check-rust-sql-mappers y check-tauri-blocking-work en verde.

## Corrección de T-06 (2026-12-09): fin de línea
- lib.rs y sales.rs quedaron con CRLF en el árbol. HEAD tiene LF (0 CR). Sin autocrlf, `git diff --stat` marca el archivo completo (lib.rs +68139/-68139 en esta vista). Con `--ignore-cr-at-eol` el cambio real es lib.rs +3/-4 y sales.rs con el bloque de cancel_sale y la prueba nueva.
- Acción: normalizar lib.rs y sales.rs a LF sin tocar nada más. Verificar que `git diff --stat` coincida con el cambio semántico. T-06 no cierra hasta que se cumpla.
- .gitignore tiene 2 líneas con CR por el Add-Content de Dev 1 (T-03). Se corrige en el commit de T-03.

## Plan aprobado (T-04, 2026-12-10) con estas decisiones
1. Archivos permitidos de T-04: src-tauri/src/lib.rs y src-tauri/src/authorization.rs (el helper authorized_branch_ids va en authorization.rs).
2. Comportamiento de SUPERADMIN con sucursal_id = None en get_stock_critico_sucursales: ve todas las sucursales. Cambia el comportamiento actual (hoy solo ve la suya). Aprobado: es coherente con la decisión "SUPERADMIN ve todas" y con el nombre del comando.
3. Regla de sucursal propia: un ADMIN siempre ve su propia sucursal además de los grants vigentes. Verificado en authorization.rs::user_can_access_branch_with_scope.
4. Fuera de T-04: el texto "en todas las sucursales" de InventarioConsolidadoView.tsx:197 y la guarda eliminado = 0 en la subconsulta de desglose. Se registran en backlog como T-10 si se decide tocarlos.
5. Antes de editar, verifica que inventario_sucursal tenga la columna eliminado, porque el plan la usa en el filtro.

## Plan de la Arquitecta (2026-12-11)
Tanda QA (0.5.0): ver `docs/qa/TRIAGE-QA-2026-12-12.md` (OT-032 a OT-045, decisión D-8: la caja nunca queda en negativo).
**Liberación:** ninguna sucursal tiene cambios aún; se instala una sola versión 0.5.0. Puerta de liberación y ensayo general en `docs/operacion/plan-liberacion-0.5.0.md` (objetivo: dom 10 ene 2027).
**D-19 (2026-12-16):** Ferre-POS es universal; toda regla de negocio variable es configurable por SUPERADMIN, con valor por defecto seguro; las invariantes de integridad no. Ver `docs/arquitectura/04-configurabilidad.md`.
Implementador desde 2026-12-15: **Gemini en Antigravity** (de 2026-12-12 a 2026-12-15 fue Claude Code) (lee AGENTS.md; permisos de git en `.claude/settings.json`). Equivalencias: Hydrogen → Sonnet · medium; Neon → Opus · medium/high/xhigh.
Deuda registrada en revisión de OT-012: `registrar_cambio` escribe con permiso de lectura de sucursal (→ OT-028); copia en línea de `stock_quantity` en `sales.rs:~693` (→ OT-026).
Fuente: `docs/arquitectura/02-roadmap.md` y `03-plan-de-trabajo.md`; órdenes en `docs/ordenes/`.
- T-11 y T-13: absorbidas en `docs/arquitectura/01-auditoria.md` (IDs F-xx).
- T-14: **reemplazada por OT-010**. El cambio sin commit en `cash.rs`/`sales.rs` se descarta (Etapa 0, paso 0.1).

| OT | Título | Ejecutor | Estado | Rama |
|---|---|---|---|---|
| OT-001 | Logs a archivo | Hydrogen · Medium | Fusionada (PR #8) | feat/OT-001-logs-archivo |
| OT-002 | Versión visible | Hydrogen · Low | Fusionada (PR #6) | feat/OT-002-version-visible |
| OT-003 | Pruebas de caracterización | Neon · High | Fusionada (PR #9) | test/OT-003-caracterizacion |
| OT-004 | Conciliación kárdex vs. stock | Neon · Medium | Fusionada | feat/OT-004-conciliacion-inventario |
| OT-005 | Sync compare-and-set | Neon · High | Fusionada (sale en 0.3.0) | fix/OT-005-sync-cas-marcado |
| OT-006 | Pull sin pérdidas + regla D-7 | Neon · High | Fusionada (sale en 0.3.0) | fix/OT-006-pull-sin-perdidas |
| OT-007 | Restauración segura | Neon · High | Fusionada (cierra 0.3.0) | fix/OT-007-restauracion-segura |
| OT-008 | Autorización de usuarios y sesión | Neon · Medium | Fusionada (sale en 0.4.0) | fix/OT-008-autorizacion-usuarios-sesion |
| OT-009 | Pago a proveedor en la caja correcta | Neon · High | Fusionada (2026-12-12). BLOQUEA la liberación de 0.4.0 hasta confirmar con la dueña de qué cajón sale el pago a proveedores (si es del cajero → OT-009b: elegir caja) | fix/OT-009-pago-proveedor-caja |
| OT-010 | Devoluciones y caja (plan primero) | Neon · Extra High | Fusionada. Instalación: las 4 PCs el mismo día con cajas cerradas (ver protocolo) | fix/OT-010-devoluciones-caja |
| OT-011 | Parser de montos | Neon · Medium | Fusionada (sale en 0.4.0) | fix/OT-011-parser-montos |
| OT-012 | Cambio físico atómico | Neon · Medium | Fusionada (sale en 0.4.0) | fix/OT-012-cambio-atomico |
| OT-013 | CSP y assetProtocol | Hydrogen · Medium | APROBADO con condición: prueba manual del build con la CSP (2026-12-12); sale en 0.4.0 | fix/OT-013-csp-asset-scope |
| OT-014 | `sincronizado = 0` + checker | Neon · Medium | Fusionada | fix/OT-014-sincronizado-faltante |
| OT-015 | Nivel de precio por rol | Neon · High | APROBADO (2026-12-12). Requiere ALTER en Supabase antes de instalar 0.4.0 | feat/OT-015-permiso-nivel-precio |
| OT-016 | Cuarentena de sync | Neon · High | Fusionada (sale en 0.3.0) | fix/OT-016-sync-cuarentena |
| OT-032 | Rendimiento POS (medir en release + carrito) | Claude · Opus high | Fusionada | perf/OT-032-rendimiento-pos |
| OT-033 | Error intermitente al guardar (IMMEDIATE) | Claude · Opus high | Fusionada | fix/OT-033-escrituras-immediate |
| OT-034 | Cotización un solo cobro | Claude · Opus high | Fusionada | fix/OT-034-cotizacion-un-solo-cobro |
| OT-035 | Caja nunca negativa (D-8) | Claude · Opus medium | Fusionada | fix/OT-035-caja-no-negativa |
| OT-036 | DUN y búsqueda por palabras en el POS | Claude · Opus medium | Fusionada | fix/OT-036-busqueda-dun |
| OT-038 | El carrito no se pierde (navegación y F8) | Gemini · Neon medium | Fusionada | fix/OT-038-carrito-persistente |
| OT-037 | Precio mínimo con autorización y avisos en el renglón (D-12) | Gemini · Neon high | Fusionada | fix/OT-037-precio-minimo |
| OT-041 | Login sin datos viejos y contraseñas mínimas (D-11) | Gemini · Neon medium | Fusionada | fix/OT-041-login-contrasenas |
| OT-046 | Refresco de precios, promociones y existencia en F4 en una consulta (D-9) | Gemini · Neon high | Fusionada | fix/OT-046-f4-precios-vigentes |
| OT-039 | Subtotal, IVA y total en ticket, vista y PDF de cotización (D-13) | Gemini · Neon medium | Fusionada | fix/OT-039-ticket-subtotal-iva |
| OT-040 | Artículo diverso fuera de inventario, conciliación y rentabilidad (D-14) | Gemini · Neon medium | Fusionada | fix/OT-040-articulo-diverso-reportes |
| OT-044 | Indicador financiero sin doble conteo, apartados liquidados y rótulos (D-15) | Gemini · Neon high | Fusionada: flujo por fecha de negocio, conciliación con Rentabilidad al centavo. Deuda: origen estructural PAGO_PROVEEDOR en caja (con OT-009b); auditar zona horaria de fechas de negocio | fix/OT-044-indicador-financiero |
| OT-043a | Validaciones fiscales y catálogos SAT: CP, RFC, régimen, clave de unidad (D-16) | Gemini · Hydrogen medium | Fusionada: catálogos únicos en validation.rs; también Clientes | fix/OT-043a-validaciones-sat |
| OT-043b | Textos, mensajes y detalles de interfaz (QA-02/08/11/56/61/63/64/65) | Gemini · Hydrogen medium | Fusionada: helper etiquetas.ts, menú persistente, autorizadores con SUPERADMIN | fix/OT-043b-textos-ui |
| OT-042 | Importación Truper: reimportar sin pisar costos, ambiguos, unidades SAT, granel, cifras (D-17) | Gemini · Neon high | Fusionada: costos intocables en existentes, 0 escrituras sin cambios, solo SUPERADMIN | fix/OT-042-importacion-truper |
| OT-048 | Filtros por día con hora local (no UTC): ~9 % de ventas caían en el día siguiente | Gemini · Neon medium | Fusionada: helper fechas.ts en 6 pantallas, dashboard y bitácora con localtime | fix/OT-048-dia-local |
| OT-049 | Ensayo de actualización desde la versión en producción (SQL único de Supabase, prueba de upgrade, protocolo) | Gemini · Neon high | Fusionada tras 2 revisiones: prueba desde el esquema real, 6 migraciones que no convergían corregidas | chore/OT-049-ensayo-actualizacion |
| OT-043c | Devoluciones, apartados, compras, Mermas, PIN y mayoreo: ajustes funcionales (D-18) | Gemini · Neon medium | Fusionada: los 14 s eran del arnés; cambio de apartado en bitácora sin esquema | fix/OT-043c-ajustes-funcionales |
| OT-031 | Doble clic sin duplicados: candado en interfaz e idempotencia por operacion_id (F-19) | Gemini · Neon high | Fusionada: 12 operaciones, pago a proveedor duplicaba en parciales | fix/OT-031-doble-clic-idempotencia |
| QA-R1 | QA de regresión 0.5.0 sobre build release (rol QA, verificación de los 65 hallazgos) | Gemini · Neon medium | APROBADO (2026-12-16): 49 resueltos, 3 parciales, 0 sin resolver, 0 nuevos Altos/Medios. Informe: docs/qa/INF-QA-REGRESION-0.5.0.md | (sin rama) |
| OT-047 | IVA en compras: costos configurables con o sin IVA y acredita IVA (D-10 → D-19) | Gemini · Neon high | Fusionada (paso 2): base interna con IVA, helper único costo_efectivo, CSV con selector por proveedor | fix/OT-047-paso2-costos-iva |
| OT-009b | Caja de origen del pago a proveedor en efectivo, configurable + origen PAGO_PROVEEDOR | Gemini · Neon high | Fusionada: 3 modos, D-8 en la caja de origen, esperado y corte idénticos | fix/OT-009b-pago-proveedor-configurable |
| OT-050 | Precio bajo mínimo, política de contraseñas y días de apartado configurables | Gemini · Neon medium | Fusionada: valores por defecto = comportamiento previo; pisos de contraseña en backend | feat/OT-050-reglas-configurables |
| OT-045 | POS usable desde 1366×768 (sin paginación del carrito) | Gemini · Neon medium | Fusionada: 6 renglones visibles, cobro sin barras; 50 renglones: 5.8 / 45 / 257 ms aceptados (sin virtualizar) | fix/OT-045-pos-1366 |
| QA-R2 | Regresión corta de OT-047, OT-009b, OT-050 y OT-045 sobre build release | Gemini · Neon medium | APROBADO (2026-12-16): 0 Altos/Medios, 2 Bajos (se corrigen en OT-051); 5.2 / 41 / 228 ms | (sin rama) |
| OT-051 | Rama de liberación 0.5.0: versión, CHANGELOG, Auditoría legible y en hora local | Gemini · Hydrogen medium | APROBADO (2026-12-17): instaladores NSIS 9.0 MB y MSI 15.1 MB; etiqueta v0.5.0 solo después del ensayo general | release/0.5.0 |
| OT-052 | Tema visual nuevo (estilo Smart Gym) y color de acento por empresa | Gemini · Neon medium | Fusionada (PR #50): tema Smart Gym, StatusChip, color de acento validado por contraste | feat/OT-052-tema-visual |
| OT-053 | Ajuste a mano de pantallas clave al tema nuevo (POS, Inicio, barra superior, cobro, tablas) | Gemini · Neon medium | APROBADO (2026-12-18, revisión 1): F4@50 95 ms, tecla 5.7 ms, agregar 46 ms; comparación completa de renglones en F4 (ventaRowSinCambios) | feat/OT-053-pantallas-clave |
| QA-R3 | Regresión visual y funcional corta después de OT-052/OT-053 | Gemini · Neon medium | APROBADO con 1 Medio (2026-12-18): funcional y visual OK; rendimiento 10.1 / 70 / 164 ms → OT-054. Informe: docs/qa/INF-QA-REGRESION-0.5.0-R3.md | (sin rama) |
| OT-054 | Rendimiento del POS tras el rediseño (QA-R3-01, A/B de 3 builds) + QA-R3-02/03 | Claude Code · Opus 5.5 medium | APROBADO (2026-12-18): sin regresión de código (A/B de 3 builds iguales, 38–41 ms con corriente); QA-R3 se midió en batería. Compras y Promociones corregidos | fix/OT-054-rendimiento-pos |
| OT-055 | Pulido del POS: encabezado sin sucursal/caja, ahorro junto al importe, columnas fijas, avisos flotantes | Claude Code · Opus 5.5 medium | APROBADO (2026-12-18): encabezados 0 px al cambiar unidad/presentación/nivel; líneas verdes = Ahorro del pie; A/B sin Premiere 41 vs 41.5 ms | feat/OT-055-pulido-pos |
| QA-R4 | Regresión corta con corriente sobre OT-054/OT-055 y venta completa (cierre de código 0.5.0) | Claude Code · Opus 5.5 medium | APROBADO con 1 Medio (2026-12-19): 9 de 11 puntos OK; ahorro del pie/ticket impreso ≠ guardado (QA-R4-01) → OT-056; 5.2 / 39 / 90 ms | (sin rama) |
| OT-056 | Un solo ahorro (solo promociones) en pie, ticket impreso desde lo guardado, reimpresión e Historial + QA-R4-02/03 | Claude Code · Opus 5.5 high | APROBADO (2026-12-19): 6 casos al centavo (renglón = pie = guardado = Historial = ticket del cobro = reimpresión); ticket del cobro desde lo guardado; 5.3 / 41 / 94 ms | fix/OT-056-ahorro-unico |
| OT-057 | Cotización con precio manual cobrada a otro precio (Alto) + candado de total_esperado en registrar_venta + descuento de cotización en nivel con promoción | Claude Code · Opus 5.5 high | APROBADO (2026-12-19): cotización $792.25 en las 4 formas de pago; candado total_esperado sin escrituras parciales; 9 pruebas de Rust nuevas (353) | fix/OT-057-cotizacion-total |
| OT-058 | Mayoreo por cantidad con cajas y renglones repetidos: POS y backend calculan lo mismo (Alto) | Claude Code · Opus 5.5 high | Siguiente | fix/OT-058-mayoreo-por-cantidad |
| OT-059 | Inventario: precio en promoción guardado como público (Alto) y precios de nivel por sucursal no guardados (Medio); consulta de detección | Claude Code · Opus 5.5 high | Pendiente (después de OT-058) | fix/OT-059-precios-inventario |

**Backlog 0.6.0 (de QA-R1, 2026-12-16):**
- QA-R1-01 unidad duplicada PIEZA/Pieza al importar (reutilizar sin distinguir mayúsculas).
- QA-R1-02 / QA-64 etiqueta CONSUMIDOR en la tabla de Clientes (usar etiquetas.ts).
- QA-R1-03 barra de progreso en importación Truper (5 min 38 s la primera vez).
- QA-40 avisar en el paso 0 de cancelación que no hay caja abierta para devolver efectivo.
- QA-49 crédito para cajera: pista de por qué no está disponible; pago mixto (decisión de producto).
- D-7 sin nube: en una instalación sin Supabase todas las filas quedan con sincronizado = 0 y la reimportación Truper las omite todas como "cambio local pendiente". Aplicar D-7 solo cuando el sync está configurado (relevante para vender el producto a otras ferreterías).
- IVA por sucursal en reportes de todas las sucursales: `branch_iva_porcentaje_or_default(None)` promedia el IVA; con sucursales de 16 % y 8 % (zona fronteriza) debe usar el IVA de la sucursal de cada venta.
- BusinessTable: estabilizar el value de RowNumberCtx (renderiza todas las celdas # en cada cambio) y no medir en updateHints en cada render (OT-054, mejora, no regresión).
- Qué cuenta como "ahorro" en ticket y reportes: solo promociones (0.5.0, OT-056) / más nivel de precio / más precio manual. Opción configurable (D-19) calculada en el backend (registrar_venta) para que lo guardado, lo impreso y lo sincronizado coincidan.
- Virtualización ligera del carrito del POS si aparecen carritos de más de 80 renglones (OT-045 midió 45 ms por renglón y 257 ms en F4 con 50).
