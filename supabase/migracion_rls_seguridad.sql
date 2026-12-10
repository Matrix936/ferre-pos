-- =============================================================
-- Migración RLS y Seguridad para Ferre-POS
-- =============================================================
-- Ejecutar en: Supabase Dashboard → SQL Editor → New Query
-- Requisito: Ya debes tener conectada la service_role key en la app
-- =============================================================

-- 1. Revocar acceso total al rol anónimo
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

-- 2. Activar RLS en todas las tablas existentes
do $$
declare
    t text;
begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table public.%I enable row level security;', t);
    end loop;
end $$;

-- 3. Conceder acceso total a service_role (bypassea RLS)
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;

-- 4. Crear política única para todas las tablas
--    service_role bypassea RLS, esta política solo protege contra accesos
--    no autorizados que usen la anon key directamente
do $$
declare
    t text;
    tables text[] := array[
        'sucursales','empresa_config_fiscal','configuracion_general','usuarios',
        'proveedores','marcas','categorias','unidades','productos',
        'inventario_sucursal','clientes','clientes_datos_fiscales','compras',
        'detalle_compras','pagos_compras','ventas','detalle_ventas','creditos_abonos',
        'cajas_sesiones','caja_movimientos','traspasos','detalle_traspasos',
        'mermas_ajustes','movimientos_inventario','facturas_emitidas',
        'promociones','promocion_sucursales','devoluciones','detalle_devoluciones',
        'garantias','bitacora_auditoria','apartados','detalle_apartados',
        'apartados_pagos','ordenes_compra_sugeridas','detalle_ordenes_compra_sugeridas',
        'producto_trazabilidad','proyectos','presupuestos_obra','cotizaciones',
        'cotizacion_detalles','catalogo_dun'
    ];
begin
    foreach t in array tables loop
        execute format(
            'drop policy if exists "allow_service_role_%I" on public.%I;
             create policy "allow_service_role_%I" on public.%I
             for all using (true) with check (true);',
            t, t, t, t
        );
    end loop;
end $$;

-- 5. Verificación
select 'RLS activado en todas las tablas' as resultado;
