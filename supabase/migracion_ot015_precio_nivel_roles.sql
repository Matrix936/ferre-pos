-- OT-015 (D-4): nivel de precio como permiso por rol, configurable por sucursal.
-- Columna aditiva e idempotente. El default conserva la operación previa: todos los roles
-- pueden vender a precio de mayoreo, medio mayoreo o distribuidor.
-- Aplicar ANTES de instalar la versión que sube precio_nivel_roles: sin la columna,
-- Supabase rechaza la subida de configuracion_general (400).

alter table public.configuracion_general
  add column if not exists precio_nivel_roles text not null default 'USUARIO,ADMIN,SUPERADMIN';
