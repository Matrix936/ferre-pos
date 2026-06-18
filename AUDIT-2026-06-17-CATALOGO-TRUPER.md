# Auditoría: Reestructuración Catálogo Universal Truper

**Fecha:** 2026-06-17
**Alcance:** Separación del catálogo universal de productos del stock real,
soporte para CSVs en Windows-1252, nuevo importador Truper.

---

## Archivos modificados

| Archivo | Líneas tocadas | Cambio |
|---------|---------------|--------|
| `src-tauri/Cargo.toml` | +1 | Nueva dependencia `encoding_rs = "0.8"` |
| `src-tauri/src/lib.rs` | ~350 | 7 tipos de cambio (ver abajo) |
| `src-tauri/src/legacy_import.rs` | ~50 | Helper encoding + 4 funciones CSV |
| `src-tauri/src/backup.rs` | +2 | Constante BACKUP_TABLES |
| `src/config/views/ImportadorLegacyArticulosView.tsx` | ~90 | UI, estados, flujo |

---

## 1. Nuevas tablas en `init_db`

### `catalogo_maestro` — Catálogo universal (28 columnas)
```sql
codigo TEXT PRIMARY KEY,
clave TEXT, descripcion TEXT, margen_mercado TEXT,
caja_inner REAL, caja_master REAL, precio_base REAL,
unidad TEXT DEFAULT 'Pieza', ean_codigo_barras TEXT,
precio_minimo_venta REAL, es_alta_rotacion INTEGER,
precio_mayoreo_con_iva REAL, precio_distribuidor_con_iva REAL,
precio_publico_con_iva REAL, precio_mayoreo_sin_iva REAL,
precio_distribuidor_sin_iva REAL, precio_publico_sin_iva REAL,
marca TEXT DEFAULT 'Genérico',
precio_medio_mayoreo_sin_iva REAL, precio_medio_mayoreo_con_iva REAL,
codigo_sat TEXT, descripcion_sat TEXT,
familia_codigo TEXT, familia_descripcion TEXT,
peso_kg REAL, volumen_cm3 REAL,
dun14_inner TEXT, dun14_master TEXT,
sincronizado INTEGER, updated_at TEXT, eliminado INTEGER
```

### `inventario_tienda` — Stock físico por tienda
```sql
codigo TEXT PRIMARY KEY,
stock_actual REAL, stock_minimo REAL,
precio_costo_personalizado REAL, precio_venta_personalizado REAL,
sincronizado INTEGER, updated_at TEXT, eliminado INTEGER,
FOREIGN KEY (codigo) REFERENCES catalogo_maestro(codigo)
```

### Índices agregados
- `idx_catalogo_maestro_descripcion` (COLLATE NOCASE)
- `idx_catalogo_maestro_ean`
- `idx_catalogo_maestro_marca` (COLLATE NOCASE)
- `idx_catalogo_maestro_familia` (COLLATE NOCASE)

---

## 2. Dashboard — Cálculo de utilidad (`get_dashboard_stats_blocking`)

Las 4 variantes de la consulta de utilidad bruta fueron modificadas para usar
el nuevo catálogo en vez de la tabla `productos`:

**Antes:**
```sql
INNER JOIN productos p ON p.id = dv.producto_id
-- costo: COALESCE(NULLIF(dv.costo_unitario_pactado,0), p.precio_costo)
```

**Después:**
```sql
LEFT JOIN catalogo_maestro cm ON cm.codigo = dv.producto_id AND cm.eliminado = 0
LEFT JOIN inventario_tienda it ON it.codigo = dv.producto_id AND it.eliminado = 0 AND it.stock_actual > 0
-- costo: COALESCE(NULLIF(dv.costo_unitario_pactado,0),
--          COALESCE(NULLIF(it.precio_costo_personalizado,0),
--            cm.precio_distribuidor_con_iva, 0))
```

---

## 3. Nuevo comando Tauri: `importar_catalogo_truper`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `ruta_catalogo` | `String` | Ruta a catalogo.csv (obligatorio) |
| `ruta_catalogo_dun` | `Option<String>` | Ruta a catalogoDun.csv (opcional) |
| `ruta_inventario` | `Option<String>` | Ruta a inventario.csv (opcional) |
| **Retorno** | `ImportarCatalogoResult` | Leídos, insertados, actualizados, errores, duración ms |

### Flujo interno
1. Decodificar los 3 CSVs con `read_csv_file_to_utf8`
2. Construir mapa de columnas desde headers del CSV (con acentos literales)
3. Prepared statement `INSERT INTO catalogo_maestro ... ON CONFLICT(codigo) DO UPDATE SET ...`
4. Si hay inventario.csv: `INSERT INTO inventario_tienda ... ON CONFLICT(codigo) DO UPDATE SET ...`
5. Única transacción SQLite (`BEGIN` / `COMMIT`)
6. Parseo de números con coma decimal (`,`) como separador

### Columnas mapeadas de catalogo.csv

