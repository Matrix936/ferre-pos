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

## Notas

- `PULL_TABLES` es idéntico a `SYNC_TABLES` en conteo (43), pero el orden difiere ligeramente. La intención es que toda tabla que se sincroniza también se pueda descargar.
- No hay tabla de control de sync por registro individual: el estado se infiere de `sincronizado` e `updated_at`.
