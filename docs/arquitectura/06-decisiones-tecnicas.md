# 06 — Decisiones Técnicas Documentadas

## 0. Fuente canónica monetaria: `*_centavos` la calcula el trigger de Supabase

**Contexto**: El schema `supabase/schema_ferre_pos_completo.sql` declara columnas `numeric(12,2)` (ej: `ventas.total`) y su contraparte `*_centavos` `bigint` (ej: `ventas.total_centavos`), y documenta que "la fuente canónica para sincronización monetaria es `*_centavos`". Sin embargo, **el escritorio nunca lee ni escribe esas columnas**:

- La SQLite local no tiene columnas `*_centavos` (`src-tauri/src/lib.rs` en `CREATE TABLE productos/inventario_sucursal/ventas`).
- Los `SELECT` de upload de `sync_upload_plans` no incluyen `*_centavos` → Supabase las llena con `default 0`.
- En el pull (`apply_remote_delta_rows` → `push_remote_row_value`), las columnas remotas se filtran contra las columnas locales: como local no tiene `_centavos`, se descartan al insertar (el escritorio usa solo los `numeric`).
- Los helpers `src-tauri/src/money.rs` (`money_to_cents`/`cents_to_money`) solo hacen aritmética interna; el resultado se persiste como REAL. El frontend (`src/utils/money.ts` `toCents`/`fromCents`) es idem.
- Ningún trigger, columna generada, vista o script de conversión existía que poblara `*_centavos` → en producción todas las `ventas.total_centavos` quedaron en 0.

**Decisión (2026-08-08)**: El trigger `supabase/trigger_sync_centavos.sql` es **la fuente autoritativa de la conversión** `numeric → *_centavos`. Un `BEFORE INSERT OR UPDATE` por tabla monetaria recalcula `*_centavos = round(numeric*100)` del lado Supabase. El backfill único `supabase/backfill_centavos.sql` corrige la deuda histórica. Esto es una decisión **consciente**: no hace falta (ni se debe) migrar el escritorio a enteros de centavos, porque el absoluto consumidor de `*_centavos` es el ecosistema que lee de Supabase (dashboard web/reportes).

**Regla de arquitectura**:
- Cualquier columna `numeric.*_centavos` nueva en el schema debe venir acompañada de su asignación en `trigger_sync_centavos.sql` y de su par numeric en el backfill; si no, `npm run check:sync-schema` falla.
- No cambiar nunca el contracto del escritorio para "escribir centavos": el trigger es el único escritor canónico.
- Referencia de validación: `scripts/check-sync-schema.mjs` verifica que toda columna `*_centavos` del schema tenga `new.<col> :=` en el trigger correspondiente.

> No migrar Ferre-POS (escritorio) a dinero en centavos enteros. La ausencia de `*_centavos` en la SQLite local no es un bug pendiente: es el diseño en el que el trigger de Supabase se encarga de la conversión.

## 1. Tauri vs Electron

| Aspecto            | Tauri                                | Electron (hipotético)                |
|--------------------|--------------------------------------|--------------------------------------|
| Binary size        | ~8 MB                                | ~150 MB                              |
| RAM en reposo      | ~30 MB                               | ~150 MB                              |
| Lenguaje backend   | Rust                                 | Node.js                              |
| Actualización      | Binario portable                     | Requiere empaquetado                  |
| Webview            | Nativo del SO                        | Chromium embebido                     |

**Decisión**: Tauri (actualmente v2 — `tauri = "2"` en `Cargo.toml`). El POS debe ejecutarse en PCs de mostrador con recursos limitados. El binario pequeño y el bajo consumo de RAM son críticos.

*(Nota: no se encontró evidencia en el repositorio de que se haya evaluado Electron formalmente. La comparación es inferida de las características del proyecto y del binario compilado.)*

## 2. SQLite Local + Supabase Remoto

**Problema**: El POS debe funcionar 100% offline (la ferretería puede estar sin Internet).

**Decisión**: Arquitectura offline-first con SQLite como fuente primaria. Supabase es solo un mirror asíncrono para backup y consulta externa.

**Trade-off**: No hay consistencia en tiempo real entre sucursales. El sync es batch con latencia de segundos a minutos.

## 3. Sincronización Push/Pull con Marcador de Estado

**Decisión**: Cada tabla sincronizada tiene `sincronizado` (flag binario) y `updated_at` (timestamp). El sync engine barre registros con `sincronizado = 0`.

**Alternativa descartada**: CDC (Change Data Capture) con triggers que escriben a una cola de cambios. Se descartó por simplicidad — el flag `sincronizado` es suficiente para el volumen de datos de una ferretería.

