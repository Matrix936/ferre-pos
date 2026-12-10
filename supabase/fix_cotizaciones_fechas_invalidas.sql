-- Reparacion puntual para fechas epoch/1970 en Supabase.
-- Cubre compras, cotizaciones, apartados y pagos de apartados.

begin;

update public.compras
set
  fecha = case
    when updated_at >= timestamptz '2000-01-01' then updated_at
    else now()
  end,
  fecha_vencimiento = case
    when fecha_vencimiento is null then null
    when fecha_vencimiento >= timestamptz '2000-01-01' then fecha_vencimiento
    when condicion_pago = 'CREDITO_15' then now() + interval '15 days'
    when condicion_pago = 'CREDITO_30' then now() + interval '30 days'
    when condicion_pago = 'CREDITO_60' then now() + interval '60 days'
    when condicion_pago = 'CREDITO_90' then now() + interval '90 days'
    else null
  end,
  sincronizado = true,
  updated_at = now()
where fecha < timestamptz '2000-01-01'
   or fecha_vencimiento < timestamptz '2000-01-01';

update public.cotizaciones
set
  fecha = case
    when updated_at >= timestamptz '2000-01-01' then updated_at
    else now()
  end,
  fecha_vencimiento = case
    when updated_at >= timestamptz '2000-01-01' then updated_at + make_interval(days => greatest(coalesce(vigencia_dias, 15), 1))
    else now() + make_interval(days => greatest(coalesce(vigencia_dias, 15), 1))
  end,
  sincronizado = true,
  updated_at = now()
where fecha < timestamptz '2000-01-01'
   or fecha_vencimiento < timestamptz '2000-01-01';

update public.apartados
set
  fecha = case
    when updated_at >= timestamptz '2000-01-01' then updated_at
    else now()
  end,
  fecha_vencimiento = case
    when fecha_vencimiento is not null and fecha_vencimiento < timestamptz '2000-01-01'
      then now() + interval '15 days'
    else fecha_vencimiento
  end,
  sincronizado = true,
  updated_at = now()
where fecha < timestamptz '2000-01-01'
   or fecha_vencimiento < timestamptz '2000-01-01';

update public.apartados_pagos
set
  fecha = case
    when updated_at >= timestamptz '2000-01-01' then updated_at
    else now()
  end,
  sincronizado = true,
  updated_at = now()
where fecha < timestamptz '2000-01-01';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'compras_fecha_rango_check'
  ) then
    alter table public.compras
      add constraint compras_fecha_rango_check
      check (fecha >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'compras_fecha_vencimiento_rango_check'
  ) then
    alter table public.compras
      add constraint compras_fecha_vencimiento_rango_check
      check (fecha_vencimiento is null or fecha_vencimiento >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'cotizaciones_fecha_rango_check'
  ) then
    alter table public.cotizaciones
      add constraint cotizaciones_fecha_rango_check
      check (fecha >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'cotizaciones_fecha_vencimiento_rango_check'
  ) then
    alter table public.cotizaciones
      add constraint cotizaciones_fecha_vencimiento_rango_check
      check (fecha_vencimiento >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'apartados_fecha_rango_check'
  ) then
    alter table public.apartados
      add constraint apartados_fecha_rango_check
      check (fecha >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'apartados_fecha_vencimiento_rango_check'
  ) then
    alter table public.apartados
      add constraint apartados_fecha_vencimiento_rango_check
      check (fecha_vencimiento is null or fecha_vencimiento >= timestamptz '2000-01-01');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'apartados_pagos_fecha_rango_check'
  ) then
    alter table public.apartados_pagos
      add constraint apartados_pagos_fecha_rango_check
      check (fecha >= timestamptz '2000-01-01');
  end if;
end $$;

commit;
