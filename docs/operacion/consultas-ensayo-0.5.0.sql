-- ============================================================================
-- consultas-ensayo-0.5.0.sql — Consultas de solo lectura para Dev 1 (OT-049)
-- ============================================================================
-- Ejecutar con un cliente SQLite sobre una COPIA DESCIFRADA de la base local
-- ANTES y DESPUES de abrirla con Ferre-POS 0.5.0.
-- No modifica ningun dato (solo SELECT).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CONTEO POR TABLA, PENDIENTES DE SYNC (sincronizado = 0) Y MAX(updated_at)
--    (44 tablas de SYNC_TABLES; correr ANTES y DESPUES de actualizar)
-- ----------------------------------------------------------------------------
SELECT tabla, total_filas, pendientes_sync, max_updated_at
FROM (
  SELECT 'sucursales' AS tabla, COUNT(*) AS total_filas, COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0) AS pendientes_sync, MAX(updated_at) AS max_updated_at FROM sucursales
  UNION ALL SELECT 'empresa_config_fiscal', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM empresa_config_fiscal
  UNION ALL SELECT 'configuracion_general', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM configuracion_general
  UNION ALL SELECT 'usuarios', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM usuarios
  UNION ALL SELECT 'usuarios_sucursales_autorizadas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM usuarios_sucursales_autorizadas
  UNION ALL SELECT 'proveedores', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM proveedores
  UNION ALL SELECT 'marcas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM marcas
  UNION ALL SELECT 'categorias', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM categorias
  UNION ALL SELECT 'unidades', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM unidades
  UNION ALL SELECT 'productos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM productos
  UNION ALL SELECT 'inventario_sucursal', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM inventario_sucursal
  UNION ALL SELECT 'clientes', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM clientes
  UNION ALL SELECT 'clientes_datos_fiscales', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM clientes_datos_fiscales
  UNION ALL SELECT 'compras', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM compras
  UNION ALL SELECT 'detalle_compras', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_compras
  UNION ALL SELECT 'pagos_compras', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM pagos_compras
  UNION ALL SELECT 'ventas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM ventas
  UNION ALL SELECT 'detalle_ventas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_ventas
  UNION ALL SELECT 'creditos_abonos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM creditos_abonos
  UNION ALL SELECT 'cajas_sesiones', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM cajas_sesiones
  UNION ALL SELECT 'caja_movimientos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM caja_movimientos
  UNION ALL SELECT 'traspasos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM traspasos
  UNION ALL SELECT 'detalle_traspasos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_traspasos
  UNION ALL SELECT 'mermas_ajustes', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM mermas_ajustes
  UNION ALL SELECT 'movimientos_inventario', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM movimientos_inventario
  UNION ALL SELECT 'facturas_emitidas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM facturas_emitidas
  UNION ALL SELECT 'promociones', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM promociones
  UNION ALL SELECT 'promocion_sucursales', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM promocion_sucursales
  UNION ALL SELECT 'promociones_perdida_permitida', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM promociones_perdida_permitida
  UNION ALL SELECT 'devoluciones', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM devoluciones
  UNION ALL SELECT 'detalle_devoluciones', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_devoluciones
  UNION ALL SELECT 'garantias', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM garantias
  UNION ALL SELECT 'bitacora_auditoria', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM bitacora_auditoria
  UNION ALL SELECT 'apartados', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM apartados
  UNION ALL SELECT 'detalle_apartados', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_apartados
  UNION ALL SELECT 'apartados_pagos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM apartados_pagos
  UNION ALL SELECT 'ordenes_compra_sugeridas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM ordenes_compra_sugeridas
  UNION ALL SELECT 'detalle_ordenes_compra_sugeridas', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM detalle_ordenes_compra_sugeridas
  UNION ALL SELECT 'producto_trazabilidad', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM producto_trazabilidad
  UNION ALL SELECT 'proyectos', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM proyectos
  UNION ALL SELECT 'presupuestos_obra', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM presupuestos_obra
  UNION ALL SELECT 'cotizaciones', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM cotizaciones
  UNION ALL SELECT 'cotizacion_detalles', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM cotizacion_detalles
  UNION ALL SELECT 'catalogo_dun', COUNT(*), COALESCE(SUM(CASE WHEN COALESCE(sincronizado, 0) = 0 THEN 1 ELSE 0 END), 0), MAX(updated_at) FROM catalogo_dun
)
ORDER BY tabla;

-- ----------------------------------------------------------------------------
-- 2. TABLAS DE CONTROL DE 0.5.0 (ejecutar DESPUES de abrir la copia con 0.5.0)
-- ----------------------------------------------------------------------------
-- 2.1 Migraciones aplicadas (debe incluir 'ot010_regla_caja_d1')
SELECT migration, applied_at
FROM schema_migrations
ORDER BY applied_at;

-- 2.2 Filas en cuarentena de sincronizacion (ideal: 0 filas)
SELECT tabla, id_local, codigo, error, intentos, primer_error, ultimo_error
FROM sync_cuarentena
ORDER BY ultimo_error DESC;

-- 2.3 Tablas en espera (backoff) de descarga (ideal: 0 filas)
SELECT tabla, fallos, reintentar_despues_epoch, ultimo_error
FROM sync_pull_backoff
ORDER BY fallos DESC, tabla;
