-- ============================================================================
-- migracion_0.5.0.sql — Migración única de Supabase para Ferre-POS 0.5.0
-- ============================================================================
-- ADVERTENCIA CRITICA:
-- NO EJECUTAR "Borrar todo_ Supabase.sql" EN PRODUCCION NI EN UN PROYECTO CON
-- DATOS REALES. ESE SCRIPT EJECUTA DROP SCHEMA PUBLIC CASCADE Y DESTRUYE TODA
-- LA BASE DE DATOS.
--
-- Este archivo es IDEMPOTENTE y NO contiene DROP ni operaciones destructivas.
-- Ejecutar en Supabase Dashboard -> SQL Editor ANTES de conectar cualquier PC
-- actualizada a 0.5.0.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. VERIFICACION PREVIA (solo lectura)
-- ----------------------------------------------------------------------------
-- 1.1 Estado actual de columnas nuevas de 0.5.0 (0 filas por columna si faltan)
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'configuracion_general' AND column_name IN ('precio_nivel_roles', 'pago_proveedor_caja_modo', 'precio_bajo_minimo_modo', 'apartado_dias_vencimiento'))
    OR (table_name = 'empresa_config_fiscal' AND column_name IN ('captura_costo_base', 'acredita_iva', 'password_min_admin', 'password_requiere_letra_numero_admin', 'password_min_usuario', 'color_acento'))
    OR (table_name = 'proveedores' AND column_name = 'precios_csv_con_iva')
  )
ORDER BY table_name, column_name;

-- 1.2 Estado actual de la funcion RPC sync_watermarks
SELECT routine_name, routine_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'sync_watermarks';

-- 1.3 Diagnostico de columnas *_centavos y triggers fill_centavos_*
SELECT COUNT(*) AS columnas_centavos
FROM information_schema.columns
WHERE table_schema = 'public'
  AND column_name LIKE '%_centavos';

SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name LIKE 'fill_centavos_%'
ORDER BY event_object_table;

-- 1.4 Diagnostico de RLS en public
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- ----------------------------------------------------------------------------
-- 2. MIGRACION ADITIVA: OT-015 (D-4) precio_nivel_roles
-- ----------------------------------------------------------------------------
-- El default conserva la operacion previa: todos los roles pueden vender a
-- precio de mayoreo, medio mayoreo o distribuidor hasta que SUPERADMIN cambie
-- el permiso por sucursal.
ALTER TABLE public.configuracion_general
  ADD COLUMN IF NOT EXISTS precio_nivel_roles text NOT NULL DEFAULT 'USUARIO,ADMIN,SUPERADMIN';

-- 2.2 MIGRACION ADITIVA: OT-047 (D-19) costos con/sin IVA y acreditamiento de IVA
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS captura_costo_base text NOT NULL DEFAULT 'CON_IVA';
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS acredita_iva boolean NOT NULL DEFAULT true;
ALTER TABLE public.proveedores
  ADD COLUMN IF NOT EXISTS precios_csv_con_iva boolean NOT NULL DEFAULT false;

-- 2.3 MIGRACION ADITIVA: OT-009b (D-19) caja de origen para pago a proveedor en efectivo
ALTER TABLE public.configuracion_general
  ADD COLUMN IF NOT EXISTS pago_proveedor_caja_modo text NOT NULL DEFAULT 'CAJA_PROPIA';

-- 2.4 MIGRACION ADITIVA: OT-050 (D-19) precio bajo minimo, politica de contrasenas y dias de apartado
ALTER TABLE public.configuracion_general
  ADD COLUMN IF NOT EXISTS precio_bajo_minimo_modo text NOT NULL DEFAULT 'AUTORIZACION';
ALTER TABLE public.configuracion_general
  ADD COLUMN IF NOT EXISTS apartado_dias_vencimiento integer NOT NULL DEFAULT 30;
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS password_min_admin integer NOT NULL DEFAULT 8;
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS password_requiere_letra_numero_admin boolean NOT NULL DEFAULT true;
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS password_min_usuario integer NOT NULL DEFAULT 6;

-- 2.5 MIGRACION ADITIVA: OT-052 (D-19) color de acento por empresa
ALTER TABLE public.empresa_config_fiscal
  ADD COLUMN IF NOT EXISTS color_acento text NOT NULL DEFAULT '#0097B2';

