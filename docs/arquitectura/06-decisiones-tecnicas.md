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