## 4. Sin ORM — SQL Directo con rusqlite

**Decisión**: Todo el acceso a datos es SQL crudo construido en Rust.

**Razón**: Control total sobre las queries, sin abstracciones que añadan overhead. `lib.rs` sigue siendo el módulo más grande (~30,700 líneas), pero buena parte de la lógica de dominio ya vive en módulos separados (`sales.rs`, `billing.rs`, `stock_operations.rs`, `traceability.rs`, `printing.rs`, `cash.rs`, `credit.rs`, etc. — ~43,900 líneas Rust en total), lo que sugiere una modularización parcial en curso más que un monolito puro.

## 5. React + Vite + MUI en Frontend

**Decisión**: El frontend usa React 19 + TypeScript, compilado con Vite, con MUI (Material UI) como sistema de componentes y Tailwind CSS de apoyo puntual.

*(Nota: la versión anterior de este documento afirmaba que el frontend era "HTML + CSS + JavaScript vanilla, sin framework SPA". Eso no refleja el código actual — `package.json` declara React, Vite, MUI, Tailwind, react-router-dom, recharts, jspdf y xlsx como dependencias activas, y el proyecto tiene decenas de vistas y componentes React bajo `src/`. No se encontró en el repositorio el registro de la decisión/migración a React ni la fecha en que ocurrió; ver [07-diseno-ui.md](07-diseno-ui.md) para el detalle del sistema de diseño resultante.)*

## 6. UUID v4 para Tablas Transaccionales

**Decisión**: 26 de 53 tablas usan UUID v4 como PK.

**Razón**: Elimina colisiones de ID entre sucursales que sincronizan al mismo Supabase. Las tablas de catálogo usan enteros porque son referencias locales (cada sucursal tiene sus propios productos, marcas, etc.).

## 7. Arquitectura de Permisos (Estado Actual y Evolución)

**Estado actual**: Roles base (SUPERADMIN/ADMIN/USUARIO) hardcodeados en Rust. Las verificaciones son `match` directo sobre el rol del usuario en cada comando Tauri.

**Avance parcial**: El proyecto ya implementa el patrón config-driven en dos casos concretos:
- `permitir_precio_manual_todos` en `configuracion_general` — controla si cualquier usuario puede modificar precios en venta.
- `promociones_acumulables` en `configuracion_general` — controla el comportamiento de promociones.

**Decisión documentada**: Mantener los roles fijos en código fue una decisión práctica, no un olvido:
- El 90% de las ferreterías operan con 2-3 niveles de permiso.
- Un error de configuración de permisos en un POS puede causar discrepancias financieras difíciles de rastrear.
- El patrón ya está validado con los dos flags existentes. Extenderlo a un sistema completo de roles y permisos (tabla `roles` + tabla `permisos_rol`) es el siguiente paso natural.

**Recomendación futura**: Migrar la verificación de permisos de los `match` hardcodeados a una tabla `permisos_rol` configurable, siguiendo el mismo patrón que `permitir_precio_manual_todos`.

## 8. Naming Convention: snake_case

**Decisión**: Tablas y columnas en snake_case.

**Razón**: Consistencia con PostgreSQL (que es case-insensitive por defecto para snake_case) y con la convención general en bases de datos SQL.

## 9. Hard Delete por Defecto, Soft Delete Selectivo

**Decisión**: Solo 24 tablas usan soft delete (`deleted_at`). El resto hace DELETE físico.

**Razón**: Las tablas con soft delete son aquellas donde la recuperación de datos es crítica (productos, clientes, ventas, devoluciones). Las tablas temporales o de paso (ej: sync interna) pueden eliminarse sin consecuencias.

## 10. Sin Migraciones Automáticas

**Decisión**: No hay un sistema de migraciones como Diesel o SQLx. Los cambios de schema se aplican mediante:
- Scripts SQL en `supabase/`.
- `add_column_if_missing()` en Rust para parches puntuales (ej: `detalle_devoluciones.motivo`).

**Razón**: El esquema es estable y cambia con poca frecuencia. Las migraciones se gestionan como scripts ad-hoc cuando son necesarias.

## 11. Prefijos en Nombres de Tablas

Algunas tablas usan prefijos descriptivos: `detalle_` (detalle de documentos padre), `caja_` (movimientos de caja), `pagos_` (pagos asociados a compras).

*(Nota: no se encontró una convención escrita o consistencia absoluta en el uso de prefijos. Parece una convención emergente más que una decisión formal.)*

