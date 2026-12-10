-- Conversor automatico numeric -> *_centavos (fuente canonica monetaria).
-- Trigger BEFORE INSERT OR UPDATE sobre las tablas monetarias.
-- Patron similar a force_server_updated_at.
-- Ejecutar en igual orden que el backfill (aunque es idempotente por separado).

-- 1) Funciones por tabla (se regeneran; drop/create idempotente)

create or replace function public.fill_centavos_productos()
returns trigger as $$
begin
  new.precio_costo_centavos := round(new.precio_costo * 100)::bigint;
  new.costo_promedio_centavos := round(new.costo_promedio * 100)::bigint;
  new.precio_venta_centavos := round(new.precio_venta * 100)::bigint;
  new.precio_base_centavos := round(new.precio_base * 100)::bigint;
  new.precio_minimo_venta_centavos := round(new.precio_minimo_venta * 100)::bigint;
  new.precio_distribuidor_con_iva_centavos := round(new.precio_distribuidor_con_iva * 100)::bigint;
  new.precio_mayoreo_con_iva_centavos := round(new.precio_mayoreo_con_iva * 100)::bigint;
  new.precio_publico_con_iva_centavos := round(new.precio_publico_con_iva * 100)::bigint;
  new.precio_medio_mayoreo_con_iva_centavos := round(new.precio_medio_mayoreo_con_iva * 100)::bigint;
  new.precio_distribuidor_sin_iva_centavos := round(new.precio_distribuidor_sin_iva * 100)::bigint;
  new.precio_mayoreo_sin_iva_centavos := round(new.precio_mayoreo_sin_iva * 100)::bigint;
  new.precio_publico_sin_iva_centavos := round(new.precio_publico_sin_iva * 100)::bigint;
  new.precio_medio_mayoreo_sin_iva_centavos := round(new.precio_medio_mayoreo_sin_iva * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_productos on public.productos;
create trigger trg_centavos_productos before insert or update on public.productos
for each row execute function public.fill_centavos_productos();

create or replace function public.fill_centavos_inventario_sucursal()
returns trigger as $$
begin
  new.costo_promedio_centavos := round(new.costo_promedio * 100)::bigint;
  new.precio_venta_centavos := round(new.precio_venta * 100)::bigint;
  new.precio_distribuidor_centavos := round(new.precio_distribuidor * 100)::bigint;
  new.precio_mayoreo_centavos := round(new.precio_mayoreo * 100)::bigint;
  new.precio_medio_mayoreo_centavos := round(new.precio_medio_mayoreo * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_inventario_sucursal on public.inventario_sucursal;
create trigger trg_centavos_inventario_sucursal before insert or update on public.inventario_sucursal
for each row execute function public.fill_centavos_inventario_sucursal();

create or replace function public.fill_centavos_compras()
returns trigger as $$
begin
  new.subtotal_sin_iva_centavos := round(new.subtotal_sin_iva * 100)::bigint;
  new.iva_total_centavos := round(new.iva_total * 100)::bigint;
  new.total_con_iva_centavos := round(new.total_con_iva * 100)::bigint;
  new.total_centavos := round(new.total * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_compras on public.compras;
create trigger trg_centavos_compras before insert or update on public.compras
for each row execute function public.fill_centavos_compras();

create or replace function public.fill_centavos_detalle_compras()
returns trigger as $$
begin
  new.precio_costo_pactado_centavos := round(new.precio_costo_pactado * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_detalle_compras on public.detalle_compras;
create trigger trg_centavos_detalle_compras before insert or update on public.detalle_compras
for each row execute function public.fill_centavos_detalle_compras();

create or replace function public.fill_centavos_ventas()
returns trigger as $$
begin
  new.total_centavos := round(new.total * 100)::bigint;
  new.efectivo_recibido_centavos := round(new.efectivo_recibido * 100)::bigint;
  new.cambio_entregado_centavos := round(new.cambio_entregado * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_ventas on public.ventas;
create trigger trg_centavos_ventas before insert or update on public.ventas
for each row execute function public.fill_centavos_ventas();

create or replace function public.fill_centavos_detalle_ventas()
returns trigger as $$
begin
  new.precio_venta_pactado_centavos := round(new.precio_venta_pactado * 100)::bigint;
  new.costo_unitario_pactado_centavos := round(new.costo_unitario_pactado * 100)::bigint;
  new.precio_original_centavos := round(new.precio_original * 100)::bigint;
  new.descuento_aplicado_centavos := round(new.descuento_aplicado * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_detalle_ventas on public.detalle_ventas;
create trigger trg_centavos_detalle_ventas before insert or update on public.detalle_ventas
for each row execute function public.fill_centavos_detalle_ventas();

create or replace function public.fill_centavos_cajas_sesiones()
returns trigger as $$
begin
  new.monto_inicial_centavos := round(new.monto_inicial * 100)::bigint;
  new.monto_final_real_centavos := round(new.monto_final_real * 100)::bigint;
  new.monto_esperado_centavos := round(new.monto_esperado * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_cajas_sesiones on public.cajas_sesiones;
create trigger trg_centavos_cajas_sesiones before insert or update on public.cajas_sesiones
for each row execute function public.fill_centavos_cajas_sesiones();

create or replace function public.fill_centavos_caja_movimientos()
returns trigger as $$
begin
  new.monto_centavos := round(new.monto * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_caja_movimientos on public.caja_movimientos;
create trigger trg_centavos_caja_movimientos before insert or update on public.caja_movimientos
for each row execute function public.fill_centavos_caja_movimientos();

create or replace function public.fill_centavos_apartados()
returns trigger as $$
begin
  new.total_centavos := round(new.total * 100)::bigint;
  new.anticipo_total_centavos := round(new.anticipo_total * 100)::bigint;
  new.saldo_pendiente_centavos := round(new.saldo_pendiente * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_apartados on public.apartados;
create trigger trg_centavos_apartados before insert or update on public.apartados
for each row execute function public.fill_centavos_apartados();

create or replace function public.fill_centavos_detalle_apartados()
returns trigger as $$
begin
  new.precio_venta_pactado_centavos := round(new.precio_venta_pactado * 100)::bigint;
  new.costo_unitario_pactado_centavos := round(new.costo_unitario_pactado * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_detalle_apartados on public.detalle_apartados;
create trigger trg_centavos_detalle_apartados before insert or update on public.detalle_apartados
for each row execute function public.fill_centavos_detalle_apartados();

create or replace function public.fill_centavos_apartados_pagos()
returns trigger as $$
begin
  new.monto_centavos := round(new.monto * 100)::bigint;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_centavos_apartados_pagos on public.apartados_pagos;
create trigger trg_centavos_apartados_pagos before insert or update on public.apartados_pagos
for each row execute function public.fill_centavos_apartados_pagos();
