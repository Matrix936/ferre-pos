# Protocolo de instalación por sucursal

Aplica a cada versión liberada. Orden de sucursales: **Matriz PC1 → Matriz PC2 → Centro → La Ciénega**.

## Antes (en la oficina)
1. `main` actualizado, `npm run qa` en verde y la versión correcta en `tauri.conf.json`, `Cargo.toml` y `package.json`.
2. `npm run tauri build`. Copia el instalador de `src-tauri\target\release\bundle\nsis\` (o `msi\`) a una carpeta `Liberaciones\<versión>\`. **Nunca borres instaladores anteriores**: son el plan de reversión.
3. Anota el commit (`git rev-parse --short HEAD`) junto al instalador.

## Instalación 0.5.0 (salto directo)

> **Importante:** Ya no se instalan 0.2.0, 0.3.0 ni 0.4.0 por separado. Se hace una sola instalación directa a **0.5.0** en las **4 PCs el mismo día** (domingo, sin operación) para evitar convivencia entre la versión vieja y la migración histórica de caja (OT-010, regla D-1).

Sigue este orden estricto:

1. **Sincronizar las 4 PCs con la versión vieja hasta cola vacía; corte en las 4 cajas.**
   - Confirma en cada PC que no hay ventas en curso, que **Configuración → Sincronización** marca **0 pendientes** y que las 4 cajas tienen su corte cerrado.
   - Si alguna PC tiene pendientes, espera o fuerza la sincronización antes de cerrar.
2. **Cerrar la app en las 4 PCs; la versión vieja no vuelve a abrirse.**
   - Una vez cerradas las 4 computadoras, ninguna PC con la versión anterior debe abrirse ni conectarse a la nube mientras se actualiza a 0.5.0.
3. **Copia del archivo de base de cada PC y exportación completa de Supabase.**
   - En cada PC (con la app cerrada), copia `%APPDATA%\Ferre-POS\ferreteria.db` (y los archivos `-wal` y `-shm` si existen) a una USB o carpeta segura con el nombre de la PC y la fecha.
   - Realiza un respaldo/exportación completa del proyecto de Supabase antes de tocar su esquema.
4. **Verificación previa y `migracion_0.5.0.sql` en Supabase.**
   - En Supabase Dashboard → SQL Editor, ejecuta [supabase/migracion_0.5.0.sql](../../supabase/migracion_0.5.0.sql) (incluye verificación previa, `precio_nivel_roles`, `sync_watermarks` y verificación posterior; **NUNCA** ejecutar `Borrar todo_ Supabase.sql`).
   - Confirma que la verificación posterior devuelve `precio_nivel_roles` en `configuracion_general` y las 44 tablas en `sync_watermarks(NULL)`.
5. **Matriz PC1: instalar 0.5.0, primer arranque SIN RED; migraciones, `consultas-ensayo`, prueba de humo.**
   - Desconecta la red de Matriz PC1.
   - Instala 0.5.0 y abre la app **sin red**: verifica que la barra superior muestre `0.5.0` y que `%LOCALAPPDATA%\com.freea.ferre-pos\logs\ferre-pos.log` registre `[startup] Ferre-POS v0.5.0 iniciado` sin errores de migración.
   - Exporta la **Conciliación** inicial y, sobre una copia de verificación si aplica, corre [docs/operacion/consultas-ensayo-0.5.0.sql](consultas-ensayo-0.5.0.sql) para confirmar que los conteos por tabla se conservan y que `ot010_regla_caja_d1` quedó en `schema_migrations`.
   - Ejecuta la **prueba de humo** local: login de cajero, abrir caja, venta pequeña en efectivo, cancelación con devolución en efectivo (confirmar que stock y esperado regresan al monto inicial) y corte.
6. **Si pasa: conectar la red y sincronizar (PUNTO DE NO RETORNO). Si falla: restaurar el archivo de base y reinstalar la versión vieja.**
   - **PUNTO DE NO RETORNO:** al conectar la red y sincronizar Matriz PC1, la migración histórica de caja (OT-010) y los cambios de 0.5.0 suben a Supabase.
   - Si la prueba de humo falla y no se resuelve en 1 hora **antes de conectar la red**: cierra la app, restaura el archivo `ferreteria.db` guardado en el paso 3, reinstala el instalador anterior de `Liberaciones\` y no toques ninguna otra PC.
7. **Instalar las otras 3 PCs (Matriz PC2, Centro y La Ciénega).**
   - Repite el mismo flujo en cada PC: instalar 0.5.0, primer arranque **sin red**, verificar versión/log y migraciones, prueba de humo, y luego conectar la red y sincronizar hasta cola vacía.
8. **Revisar cuarentena y conciliación; reingresar la contraseña SMTP nueva; avisos a la dueña.**
   - En cada PC revisa **Configuración → Sincronización** (0 pendientes, revisar si hay filas en cuarentena) y exporta de nuevo la **Conciliación** para confirmar que no aparecieron descuadres nuevos.
   - Reingresa en cada PC la contraseña SMTP nueva rotada por la dueña (ya no se sincroniza por la nube).
   - Avisa a la dueña y a los cajeros los cambios visibles de 0.5.0:
     - **Totales por día corregidos** (hora local de la sucursal; los totales de días pasados pueden cambiar ligeramente respecto a la versión anterior).
     - **Precio bajo el mínimo con autorización** (motivo obligatorio o autorizador externo según rol/sucursal).
     - **Contraseñas mínimas** al crear usuarios o cambiar contraseñas (8 caracteres con letra y número para administradores; 6 para cajeros).
     - Aviso de cambio de precios en F4 y etiquetas legibles en pantallas/tickets.

## Después (primeros días)
- Lunes a la apertura: Dev 1 en línea con la Matriz.
- Durante los primeros 2–3 días revisar diariamente la conciliación, los logs (`error` y `warn`), la cuarentena de sincronización y los logs de Postgres en Supabase.
- La primera reimportación del catálogo Truper después de instalar actualizará ~16,000 productos una sola vez (recupera los códigos de margen); hacerla en un día de poca venta, nunca el día de la instalación.

## Reversión
1. Cierra la app.
2. Instala el instalador anterior (de `Liberaciones\`).
3. Si se requiere volver al estado previo al salto, restaura la copia de `ferreteria.db` del paso 3 **solo después** de confirmar que cualquier venta hecha mientras tanto ya fue respaldada o subida a la nube (y si se superó el punto de no retorno en Supabase, coordina la restauración del respaldo de Supabase con la Arquitecta).
4. Avisa a la Arquitecta con el log adjunto.
