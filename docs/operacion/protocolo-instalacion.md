# Protocolo de instalación por sucursal

Aplica a cada versión liberada. Orden: **Centro (piloto) → Matriz (2 PCs) → La Ciénega**.

## Antes (en la oficina)
1. `main` actualizado, `npm run qa` en verde y la versión correcta en `tauri.conf.json`, `Cargo.toml` y `package.json`.
2. `npm run tauri build`. Copia el instalador de `src-tauri\target\release\bundle\nsis\` (o `msi\`) a una carpeta `Liberaciones\<versión>\`. **Nunca borres instaladores anteriores**: son el plan de reversión.
3. Anota el commit (`git rev-parse --short HEAD`) junto al instalador.

## En cada computadora de la sucursal
1. Confirma que no hay ventas en curso y que la sincronización no tiene pendientes (Configuración → Sincronización: 0 pendientes). Si hay pendientes, espera o fuerza una sincronización.
2. Abre el reporte **Conciliación** (desde 0.2.0) y exporta el CSV como `antes_<sucursal>_<pc>_<fecha>.csv`.
3. Haz un respaldo local desde la app.
4. **Cierra la app** y copia `%APPDATA%\Ferre-POS\ferreteria.db` (y los archivos `-wal` y `-shm` si existen) a una USB o carpeta segura, con la fecha en el nombre.
5. Instala la nueva versión.
6. Abre la app, inicia sesión y verifica que la barra superior muestre la versión nueva.
7. Revisa que exista `%LOCALAPPDATA%\com.freea.ferre-pos\logs\ferre-pos.log` con la línea `[startup] Ferre-POS v<versión> iniciado`.
8. Haz una venta de prueba de bajo monto con un producto real, cancélala y verifica que el stock regrese.
9. Exporta de nuevo la Conciliación como `despues_...csv`. Debe ser igual a la de antes.

## Después (primeros días)
- Piloto: 2-3 días revisando cada día la conciliación, los logs (`error` y `warn`) y los logs de Postgres en Supabase.
- Si todo está limpio, instala en la siguiente sucursal.

## Reversión
1. Cierra la app.
2. Instala el instalador anterior (de `Liberaciones\`).
3. Si la versión nueva hizo cambios de datos que la anterior no entiende (no aplica a 0.2.0, que solo agrega un índice), restaura la copia de `ferreteria.db` del paso 4. **Solo después** de confirmar que todo lo vendido mientras tanto ya subió a la nube.
4. Avisa a la Arquitecta con el log adjunto.

## Regla especial para la versión 0.4.0 (OT-010: regla de caja D-1)
La versión 0.4.0 migra, **una sola vez por computadora**, los movimientos históricos de devolución en efectivo (incluidos los de otras sucursales que ya bajaron a esa base) y los sube a la nube. Una computadora con la versión anterior que tenga una **caja abierta** con alguna cancelación calcularía mal su corte si recibe esos movimientos ya migrados.
1. Antes de instalar, Dev 1 corre las consultas Q0-Q3 de `docs/ordenes/OT-010-plan.md` sobre una copia reciente de cada sucursal. Si aparecen filas de las categorías B, C o R, se revisan con la Arquitecta antes de instalar.
2. **Antes de instalar en cualquier computadora**, Dev 1 ejecuta en el SQL Editor de Supabase `supabase/migracion_ot015_precio_nivel_roles.sql` (columna `precio_nivel_roles`, aditiva). Sin ella, la nube rechaza la subida de `configuracion_general`.
3. Se instala en **las 4 computadoras el mismo día** (Matriz ×2, Centro y La Ciénega), **con todas las cajas cerradas** (antes de abrir o después del corte).
4. Una computadora que no se pudo actualizar ese día **no abre caja** hasta actualizarse.
5. Después de instalar, en cada sucursal: abrir caja, hacer una venta en efectivo de prueba, cancelarla con devolución en efectivo y verificar que el esperado vuelva al monto inicial.
