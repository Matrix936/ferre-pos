-- Auditoría del módulo de Rentabilidad (Dashboard > Analítico > Rentabilidad).
--
-- Cómo correrlo:
--   1. Abre la BD local (SQLCipher) en un cliente con soporte SQLCipher
--      (p. ej. DB Browser for SQLite + DLL de SQLCipher, con la llave de la app).
--      Ruta típica: %APPDATA%\Ferre-POS\ferreteria.db
--   2. Ejecuta cada bloque por separado y revisa los resultados.
--
-- Objetivo: verificar qué líneas inflan la utilidad del módulo antes del fix:
--   a) líneas con costo 0 (sin fallback al precio_costo del producto) y
--   b) ventas de artículos diversos (costo 0).
--   c) devoluciones REGISTRADAS que el módulo NO descontaba de unidades/venta.
-- Y comparar el recálculo corregido contra lo que muestra la UI.
--
-- Ajusta los filtros de fecha de cada bloque si quieres un periodo específico.
-------------------------------------------------------------------------------

-- ============================================================================
-- 1) Líneas de venta con costo pactado 0 (el módulo las contaba a utilidad plena)
-- ============================================================================
SELECT
    v.id                AS venta_id,
    v.fecha             AS fecha,
    p.codigo_proveedor  AS codigo,
    p.descripcion       AS producto,
    dv.cantidad         AS cantidad,
    dv.precio_venta_pactado AS precio_venta,
    dv.costo_unitario_pactado AS costo_pactado,
    p.precio_costo      AS precio_costo_actual,
    p.costo_promedio    AS costo_promedio_actual
FROM detalle_ventas dv
INNER JOIN ventas v     ON v.id = dv.venta_id
INNER JOIN productos p  ON p.id = dv.producto_id
WHERE v.estado = 'COMPLETADA'
  AND COALESCE(dv.costo_unitario_pactado, 0) = 0
  AND v.fecha >= '0001-01-01' AND v.fecha <= '9999-12-31'
ORDER BY v.fecha DESC;

-- ============================================================================
-- 2) Devoluciones REGISTRADAS por línea de venta
--    (impacto que el módulo NO restaba en unidades/venta/utilidad)
-- ============================================================================
SELECT
    dv.venta_id                     AS venta_id,
    dd.detalle_venta_id             AS detalle_venta_id,
    p.descripcion                   AS producto,
    dv.cantidad                     AS cantidad_original,
    SUM(dd.cantidad)                AS cantidad_devuelta
FROM detalle_devoluciones dd
INNER JOIN devoluciones d  ON d.id = dd.devolucion_id
INNER JOIN detalle_ventas dv ON dv.id = dd.detalle_venta_id
INNER JOIN productos p     ON p.id = dv.producto_id
WHERE d.estado = 'REGISTRADA'
  AND COALESCE(dd.eliminado, 0) = 0
GROUP BY dv.venta_id, dd.detalle_venta_id, p.descripcion, dv.cantidad
ORDER BY cantidad_devuelta DESC;

-- ============================================================================
-- 3) Recálculo corregido por producto (venta, costo, utilidad) para comparar
--    contra la tabla del módulo en la UI.
--    Fórmula corregida:
--      - cantidad neta = MAX(cantidad - devuelto, 0)
--      - costo = COALESCE(NULLIF(costo_unitario_pactado, 0), p.precio_costo, 0)
-- ============================================================================
WITH dev AS (
    SELECT dd.detalle_venta_id AS detalle_venta_id,
           COALESCE(SUM(dd.cantidad), 0) AS cantidad_devuelta
    FROM detalle_devoluciones dd
    INNER JOIN devoluciones d ON d.id = dd.devolucion_id
    WHERE d.estado = 'REGISTRADA' AND COALESCE(dd.eliminado, 0) = 0
    GROUP BY dd.detalle_venta_id
)
SELECT
    p.id                        AS producto_id,
    p.codigo_proveedor          AS codigo,
    p.descripcion               AS producto,
    COALESCE(m.nombre, '')      AS marca,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)), 2) AS unidades,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado), 2) AS venta,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)
              * COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)), 2) AS costo,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado)
        - SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)
              * COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)), 2) AS utilidad
FROM detalle_ventas dv
INNER JOIN ventas v       ON v.id = dv.venta_id
INNER JOIN productos p    ON p.id = dv.producto_id
LEFT JOIN marcas m        ON m.id = p.marca_id
LEFT JOIN dev             ON dev.detalle_venta_id = dv.id
WHERE v.estado = 'COMPLETADA'
  AND v.fecha >= '0001-01-01' AND v.fecha <= '9999-12-31'
GROUP BY p.id, p.codigo_proveedor, p.descripcion, p.marca_id
ORDER BY utilidad DESC
LIMIT 50;

-- ============================================================================
-- 4) Totales corregidos (deben coincidir con los del módulo tras el fix)
-- ============================================================================
WITH dev AS (
    SELECT dd.detalle_venta_id AS detalle_venta_id,
           COALESCE(SUM(dd.cantidad), 0) AS cantidad_devuelta
    FROM detalle_devoluciones dd
    INNER JOIN devoluciones d ON d.id = dd.devolucion_id
    WHERE d.estado = 'REGISTRADA' AND COALESCE(dd.eliminado, 0) = 0
    GROUP BY dd.detalle_venta_id
)
SELECT
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado), 2) AS venta_total,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)
              * COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)), 2) AS costo_total,
    ROUND(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado)
        - SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)
              * COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)), 2) AS utilidad,
    ROUND(
        (SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado)
         - SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0)
               * COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)))
        / NULLIF(SUM(MAX(dv.cantidad - COALESCE(dev.cantidad_devuelta, 0), 0) * dv.precio_venta_pactado), 0)
        * 100.0, 2) AS margen
FROM detalle_ventas dv
INNER JOIN ventas v       ON v.id = dv.venta_id
INNER JOIN productos p    ON p.id = dv.producto_id
LEFT JOIN dev             ON dev.detalle_venta_id = dv.id
WHERE v.estado = 'COMPLETADA'
  AND v.fecha >= '0001-01-01' AND v.fecha <= '9999-12-31';