## 12. Base operativa de costo: CON IVA (precio del catálogo de Truper)

**Contexto**: El catálogo `catalogo.csv` de Truper trae precios de distribuidor en dos variantes (`precio distribuidor con IVA` y `precio distribuidor sin IVA`). Evidencia real: Truper factura al comercio con el precio **incluyendo IVA**, por lo que la base operativa de costo (la que define márgenes, valuación de inventario y la compra real) es el precio CON IVA.

**Decisión (2026-08-08)**: El importador de catálogo usa `precio_costo_referencia = precio_distribuidor_con_iva` como fuente primaria (`src-tauri/src/lib.rs`, `import_catalogo_truper_blocking`). Solo si el CSV no trae la columna con IVA cae al fallback `precio_distribuidor_sin_iva * 1.16`. No hay regresión ni otro path de import que use sin IVA.

**Herramienta de reconciliación**: `alinear_costos_truper_inventario` + `get_costos_truper_desalineados_blocking` (`src-tauri/src/lib.rs`) comparan y alinean `inventario_sucursal.costo_promedio` contra `precio_distribuidor_con_iva`, marcando la alineación con auditoría `INVENTARIO_COSTO`. Es el mecanismo manual (SUPERADMIN) para corregir costos de inventario desfasados respecto al listado vigente de Truper.

## 13. Inventario = "foto en el tiempo" (costo independiente del catálogo)

**Contexto**: El costo operativo vive en `inventario_sucursal.costo_promedio`, que se captura al momento de cada operación — la venta lo fija desde inventario (`src-tauri/src/sales.rs`, `COALESCE(NULLIF(i.costo_promedio,0), NULLIF(p.costo_promedio,0), p.precio_costo)`) y la compra lo recalcula como promedio ponderado. `productos.precio_costo`/`costo_promedio` es la referencia de catálogo y **no** se sincroniza automáticamente al inventario.

**Decisión (2026-08-08)**: El inventario es una foto en el tiempo: es normal que su costo difiera del precio vigente del catálogo (los productos comprados a otro precio o antes de una actualización de listado no se sobreescriben solos). La divergencia no es un bug. Si se sabe que el listado de Truper quedó desactualizado frente a inventario, se corrige manualmente con la herramienta "Alinear costos Truper" (sección 12).

## 14. Deuda conocida: `check:rust-panics` en rojo

**Estado**: `npm run check:rust-panics` falla desde al menos el 19-ago-2026. La auditoría de junio (`auditoria_forense_recuperacion_control_2026-06-10.md:4,62`) lo registró limpio el 14-jun; la deuda se introdujo entre ambas fechas.

**Deuda de producción** (única, requiere fix):
- `lib.rs:~25501-25503` — `cursor_ts.as_ref().unwrap()` / `cursor_id.as_ref().unwrap()` / `cursor_col.unwrap()` en `pull_delta_table`. Son unwraps seguros en la práctica (el cursor solo llega definido cuando la tabla tiene PK compuesto y el bloque `else` anterior ya validó), pero violan la regla explícita del check. Existe desde antes del commit `1763898` (19-ago).

**Deuda de tests** (22 líneas nuevas, 0 riesgo):
- `#[cfg(test)]` en `db_crypto.rs` (×7, pre-existente en HEAD), `sales.rs` (×2, pre-existente, solo corrieron de línea), `lib.rs` (×11 pre-existentes + ~14 agregados hoy), `authorization.rs` (×8, todos en su módulo `#[cfg(test)]`).
- Las líneas nuevas de hoy son de las features de autorización multi-sucursal y tests de rentabilidad/login — todas en código de prueba.

**Acción pendiente**:
1. Reemplazar los 3 unwraps de `pull_delta_table` con `let-else` + `unwrap_or_default()` o similar, manteniendo la semántica. Esto solo requiere 3 líneas de código.
2. Agrupar las limpiezas de test (expect → unwrap_err/unwrap con msg descriptivo, o better: assertions con `assert_eq!`/`is_err()`) en un commit dedicado.

> Este ítem existe para que la próxima auditoría no "descubra" el fallo desde cero. No es deuda de ningún commit específico — es un bloqueo de verificación pre-existente que se documenta explícitamente aquí.

## 15. Cotizaciones marcadas "Vencidas" el mismo día de su creación

**Estado**: Caso cerrado (confirmado y resuelto con corrección de datos; sin cambios de código).

**Síntoma**: Cotizaciones (folios COT-017-902, COT-018-902, COT-019-902 y COT-001-C88) aparecían con estado `VENCIDA` el mismo día de su creación, con `fecha_vencimiento` todavía en el futuro.

