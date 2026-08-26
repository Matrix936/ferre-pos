# 03 — Arquitectura de Sincronización

## Modelo General

El sistema opera en modo **offline-first**: todas las operaciones se registran en SQLite local. Periódicamente, un motor de sincronización envía los cambios nuevos/modificados a Supabase.

No hay escritura remota directa — el frontend siempre opera contra SQLite.

## Constantes de Sincronización

| Constante               | Valor | Propósito                                        |
|--------------------------|-------|--------------------------------------------------|
| `SYNC_TABLES`            | 43    | Tablas que participan en sincronización          |
| `PULL_TABLES`            | 43    | Tablas que se descargan desde Supabase           |
| `UUID_SYNC_TABLES`       | 26    | Tablas que usan UUID v4 como ID                  |
| `SOFT_DELETE_TABLES`     | 24    | Tablas con soft delete (deleted_at)              |
| `AUTO_SYNC_BATCH_SIZE`   | 50    | Registros por lote en sync automático            |
| `FULL_UPLOAD_BATCH_SIZE` | 10    | Registros por lote en carga completa inicial     |
| `FULL_PULL_INTERVAL_SECS`| 21600 | Garantía dura: full pull de tablas cursorless al menos cada 6 h. Red de seguridad anti-huérfanas; la detección primaria es el chequeo de cardinalidad por ciclo. Antes era 900 (15 min): un full pull completo de `inventario_sucursal` (~15k filas × N sucursales ≈ 17 MB) cada 15 min consumía ~48 GB/mes de egress contra la cuota de 5 GB del plan Free. Se eligió 6 h para acotar <12 h la ventana máxima de una fila huérfana por `updated_at` retroactivo |
| `SYNC_IDLE_BACKOFF_SECS` | 30/60/120/300 | Backoff adaptativo del ciclo cuando no hay nada que subir ni bajar (ver "Backoff adaptativo del ciclo"); actividad o error vuelve a 30 s |

> **Nota de línea de tiempo (ago-2026)**: el routing híbrido (`decide_cursorless_pull`) llegó en
> el commit `1763898` (19-ago-2026) con garantía de 15 min, y ese build se redistribuyó a las
> sucursales. El ajuste a 6 h y el backoff son correcciones posteriores derivadas de la
> investigación de egress, no cambios cosméticos. Además, el chequeo de cardinalidad pedía
> `select=id` contra tablas con PK compuesta sin columna `id`, lo que generaba ~7k HTTP 400/día
> y lo dejaba inoperante; ahora usa la primera columna real de la PK (`pull_conflict_columns`).

## Algoritmo de Subida (Upload)

Cada tabla en `SYNC_TABLES` se procesa así:

1. **SELECT** registros donde `sincronizado = 0` (pendientes).
2. Agrupar en lotes de `AUTO_SYNC_BATCH_SIZE` (50).
3. Para cada lote, enviar POST a `{supabase_url}/rest/v1/{tabla}`.
4. En caso de éxito, actualizar `sincronizado = 1`.
5. En caso de error, reintentar con backoff exponencial (código en `sync_all_tables`).

## Algoritmo de Descarga (Pull)

Aplica a todas en `PULL_TABLES`:

1. **GET** a `{supabase_url}/rest/v1/{tabla}?select=*&order=updated_at`.
2. Los registros recibidos se insertan o actualizan en SQLite local (UPSERT por conflicto de PK).
3. El timestamp `updated_at` sirve como marcador de última sincronización.

### Dos caminos de descarga

Según `pull_cursor_column(table)` (en `src-tauri/src/lib.rs`):

- **Con columna de cursor única** (la mayoría; p. ej. `id`, `uuid`, `codigo`): descarga **incremental (delta)**. Se calcula `since` como `MAX(updated_at)` entre filas locales con `sincronizado = 1` (`max_synced_updated_at` / `max_synced_cursor`) y el endpoint usa el filtro `updated_at=gt.{since}`, ordenado `updated_at.asc`, lotes de `AUTO_SYNC_BATCH_SIZE` (50), paginando con cursor compuesto `(updated_at, <col>)`.

