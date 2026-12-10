# Reinicio limpio del entorno de pruebas

Cuando los datos actuales no importan y queremos alinear Ferre-POS con el esquema oficial actual, este es el flujo recomendado.

## 1. Reiniciar Supabase

1. Abre el SQL Editor de Supabase.
2. Ejecuta `supabase/Borrar todo_ Supabase.sql`.
3. Después ejecuta `supabase/schema_ferre_pos_completo.sql`.

## 2. Reiniciar la base local

Ejecuta en PowerShell:

```powershell
.\scripts\sqlite\reset-local-dev-db.ps1
```

Eso elimina la base local de pruebas en `%APPDATA%\Ferre-POS`:

- `ferreteria.db`
- `ferreteria.db-wal`
- `ferreteria.db-shm`
- `ferreteria.db.plaintext.bak`
- `ferreteria.db.enc`

Y también limpia residuos viejos en `src-tauri/` si existen:

- `src-tauri/ferreteria.db`
- `src-tauri/ferreteria.db-wal`
- `src-tauri/ferreteria.db-shm`
- `src-tauri/ferreteria.db.enc`
- `src-tauri/ferreteria.db.plaintext.bak`
- `src-tauri/ferreteria.db.legacy`

## 3. Arrancar Ferre-POS

Al volver a abrir la app:

- se recrea una SQLite limpia;
- `init_db` vuelve a construir el esquema local;
- los respaldos y fotos quedan centralizados en `%APPDATA%\Ferre-POS`.

## 4. Resultado esperado

Después del reinicio limpio:

- el backend usa una sola ruta oficial para la DB local;
- Supabase queda alineado con `supabase/schema_ferre_pos_completo.sql`, que es el archivo oficial a subir;
- desaparece la ambigüedad entre datos viejos del proyecto y datos reales de la app.