**Causa raíz (confirmada)**: Estas filas nacieron en la era del patrón `current_timestamp_string()` (epoch seconds) del build viejo — el mismo defecto ya corregido en otras tablas — y entraron a la base local vía importación/restauración masiva de datos heredados (marcas inequívocas: 10 filas con el mismo `created_at` al segundo el 17-jul, 2 filas en el mismo segundo el 13-ago, folio COT-015 duplicado). La migración `migrate_fix_cotizaciones_fechas_invalidas` normalizó las fechas (`fecha = created_at` al segundo, `fecha_vencimiento = fecha + vigencia_dias`) pero **conservó el `estado='VENCIDA'`** grabado en el dato corrupto. El pull de sync escribe `estado` verbatim, así que el estado se propagó a todas las máquinas/Supabase.

**Evidencia de que el código actual es limpio**: el flujo de creación de cotizaciones nunca usó `current_timestamp_string()` (INSERT idéntico desde el commit más antiguo 6741ec4; el frontend envía `toISOString()`) y el lote de auto-vencido es UTC-consistente. Ninguna de las 4 filas tiene historial de aceptación/cancelación (`venta_id`, `fecha_aceptacion`, `fecha_cancelacion`, `usuario_cancelo` en NULL) → el marcado vino del lote automático, no de acción manual.

**Decisión (2026-08-28)**: Corrección exclusivamente de datos, patrón estándar (dry-run → aprobación → backfill idempotente):
- No se recalcula `fecha_vencimiento`: se verificó que ya es exactamente `fecha + vigencia_dias` (la Opción B resultó no-op).
- Solo se revierte `estado`: `VENCIDA → ENVIADA` (sin historial de conversión; si lo hubiera, se usaría ACEPTADA/CANCELADA), para filas con `datetime(fecha_vencimiento) >= datetime('now')`: 3 en sucursal 902 + 1 en C88. `c925a304` (vigencia 5, caducó el 18-ago) queda excluida porque venció legítimamente.
- Aplicación: migración idempotente del escritorio (se propaga a las 3 máquinas al actualizar) + script one-off en Supabase (evita que el pull re-importe `VENCIDA`), marcando `sincronizado = 0`.

**Regla derivada**: el `estado` de cotizaciones que entra por pull no se cruza contra `fecha_vencimiento`. Defensa adicional opcional (no requerida para este caso): guard de pull que no propague `VENCIDA` con vencimiento futuro.

## 16. Venta por debajo del costo global (`permitir_venta_bajo_costo_general`)

**Contexto**: Las promociones ya permitían vender bajo costo por artículo vía `permite_perdida`; el precio manual tenía piso de costo (`precio + 0.001 < costo` bloquea) sin forma de relajarlo de manera global. Se pidió un interruptor general para vender por debajo del costo **sin** habilitar permisos de precio manual.

**Decisión (2026-08-28)**: Nueva columna booleana `configuracion_general.permitir_venta_bajo_costo_general`, editable solo por SUPERADMIN (doble capa: UI oculta con `{esSuperadmin && ...}` + guard backend `is_superadmin`) y sin caché — se lee directo de la DB dentro de la transacción de cada operación. Semántica **OR** consistente en todos los puntos de aplicación dura:

`!permite_perdida && !permite_vender_bajo_costo && precio + eps < costo`

El toggle relaja **solo** el piso de COSTO. No relaja `precio_minimo_venta` ni otorga permiso de precio manual (independencia con `permitir_precio_manual_todos` verificada por auditoría: gates separados en `sales.rs` 448/453 y `lib.rs` 29281/29284).

Puntos de aplicación (7):
- Venta manual — `sales.rs:453`.
- Venta vía promoción — `products.rs` `apply_active_promotion` (297/319/371), lectura fresh del flag en cada línea.
- Apartado (precio manual y vía promoción) — `lib.rs:29284` y helper por línea (lectura fresh de la tupla en `lib.rs:29164-29173`).
- Cotización vía promoción — `lib.rs:22620`/`22643`.
- Cotización detalle final — `lib.rs:22866`.
- Frontend: guard de Phase 0 en `NuevaVenta.tsx` (501/528/559) y estado de config para previsualizaciones (snapshot del mount).