- **Sin columna de cursor única** (PK compuesta sin uuid; hoy: `inventario_sucursal`, `promocion_sucursales`, `promociones_perdida_permitida`): **routing híbrido** (ver sección siguiente). Por defecto bajan por delta, pero un chequeo ligero de cardinalidad o la garantía temporal pueden forzar un **full pull** (`download_full_table_rows`, paginación por offset de 1000, con filtro de sucursal vía `sucursal_id=in.(...)`; las filas se aplican con `apply_remote_delta_rows_with_dependencies`).

### Routing híbrido de tablas sin cursor

Para cada tabla cursorless, `pull_cursorless_table` decide entre **delta** y **full** así:

1. **Conteo local**: `COUNT(*)` en SQLite local (sin filtro de eliminado, para ser comparable con el remoto; filtrado por `sucursal_id` cuando hay sucursales).
2. **Conteo remoto**: GET ligero `select=<primera col de la PK real>&limit=1` con header `Prefer: count=exact`; el total exacto se lee del header `Content-Range` (`0-0/{n}`). Es un chequeo ortogonal a `updated_at` que nunca baja filas reales. La columna del select se toma de `pull_conflict_columns(table)[0]` — las tablas cursorless tienen PK compuesta sin columna `id`, y pedir `id` respondía 400 (PGRST204), dejando el chequeo inoperante (~7k errores/día en producción).
3. **Decisión** (`decide_cursorless_pull`):
   - `last_full_pull_epoch <= 0` (nunca hubo full pull exitoso) → **full**.
   - `now - last_full_pull_epoch >= FULL_PULL_INTERVAL_SECS` → **full** (garantía dura, incluso si el chequeo remoto falló).
   - `remote > local` (el remoto tiene más filas, p. ej. una fila huérfana con `updated_at` anterior) → **full**.
   - Caso contrario (incluido `remote <= local` y chequeo remoto fallido dentro del intervalo) → **delta**. `remote < local` deliberadamente NO dispara full: evita un bucle perpetuo cuando quedan filas por subir o hubo hard-delete remoto que el upsert nunca puede borrar.
4. **Persistencia**: un full pull exitoso escribe `now` en la tabla `sync_full_pull_state (tabla, ultimo_full_pull_epoch)`; así el intervalo de garantía se mide contra el último full real, no contra intentos fallidos.

## Riesgo latente: cursor delta sin ventana de reenganche

El delta `updated_at=gt.since` avanza solo hacia adelante: `since` es el máximo ya sincronizado por el dispositivo. Cualquier fila remota cuyo `updated_at` sea **menor o igual** a ese cursor local queda excluida **de forma permanente**, porque ningún ciclo futuro vuelve atrás.

Caso real documentado (agosto 2026): un equipo creó `productos` + `inventario_sucursal` con `updated_at` idéntico (ambos fijados por el trigger `trg_*_server_updated_at` del servidor). El producto sí se descargó (su tabla local casi nunca se modifica, cursor antiguo), pero la fila de inventario no: cada venta local toca otras filas de `inventario_sucursal`, adelantando el `max(updated_at)` local por delante del nuevo registro → la fila quedó huérfana para siempre.

**Mitigación aplicada**: las 4 tablas sin columna de cursor (`inventario_sucursal`, `promocion_sucursales`, `promociones_perdida_permitida`, `usuarios_sucursales_autorizadas`) usan **routing híbrido**: se intenta el delta en cada ciclo, pero un chequeo ligero de cardinalidad (`Content-Range` con `Prefer: count=exact`) detecta filas remotas nuevas que el cursor delta nunca alcanzaría, y una garantía dura (`FULL_PULL_INTERVAL_SECS` = 6 h) fuerza un full pull aunque el chequeo falle. El estado se guarda en `sync_full_pull_state`.

