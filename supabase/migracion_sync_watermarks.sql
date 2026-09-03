-- ============================================================================
-- migracion_sync_watermarks.sql
-- ----------------------------------------------------------------------------
-- Detector de cambios de sync en 1 request.
--
-- El worker de sync del cliente pollea ~43 tablas cada ciclo. Antes hacía 1 GET
-- por tabla (delta + cardinalidad) => ~47 requests vacíos por ciclo, cuyos
-- headers HTTP/TLS eran ~85% del egress sostenido contra la cuota del plan Free.
--
-- Esta función devuelve, en UNA respuesta, (tabla, max(updated_at), count(*)) de
-- todas las PULL_TABLES, scopeado a las sucursales del equipo. El cliente compara
-- contra lo último visto (IGUALDAD de string, no orden) y solo hace el GET
-- completo de una tabla cuando su watermark cambió.
--
-- El cliente hace "fail open": si esta función no existe (404) o falla, cae al
-- comportamiento anterior sin regresión. Por eso se puede ejecutar este SQL
-- ANTES o DESPUÉS de desplegar el cliente nuevo — el orden solo afecta el ahorro.
--
-- Ejecutar manualmente en el SQL Editor de Supabase.
-- ============================================================================

-- SECURITY INVOKER (default): la función corre con los privilegios de quien la
-- invoca. Hoy la app usa la service_role key (que ya puede SELECT en todo y
-- bypassa RLS), así que funciona igual. Cuando se migre a auth por terminal +
-- RLS, la función hereda automáticamente el scope del llamador — sin abrir una
-- vía para leer watermarks de sucursales ajenas. NO usar SECURITY DEFINER aquí.
--
-- p_sucursal_ids es text[], no uuid[]: en el schema real sucursales.id y todas
-- las columnas sucursal_id están declaradas TEXT (no uuid nativo). El cliente
-- Rust envía los ids como strings en todas las consultas (get_local_sucursal_ids
-- -> Vec<String>, append_sucursal_filter concatena strings sin cast). Usar uuid[]
-- rompía con "operator does not exist: text = uuid".
create or replace function public.sync_watermarks(p_sucursal_ids text[] default null)
returns table (tabla text, max_updated_at timestamptz, row_count bigint)
language sql
stable
set search_path = public, pg_temp
as $$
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
  -- El RPC debe reflejar exactamente lo que el cliente baja, no lo que "debería"
  -- bajar: si el RPC scopea de más, el gate salta pulls que el cliente sí haría.
  --   pagos_compras / detalle_traspasos: no están en append_sucursal_filter ni en
  --     build_full_pull_endpoint => el cliente los baja completos.
  --   usuarios_sucursales_autorizadas: cursorless, no está en build_full_pull_endpoint
  --     => full pull sin filtro.
  --   clientes_datos_fiscales: no está en append_sucursal_filter.
  union all select 'pagos_compras',           max(updated_at), count(*) from pagos_compras
  union all select 'detalle_traspasos',        max(updated_at), count(*) from detalle_traspasos
  union all select 'usuarios_sucursales_autorizadas', max(updated_at), count(*) from usuarios_sucursales_autorizadas
  union all select 'clientes_datos_fiscales',  max(updated_at), count(*) from clientes_datos_fiscales

  -- ===== Catálogos / config global =====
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

-- CREATE FUNCTION otorga EXECUTE a PUBLIC por defecto: hay que revocarlo para
-- que solo service_role (la app de escritorio) pueda llamar el RPC. anon /
-- authenticated (dashboard) no lo necesitan.
revoke execute on function public.sync_watermarks(text[]) from public;
grant  execute on function public.sync_watermarks(text[]) to service_role;

-- Forzar recarga del schema cache de PostgREST para que el RPC quede expuesto ya.
notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- Verificación rápida tras ejecutar:
--   select * from public.sync_watermarks(null) order by tabla;
--   select * from public.sync_watermarks(array['<id-suc-1>','<id-suc-2>']::text[]) order by tabla;
-- Deben devolverse 44 filas. Si alguna tabla no existe en este proyecto, el
-- CREATE FUNCTION falla arriba con el nombre exacto — ajustar y reejecutar.
-- ----------------------------------------------------------------------------