**Verificación posterior** (2026-08-28): el gate manual de apartado **ya estaba conectado al toggle** (no existe ninguna función `validar_precio_manual`; la auditoría lo confirmó por evidencia de líneas). Se agregaron tests de regresión que fijan el comportamiento: `apartado_precio_manual_bajo_costo_rechazado_sin_interruptor` y `apartado_precio_manual_bajo_costo_permitido_con_interruptor` (más 4 tests de promos en `products.rs`). El test ON pasó con producto real, dejando el apartado ABIERTO con el precio por debajo del costo pactado.

**Riesgos aceptados** (registrados en auditoría del 2026-08-28, riesgo del hallazgo #4 **aceptado explícitamente**):
- El frontend valida con un snapshot de config tomado al montar `NuevaVenta`; el backend re-valida con valor fresco dentro de la transacción al cobrar/apartar/cotizar. Hay una condición de carrera temporal entre el diálogo de Cobro y una desactivación del flag a media jornada: un cobro de una venta iniciada bajo costo puede rechazarse si el flag cambió antes de confirmar. Se acepta porque el backend (autoridad) decide con el valor fresco y el impacto es un rechazo explícito, nunca una venta no autorizada.

**Regla de arquitectura**:
- Todo flujo nuevo que restrinja precio vs. costo debe consultar el flag con la misma semántica OR (`|| permite_perdida || permite_vender_bajo_costo`), nunca encadenado a `permitir_precio_manual_todos`.
- El toggle es SUPERADMIN-only, y su desactivación a media jornada no cancela ventas/apartados en curso (riesgo arriba).

**Migración**: columna presente en el `CREATE TABLE` local (`lib.rs:6891`) + `add_column_if_missing` para bases existentes; en Supabase se aplica el ALTER manualmente:
```sql
ALTER TABLE public.configuracion_general
  ADD COLUMN IF NOT EXISTS permitir_venta_bajo_costo_general boolean not null default false;
```

## 18. Autorización multi-sucursal respaldada por DB (`usuarios_sucursales_autorizadas`)

**Contexto (Hallazgo B)**: Las funciones legacy `ensure_can_read_sucursal`, `ensure_can_read_venta`, `ensure_can_read_apartado` y `scoped_sucursal_for_read` decidían el alcance de sucursal en memoria usando solo `role` y `sucursal_id` del `Usuario`. `Usuario.sucursal_id` se sobreescribe en login con la sucursal del terminal (`lib.rs` ~8155), y la tabla de grants `usuarios_sucursales_autorizadas` **nunca se consultaba**, por lo que un ADMIN/USUARIO no podía operar sobre otra sucursal a la que sí estaba autorizado, y —más grave— un `scoped_sucursal_for_read` pedido con `requested=Some(otra_sucursal)` devolvía ese id sin verificar el grant, filtrando datos de sucursales no autorizadas.

**Decisión (2026-09-01, Fases 1–3)**: El alcance de sucursal se resuelve contra la DB local vía `authorization::load_active_user_scope` + `user_can_access_branch_with_scope`, que evita el SELECT redundante del usuario. Las 4 funciones migrated:
- `ensure_can_read_venta`/`ensure_can_read_apartado`: firma `(conn: &Connection, user, sucursal_id, usuario_id)` — consultan el grant.
- `ensure_can_read_sucursal`: firma `(conn: &Connection, user, sucursal_id)` — consulta el grant.
- `scoped_sucursal_for_read`: firma `(conn: &Connection, user, requested: Option<String>) -> AppResult<Option<String>>` — el caso `Some(id)` valida el grant vía DB y rechaza si no hay autorización; el caso `None` (agregado) conserva el comportamiento histórico: SUPERADMIN ve todas, no-superadmin queda en su `sucursal_id`.
- Los presure readers se movieron de la capa async a las blocking fns (tras obtener `conn`/`tx`), sin atajo en memoria (ese patrón fue la causa raíz del Hallazgo B).

**Mejora futura pendiente (Opción 2, NO descartada)**: para el caso `requested=None` (agregado sobre "todas las sucursales"), un no-SUPERADMIN con grants a otras sucursales debería poder consultar el agregado de **todas sus sucursales autorizadas** (`IN (...)`), no solo su sucursal propia. Hoy solo resuelve su `sucursal_id`. Es una **decisión deliberada de alcance para reducir riesgo** (evita cambiar el tipo de retorno a `Vec<String>` en los ~26 call sites), no una limitación permanente. Queda documentado aquí como trabajo futuro.

**Regla de arquitectura**: ningún flujo de lectura/escritura por sucursal debe decidir alcance con `Usuario.sucursal_id` o `role` en memoria como autoridad; el grant viene de `usuarios_sucursales_autorizadas` (columna `eliminado`), consultado con la conexión ya abierta.