**Mitigación pendiente (investigación aparte)**: el resto de las tablas con cursor siguen expuestas al mismo patrón — una fila remota modificada por otro equipo con `updated_at` anterior al cursor local no volverá a bajarse hasta que alguien la vuelva a tocar (lo que actualizaría su `updated_at`). Opciones a evaluar: reconciliación periódica de todas las tablas, ventana de seguridad `updated_at >= since - X`, o una tabla de marca de agua por dispositivo. No resuelto en este fix por ser un cambio de mayor alcance.

## Tablas Sincronizadas (SYNC_TABLES = 43)

Se sincronizan en ambos sentidos:

`sucursales`, `empresa_config_fiscal`, `configuracion_general`, `usuarios`, `proveedores`, `marcas`, `categorias`, `unidades`, `productos`, `inventario_sucursal`, `clientes`, `clientes_datos_fiscales`, `compras`, `detalle_compras`, `pagos_compras`, `ventas`, `detalle_ventas`, `creditos_abonos`, `cajas_sesiones`, `caja_movimientos`, `traspasos`, `detalle_traspasos`, `mermas_ajustes`, `movimientos_inventario`, `facturas_emitidas`, `promociones`, `promocion_sucursales`, `promociones_perdida_permitida`, `devoluciones`, `detalle_devoluciones`, `garantias`, `bitacora_auditoria`, `apartados`, `detalle_apartados`, `apartados_pagos`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`, `producto_trazabilidad`, `proyectos`, `presupuestos_obra`, `cotizaciones`, `cotizacion_detalles`, `catalogo_dun`.

## IDs: UUID vs Entero

| Tipo        | Tablas | Propósito                                    |
|-------------|--------|----------------------------------------------|
| Entero (PK auto) | 27 | Catálogos y configuración (no requieren ID único global) |
| UUID v4     | 26     | Tablas transaccionales (evitan colisiones multi-sucursal) |

Las UUID se generan en Rust (`uuid::Uuid::new_v4()`) al insertar el registro.

## Soft Delete

Las 24 tablas en `SOFT_DELETE_TABLES` marcan `deleted_at` con un timestamp en lugar de borrar físicamente. La sincronización propaga este marcador a Supabase. Las queries de negocio filtran `WHERE deleted_at IS NULL`.

## Manejo de Conflictos

- **Último escritor gana**: `updated_at` más reciente prevalece.
- No hay merge semántico — cada registro es atómico.
- Las tablas UUID reducen drásticamente la probabilidad de conflicto de PK entre sucursales.

## Sync Triggers (SQLite)

Triggers `AFTER INSERT`/`AFTER UPDATE` en cada tabla sincronizada establecen:
- `updated_at = datetime('now')`
- `sincronizado = 0`

## Estado de Sincronización Global

La app mantiene una bandera atómica `IS_SYNCING` (`AtomicBool`) para evitar ejecuciones concurrentes del ciclo de sync.

### Backoff adaptativo del ciclo

Ciclos consecutivos sin subida ni bajada (`0/0`) estiran la espera del sync worker: 30 s → 60 s → 120 s → 300 s (tope, `SYNC_IDLE_BACKOFF_SECS`). Cualquier actividad real (algo subido o bajado) o error vuelve al paso base de 30 s. Un ciclo con error no cuenta como idle: reinicia el contador idle y conserva la escalación por fallos consecutivos.

**Motivación**: reducir los requests vacíos del polling — ~43 GETs por ciclo × 2,880 ciclos/día ≈ 125k requests/día/equipo cuyos headers HTTP/TLS eran la mayor fuente de egress sostenido del plan Free. Trade-offs aceptados:

- Latencia máxima de subida ~5 min en periodos muertos (las operaciones locales nunca se bloquean).
- El chequeo de cardinalidad remoto corre cada ≤5 min en periodos muertos, en vez de cada ~35 s.
- La garantía dura de full pull se mide por reloj (`sync_full_pull_state`), así que el backoff no la afecta más allá de ≤5 min de desfase.

## Notas

- `PULL_TABLES` es idéntico a `SYNC_TABLES` en conteo (43), pero el orden difiere ligeramente. La intención es que toda tabla que se sincroniza también se pueda descargar.
- No hay tabla de control de sync por registro individual: el estado se infiere de `sincronizado` e `updated_at`.