-- ----------------------------------------------------------------------------
-- 3. RPC DE WATERMARKS DE SINCRONIZACION (ahorro de egress en plan Free)
-- ----------------------------------------------------------------------------
-- SECURITY INVOKER (default): corre con los privilegios de quien la invoca.
-- p_sucursal_ids es text[] (sucursales.id y sucursal_id estan declarados TEXT).
CREATE OR REPLACE FUNCTION public.sync_watermarks(p_sucursal_ids text[] default null)
RETURNS TABLE (tabla text, max_updated_at timestamptz, row_count bigint)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  with scope as (select p_sucursal_ids as ids)

  -- ===== Tablas con sucursal_id propio o denormalizado =====
  select 'inventario_sucursal', max(updated_at), count(*) from inventario_sucursal, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'ventas', max(updated_at), count(*) from ventas, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'detalle_ventas', max(updated_at), count(*) from detalle_ventas, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'caja_movimientos', max(updated_at), count(*) from caja_movimientos, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'movimientos_inventario', max(updated_at), count(*) from movimientos_inventario, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'cajas_sesiones', max(updated_at), count(*) from cajas_sesiones, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'compras', max(updated_at), count(*) from compras, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'detalle_compras', max(updated_at), count(*) from detalle_compras, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'creditos_abonos', max(updated_at), count(*) from creditos_abonos, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'mermas_ajustes', max(updated_at), count(*) from mermas_ajustes, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'facturas_emitidas', max(updated_at), count(*) from facturas_emitidas, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'devoluciones', max(updated_at), count(*) from devoluciones, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'detalle_devoluciones', max(updated_at), count(*) from detalle_devoluciones, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'garantias', max(updated_at), count(*) from garantias, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'bitacora_auditoria', max(updated_at), count(*) from bitacora_auditoria, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'apartados', max(updated_at), count(*) from apartados, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'detalle_apartados', max(updated_at), count(*) from detalle_apartados, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'apartados_pagos', max(updated_at), count(*) from apartados_pagos, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'ordenes_compra_sugeridas', max(updated_at), count(*) from ordenes_compra_sugeridas, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'detalle_ordenes_compra_sugeridas', max(updated_at), count(*) from detalle_ordenes_compra_sugeridas, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'producto_trazabilidad', max(updated_at), count(*) from producto_trazabilidad, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'promocion_sucursales', max(updated_at), count(*) from promocion_sucursales, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'promociones_perdida_permitida', max(updated_at), count(*) from promociones_perdida_permitida, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'configuracion_general', max(updated_at), count(*) from configuracion_general, scope
    where scope.ids is null or sucursal_id = any(scope.ids)
  union all
  select 'usuarios', max(updated_at), count(*) from usuarios, scope
    where scope.ids is null or sucursal_id = any(scope.ids)

  -- ===== traspasos: el cliente filtra por or(origen, destino) =====
  union all
  select 'traspasos', max(updated_at), count(*) from traspasos, scope
    where scope.ids is null
       or sucursal_origen_id = any(scope.ids)
       or sucursal_destino_id = any(scope.ids)

  -- ===== Tablas que el cliente NO filtra por sucursal (pull global) =====
  union all select 'pagos_compras',                   max(updated_at), count(*) from pagos_compras
  union all select 'detalle_traspasos',               max(updated_at), count(*) from detalle_traspasos
  union all select 'usuarios_sucursales_autorizadas', max(updated_at), count(*) from usuarios_sucursales_autorizadas
  union all select 'clientes_datos_fiscales',         max(updated_at), count(*) from clientes_datos_fiscales

  -- ===== Catalogos / config global =====
  union all select 'sucursales',            max(updated_at), count(*) from sucursales
  union all select 'empresa_config_fiscal', max(updated_at), count(*) from empresa_config_fiscal
  union all select 'proveedores',           max(updated_at), count(*) from proveedores
  union all select 'marcas',                max(updated_at), count(*) from marcas
  union all select 'categorias',            max(updated_at), count(*) from categorias
  union all select 'unidades',              max(updated_at), count(*) from unidades
  union all select 'productos',             max(updated_at), count(*) from productos
  union all select 'clientes',              max(updated_at), count(*) from clientes
  union all select 'promociones',           max(updated_at), count(*) from promociones
  union all select 'catalogo_dun',          max(updated_at), count(*) from catalogo_dun
  union all select 'proyectos',             max(updated_at), count(*) from proyectos
  union all select 'presupuestos_obra',     max(updated_at), count(*) from presupuestos_obra
  union all select 'cotizaciones',          max(updated_at), count(*) from cotizaciones
  union all select 'cotizacion_detalles',   max(updated_at), count(*) from cotizacion_detalles;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_watermarks(text[]) FROM public;
GRANT  EXECUTE ON FUNCTION public.sync_watermarks(text[]) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 4. VERIFICACION POSTERIOR (debe devolver 11 filas en 4.1 y 44 filas en 4.2)
-- ----------------------------------------------------------------------------
-- 4.1 Confirmar columnas nuevas de 0.5.0 (11 filas esperadas)
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'configuracion_general' AND column_name IN ('precio_nivel_roles', 'pago_proveedor_caja_modo', 'precio_bajo_minimo_modo', 'apartado_dias_vencimiento'))
    OR (table_name = 'empresa_config_fiscal' AND column_name IN ('captura_costo_base', 'acredita_iva', 'password_min_admin', 'password_requiere_letra_numero_admin', 'password_min_usuario', 'color_acento'))
    OR (table_name = 'proveedores' AND column_name = 'precios_csv_con_iva')
  )
ORDER BY table_name, column_name;

-- 4.2 Confirmar que sync_watermarks responde las 44 tablas sin error
SELECT tabla, max_updated_at, row_count
FROM public.sync_watermarks(NULL)
ORDER BY tabla;
