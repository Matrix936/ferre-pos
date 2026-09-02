-- Backfill ONE-SHOT para columnas *_centavos (fuente canonica monetaria).
-- Ejecutar en staging PRIMERO. Idempotente: recalcula desde la fuente numeric.
-- Generado automaticamente del schema_ferre_pos_completo.sql.
--
-- NOTA: estas UPDATE disparan el trigger force_server_updated_at
-- (updated_at = now()) sobre las tablas tocadas. Es un efecto colateral
-- benigno: los clientes re-descargaran filas con valores identicos.
-- Para evitarlo, usa una ventana sin actividad o ejecuta con:
--   set session_replication_role = replica;  (requiere superuser)

begin;

update public.productos set
  precio_costo_centavos = round(precio_costo * 100)::bigint,
  costo_promedio_centavos = round(costo_promedio * 100)::bigint,
  precio_venta_centavos = round(precio_venta * 100)::bigint,
  precio_base_centavos = round(precio_base * 100)::bigint,
  precio_minimo_venta_centavos = round(precio_minimo_venta * 100)::bigint,
  precio_distribuidor_con_iva_centavos = round(precio_distribuidor_con_iva * 100)::bigint,
  precio_mayoreo_con_iva_centavos = round(precio_mayoreo_con_iva * 100)::bigint,
  precio_publico_con_iva_centavos = round(precio_publico_con_iva * 100)::bigint,
  precio_medio_mayoreo_con_iva_centavos = round(precio_medio_mayoreo_con_iva * 100)::bigint,
  precio_distribuidor_sin_iva_centavos = round(precio_distribuidor_sin_iva * 100)::bigint,
  precio_mayoreo_sin_iva_centavos = round(precio_mayoreo_sin_iva * 100)::bigint,
  precio_publico_sin_iva_centavos = round(precio_publico_sin_iva * 100)::bigint,
  precio_medio_mayoreo_sin_iva_centavos = round(precio_medio_mayoreo_sin_iva * 100)::bigint;

update public.inventario_sucursal set
  costo_promedio_centavos = round(costo_promedio * 100)::bigint,
  precio_venta_centavos = round(precio_venta * 100)::bigint,
  precio_distribuidor_centavos = round(precio_distribuidor * 100)::bigint,
  precio_mayoreo_centavos = round(precio_mayoreo * 100)::bigint,
  precio_medio_mayoreo_centavos = round(precio_medio_mayoreo * 100)::bigint;

update public.compras set
  subtotal_sin_iva_centavos = round(subtotal_sin_iva * 100)::bigint,
  iva_total_centavos = round(iva_total * 100)::bigint,
  total_con_iva_centavos = round(total_con_iva * 100)::bigint,
  total_centavos = round(total * 100)::bigint;

update public.detalle_compras set
  precio_costo_pactado_centavos = round(precio_costo_pactado * 100)::bigint;

update public.ventas set
  total_centavos = round(total * 100)::bigint,
  efectivo_recibido_centavos = round(efectivo_recibido * 100)::bigint,
  cambio_entregado_centavos = round(cambio_entregado * 100)::bigint;

update public.detalle_ventas set
  precio_venta_pactado_centavos = round(precio_venta_pactado * 100)::bigint,
  costo_unitario_pactado_centavos = round(costo_unitario_pactado * 100)::bigint,
  precio_original_centavos = round(precio_original * 100)::bigint,
  descuento_aplicado_centavos = round(descuento_aplicado * 100)::bigint;

update public.cajas_sesiones set
  monto_inicial_centavos = round(monto_inicial * 100)::bigint,
  monto_final_real_centavos = round(monto_final_real * 100)::bigint,
  monto_esperado_centavos = round(monto_esperado * 100)::bigint;

update public.caja_movimientos set
  monto_centavos = round(monto * 100)::bigint;

update public.apartados set
  total_centavos = round(total * 100)::bigint,
  anticipo_total_centavos = round(anticipo_total * 100)::bigint,
  saldo_pendiente_centavos = round(saldo_pendiente * 100)::bigint;

update public.detalle_apartados set
  precio_venta_pactado_centavos = round(precio_venta_pactado * 100)::bigint,
  costo_unitario_pactado_centavos = round(costo_unitario_pactado * 100)::bigint;

update public.apartados_pagos set
  monto_centavos = round(monto * 100)::bigint;

commit;