| Header CSV (literal) | Columna BD |
|----------------------|-----------|
| `código` | codigo |
| `clave` | clave |
| `descripción` | descripcion |
| `margen de mercado` | margen_mercado |
| `caja` | caja_inner |
| `master` | caja_master |
| `precio` | precio_base |
| `unidad` | unidad |
| `ean` | ean_codigo_barras |
| `precio mínimo de venta` | precio_minimo_venta |
| `alta rotación` | es_alta_rotacion |
| `precio mayoreo con IVA` | precio_mayoreo_con_iva |
| `precio distribuidor con IVA` | precio_distribuidor_con_iva |
| `precio público con IVA` | precio_publico_con_iva |
| `precio mayoreo sin IVA` | precio_mayoreo_sin_iva |
| `precio distribuidor sin IVA` | precio_distribuidor_sin_iva |
| `precio público sin IVA` | precio_publico_sin_iva |
| `Marca` | marca |
| `Precio Medio Mayoreo sin IVA` | precio_medio_mayoreo_sin_iva |
| `Precio Medio Mayoreo con IVA` | precio_medio_mayoreo_con_iva |
| `Codigo SAT` | codigo_sat |
| `Descripcion SAT` | descripcion_sat |
| `Familia` | familia_codigo |
| `Descripción Familia` | familia_descripcion |
| `Peso[Kg]` | peso_kg |
| `Volumen[cm3]` | volumen_cm3 |

---

## 4. Soporte de encoding Windows-1252

### Nueva función `read_csv_file_to_utf8` (legacy_import.rs)
```rust
1. Probar UTF-8 nativo → Ok(text)
2. Decodificar como Windows-1252 → Ok(text.into_owned())
3. Fallback: String::from_utf8_lossy → Ok(text)
```

### Funciones modificadas que ahora usan `from_reader(content.as_bytes())`
- `sniff_csv_delimiter` — detección de separador
- `inspect_csv_file` — selector de archivo CSV
- `analyze_csv` — análisis de columnas
- `import_mapped_products_csv` — importación CSV mapeado
- `importar_catalogo_truper_blocking` — 3 lectores (catalogo, DUN, inventario)

---

## 5. Bugs corregidos

### Bug 1: `sync_dirty_predicate` — default `"id = NEW.id"` en tablas con PK `codigo`
- **Síntoma:** `Error de base de datos: no such column: id` al hacer ON CONFLICT DO UPDATE
- **Causa:** El trigger `trg_catalogo_maestro_mark_dirty` usaba `WHERE id = NEW.id` en tablas sin columna `id`
- **Fix:** Entradas explícitas `"catalogo_maestro" => "codigo = NEW.codigo"` e `"inventario_tienda" => "codigo = NEW.codigo"`

### Bug 2: `pull_conflict_columns` — default `&["id"]` en tablas con PK `codigo`
- **Fix:** Entradas explícitas `"catalogo_maestro" => &["codigo"]` e `"inventario_tienda" => &["codigo"]`

---

## 6. Listas de tablas actualizadas

| Constante | Archivo | Línea |
|-----------|---------|-------|
| `SYNC_TABLES` | lib.rs | 125–126 |
| `PULL_TABLES` | lib.rs | 165–166 |
| `SOFT_DELETE_TABLES` | lib.rs | 228–229 |
| `BACKUP_TABLES` | backup.rs | 24–25 |

---

## 7. Frontend: Nuevo perfil "Catálogo Universal Truper"

### Archivo: `src/config/views/ImportadorLegacyArticulosView.tsx`

**Nuevos estados:**
- `truperFileCatalog` — archivo catalogo.csv seleccionado
- `truperFileDun` — archivo catalogoDun.csv seleccionado (opcional)
- `truperFileInventory` — archivo inventario.csv seleccionado (opcional)
- `truperResult` — resultado de la importación

**Nuevas funciones:**
- `handleSelectTruperFile(type)` — selector individual por tipo de archivo
- Rama `CATALOGO_TRUPER` en `executeImport()` — invoca `importar_catalogo_truper`

**UI:**
- Dropdown de perfil con opción "Catálogo Universal Truper"
- 3 botones de selección de archivo con chips removibles
- Panel de resultados con desglose por tabla y duración
- Botón "Importar Catálogo Truper" con validación de archivo requerido

---

## 8. Dependencias

| Crate | Versión | Propósito |
|-------|---------|-----------|
| `encoding_rs` | 0.8 | Decodificación Windows-1252 → UTF-8 |

---

## 9. Tablas viejas NO modificadas

Las siguientes tablas y todo el código POS que las usa permanecen intactos:
- `productos` — productos del sistema POS original
- `inventario_sucursal` — stock por sucursal del sistema POS original
- Todos los módulos: `stock_operations.rs`, `sales.rs`, `products.rs`, `traceability.rs`, `warranties.rs`, `notifications.rs`

---

## 10. Plan de rollback

```bash
# Revertir código
git checkout -- src-tauri/Cargo.toml
git checkout -- src-tauri/src/lib.rs
git checkout -- src-tauri/src/legacy_import.rs
git checkout -- src-tauri/src/backup.rs
git checkout -- src/config/views/ImportadorLegacyArticulosView.tsx

# Limpiar tablas nuevas en BD (ejecutar en consola SQLite)
# DROP TABLE IF EXISTS inventario_tienda;
# DROP TABLE IF EXISTS catalogo_maestro;
```
