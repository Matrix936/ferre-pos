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
