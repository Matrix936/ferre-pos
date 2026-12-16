use crate::errors::{map_write_error, AppError};
use crate::money::round_money;
use crate::validation::{
    normalize_email_trim, normalize_plain_trim, normalize_title_trim, normalize_upper_trim,
};
use csv::StringRecord;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::path::Path;

pub fn read_csv_file_to_utf8(file_path: &str) -> Result<String, AppError> {
    let bytes = std::fs::read(file_path)
        .map_err(|e| AppError::Validation(format!("No se pudo leer el archivo CSV: {e}")))?;
    if let Ok(text) = String::from_utf8(bytes.clone()) {
        return Ok(text);
    }
    let (text, _, had_errors) = encoding_rs::WINDOWS_1252.decode(&bytes);
    if !had_errors {
        return Ok(text.into_owned());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LegacyArticleRow {
    pub id: Option<i64>,
    pub clave: Option<String>,
    pub descripcion_articulo: Option<String>,
    pub unidad: Option<String>,
    pub codigo_barra: Option<String>,
    pub existencia_stock: Option<f64>,
    pub caducidad: Option<String>,
    pub provedor: Option<i64>,
    #[serde(default)]
    pub proveedor_nombre: Option<String>,
    pub categoria: Option<String>,
    pub marca: Option<i64>,
    #[serde(default)]
    pub marca_nombre: Option<String>,
    pub descripcion_catalogo: Option<String>,
    pub precio_compra: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub precio_venta: Option<f64>,
    pub mayoreo_apartir: Option<f64>,
    pub cant_min_stock: Option<f64>,
    pub a_granel: Option<String>,
    pub no_en_catalogo: Option<String>,
    pub ventas_negativas: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LegacyArticlesInput {
    pub sucursal_id: String,
    pub proveedor_default_id: String,
    pub rows: Vec<LegacyArticleRow>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LegacyArticlesResult {
    pub total_leidos: usize,
    pub productos_upsertados: usize,
    pub inventario_upsertado: usize,
    pub catalogos_actualizados: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UniversalImportInput {
    pub destino: String,
    pub rows: Vec<HashMap<String, JsonValue>>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UniversalImportResult {
    pub destino: String,
    pub total_leidos: usize,
    pub registros_upsertados: usize,
    pub omitidos: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedCsvFile {
    pub file_path: String,
    pub file_name: String,
    pub headers: Vec<String>,
    pub delimiter: String,
}

pub fn ensure_legacy_metadata_schema(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS productos_legacy_meta (
            producto_id TEXT PRIMARY KEY,
            legacy_id INTEGER,
            caducidad TEXT,
            descripcion_catalogo TEXT,
            mayoreo_apartir REAL,
            a_granel TEXT,
            no_en_catalogo TEXT,
            ventas_negativas TEXT,
            requiere_trazabilidad INTEGER NOT NULL DEFAULT 0
                CHECK(requiere_trazabilidad IN (0, 1)),
            created_at_legacy TEXT,
            updated_at_legacy TEXT,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (producto_id) REFERENCES productos(id)
                ON UPDATE CASCADE ON DELETE CASCADE
        );
        ",
    )?;

    let has_traceability: i64 = conn.query_row(
        "
        SELECT COUNT(*)
        FROM pragma_table_info('productos_legacy_meta')
        WHERE name = 'requiere_trazabilidad'
        ",
        [],
        |row| row.get(0),
    )?;
    if has_traceability == 0 {
        conn.execute(
            "
            ALTER TABLE productos_legacy_meta
            ADD COLUMN requiere_trazabilidad INTEGER NOT NULL DEFAULT 0
                CHECK(requiere_trazabilidad IN (0, 1))
            ",
            [],
        )?;
    }
    Ok(())
}

pub fn import_universal(
    conn: &mut Connection,
    input: UniversalImportInput,
) -> Result<UniversalImportResult, AppError> {
    let destination = normalize_upper_trim(&input.destino);
    if input.rows.is_empty() {
        return Err(AppError::Validation(
            "No hay filas para importar.".to_string(),
        ));
    }
    if !matches!(
        destination.as_str(),
        "CLIENTES" | "PROVEEDORES" | "MARCAS" | "CATEGORIAS" | "UNIDADES"
    ) {
        return Err(AppError::Validation(
            "Destino no soportado por el importador universal.".to_string(),
        ));
    }

    let total_rows = input.rows.len();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut upserted = 0usize;
    let mut skipped = 0usize;

    for (index, row) in input.rows.iter().enumerate() {
        match destination.as_str() {
            "CLIENTES" => {
                let name =
                    json_value_text(row, &["nombre", "cliente", "razonSocial", "razon_social"]);
                if name.trim().is_empty() {
                    skipped += 1;
                    continue;
                }
                let raw_id = json_value_text(row, &["id", "clienteId", "cliente_id", "clave"]);
                let id = if raw_id.trim().is_empty() {
                    catalog_id("IMPORT-CLI", &format!("{}-{}", name, index + 1))
                } else {
                    catalog_id("IMPORT-CLI", &raw_id)
                };
                let phone = normalize_plain_trim(&json_value_text(
                    row,
                    &["telefono", "tel", "celular", "phone"],
                ));
                let address = normalize_title_trim(&json_value_text(
                    row,
                    &["direccion", "domicilio", "address"],
                ));
                let nombre_normalizado = normalize_title_trim(&name);
                let credit_limit =
                    json_value_number(row, &["limiteCredito", "limite_credito", "credito"]);
                let balance = json_value_number(row, &["saldoDeudor", "saldo_deudor", "saldo"]);
                tx.execute(
                    "
                    INSERT INTO clientes (
                        id, nombre, nombres, apellido_paterno, apellido_materno,
                        telefono, direccion, limite_credito, saldo_deudor,
                        sincronizado, updated_at, eliminado
                    )
                    VALUES (?1, ?2, ?3, '', '', ?4, ?5, ?6, ?7, 0, datetime('now'), 0)
                    ON CONFLICT(id) DO UPDATE SET
                        nombre = excluded.nombre,
                        nombres = excluded.nombres,
                        apellido_paterno = excluded.apellido_paterno,
                        apellido_materno = excluded.apellido_materno,
                        telefono = excluded.telefono,
                        direccion = excluded.direccion,
                        limite_credito = excluded.limite_credito,
                        saldo_deudor = excluded.saldo_deudor,
                        eliminado = 0,
                        sincronizado = 0,
                        updated_at = datetime('now')
                    ",
                    params![
                        id,
                        nombre_normalizado.clone(),
                        nombre_normalizado,
                        phone,
                        address,
                        credit_limit.max(0.0),
                        balance.max(0.0)
                    ],
                )
                .map_err(|error| map_write_error(error, "cliente"))?;
                upserted += 1;
            }
            "PROVEEDORES" => {
                let name =
                    json_value_text(row, &["nombre", "proveedor", "razonSocial", "razon_social"]);
                if name.trim().is_empty() {
                    skipped += 1;
                    continue;
                }
                let raw_id = json_value_text(row, &["id", "proveedorId", "proveedor_id", "clave"]);
                let id = if raw_id.trim().is_empty() {
                    catalog_id("IMPORT-PROV", &format!("{}-{}", name, index + 1))
                } else {
                    catalog_id("IMPORT-PROV", &raw_id)
                };
                let contact = normalize_title_trim(&json_value_text(
                    row,
                    &["contactoNombre", "contacto_nombre", "contacto", "encargado"],
                ));
                let phone = normalize_plain_trim(&json_value_text(
                    row,
                    &["telefono", "tel", "celular", "phone"],
                ));
                let email =
                    normalize_email_trim(&json_value_text(row, &["email", "correo", "mail"]));
                let address = normalize_title_trim(&json_value_text(
                    row,
                    &["direccion", "domicilio", "address"],
                ));
                tx.execute(
                    "
                    INSERT INTO proveedores (
                        id, nombre, contacto_nombre, telefono, email, direccion,
                        sincronizado, updated_at, eliminado
                    )
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, datetime('now'), 0)
                    ON CONFLICT(id) DO UPDATE SET
                        nombre = excluded.nombre,
                        contacto_nombre = excluded.contacto_nombre,
                        telefono = excluded.telefono,
                        email = excluded.email,
                        direccion = excluded.direccion,
                        eliminado = 0,
                        sincronizado = 0,
                        updated_at = datetime('now')
                    ",
                    params![
                        id,
                        normalize_title_trim(&name),
                        contact,
                        phone,
                        email,
                        address
                    ],
                )
                .map_err(|error| map_write_error(error, "proveedor"))?;
                upserted += 1;
            }
            "MARCAS" | "CATEGORIAS" => {
                let name = json_value_text(row, &["nombre", "marca", "categoria", "descripcion"]);
                if name.trim().is_empty() {
                    skipped += 1;
                    continue;
                }
                let (table, prefix) = if destination == "MARCAS" {
                    ("marcas", "IMPORT-MARCA")
                } else {
                    ("categorias", "IMPORT-CAT")
                };
                let raw_id = json_value_text(row, &["id", "clave"]);
                let id = if raw_id.trim().is_empty() {
                    catalog_id(prefix, &name)
                } else {
                    catalog_id(prefix, &raw_id)
                };
                tx.execute(
                    &format!(
                        "
                        INSERT INTO {table} (id, nombre, sincronizado, updated_at, eliminado)
                        VALUES (?1, ?2, 0, datetime('now'), 0)
                        ON CONFLICT(id) DO UPDATE SET
                            nombre = excluded.nombre,
                            eliminado = 0,
                            sincronizado = 0,
                            updated_at = datetime('now')
                        "
                    ),
                    params![id, normalize_title_trim(&name)],
                )
                .map_err(|error| map_write_error(error, table))?;
                upserted += 1;
            }
            "UNIDADES" => {
                let name = json_value_text(row, &["nombre", "unidad", "descripcion"]);
                if name.trim().is_empty() {
                    skipped += 1;
                    continue;
                }
                let raw_id = json_value_text(row, &["id", "clave"]);
                let id = if raw_id.trim().is_empty() {
                    catalog_id("IMPORT-UNI", &name)
                } else {
                    catalog_id("IMPORT-UNI", &raw_id)
                };
                let sat_key = normalize_upper_trim(&json_value_text(
                    row,
                    &[
                        "claveSat",
                        "clave_sat",
                        "satClaveUnidad",
                        "sat_clave_unidad",
                    ],
                ));
                let sat_key = if sat_key.len() == 3 {
                    sat_key
                } else {
                    "H87".to_string()
                };
                tx.execute(
                    "
                    INSERT INTO unidades (
                        id, nombre, clave_sat, sincronizado, updated_at, eliminado
                    )
                    VALUES (?1, ?2, ?3, 0, datetime('now'), 0)
                    ON CONFLICT(id) DO UPDATE SET
                        nombre = excluded.nombre,
                        clave_sat = excluded.clave_sat,
                        eliminado = 0,
                        sincronizado = 0,
                        updated_at = datetime('now')
                    ",
                    params![id, normalize_title_trim(&name), sat_key],
                )
                .map_err(|error| map_write_error(error, "unidad"))?;
                upserted += 1;
            }
            _ => {
                return Err(AppError::Validation(
                    "Destino no soportado por el importador universal.".to_string(),
                ));
            }
        }
    }

    tx.commit()?;
    Ok(UniversalImportResult {
        destino: destination,
        total_leidos: total_rows,
        registros_upsertados: upserted,
        omitidos: skipped,
    })
}

pub(crate) fn ensure_import_catalog(
    tx: &Transaction<'_>,
    table: &str,
    prefix: &str,
    name: &str,
) -> Result<String, AppError> {
    let clean_name = normalize_title_trim(name);
    let final_name = if clean_name.is_empty() {
        match table {
            "marcas" => "SIN MARCA".to_string(),
            "categorias" => "GENERAL".to_string(),
            "unidades" => "PIEZA".to_string(),
            _ => "GENERAL".to_string(),
        }
    } else {
        clean_name
    };
    let existing = tx
        .query_row(
            &format!(
                "SELECT id FROM {table} WHERE nombre = ?1 COLLATE NOCASE AND eliminado = 0 LIMIT 1"
            ),
            [&final_name],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = catalog_id(prefix, &final_name);
    tx.execute(
        &format!(
            "
            INSERT INTO {table} (id, nombre, sincronizado, updated_at, eliminado)
            VALUES (?1, ?2, 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                nombre = excluded.nombre,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            "
        ),
        params![id, final_name],
    )
    .map_err(|error| map_write_error(error, table))?;
    Ok(id)
}

pub(crate) fn sat_clave_unidad_for_name(name: &str) -> Option<&'static str> {
    match name.trim().to_uppercase().as_str() {
        "PIEZA" => Some("H87"),
        "KG" => Some("KGM"),
        "METRO" => Some("MTR"),
        "CAJA" => Some("XBX"),
        "BOLSA" => Some("XBG"),
        "ROLLO" => Some("XRO"),
        "PAR" => Some("PR"),
        "SET" | "JUEGO" => Some("SET"),
        "BULTO" => Some("XSA"),
        _ => None,
    }
}

pub(crate) fn is_granel_unidad(name: &str) -> bool {
    matches!(name.trim().to_uppercase().as_str(), "METRO" | "KG")
}

pub(crate) fn ensure_import_unidad(
    tx: &Transaction<'_>,
    name: &str,
) -> Result<(String, String), AppError> {
    let clean_name = normalize_title_trim(name);
    let final_name = if clean_name.is_empty() {
        "PIEZA".to_string()
    } else {
        clean_name
    };
    let mapped_sat = sat_clave_unidad_for_name(&final_name);

    let existing = tx
        .query_row(
            "SELECT id, TRIM(COALESCE(clave_sat, ''))
             FROM unidades
             WHERE nombre = ?1 COLLATE NOCASE AND eliminado = 0
             LIMIT 1",
            [&final_name],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;

    if let Some((id, current_sat)) = existing {
        if current_sat.is_empty() {
            if let Some(sat) = mapped_sat {
                tx.execute(
                    "UPDATE unidades
                     SET clave_sat = ?1, sincronizado = 0, updated_at = datetime('now')
                     WHERE id = ?2",
                    params![sat, id],
                )
                .map_err(|error| map_write_error(error, "unidades"))?;
                return Ok((id, sat.to_string()));
            }
        }
        return Ok((id, current_sat));
    }

    let id = catalog_id("IMPORT-UNI", &final_name);
    let sat_insert = mapped_sat.unwrap_or("");
    tx.execute(
        "
        INSERT INTO unidades (id, nombre, clave_sat, sincronizado, updated_at, eliminado)
        VALUES (?1, ?2, ?3, 0, datetime('now'), 0)
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            clave_sat = CASE
                WHEN TRIM(COALESCE(unidades.clave_sat, '')) = '' THEN excluded.clave_sat
                ELSE unidades.clave_sat
            END,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        params![id, final_name, sat_insert],
    )
    .map_err(|error| map_write_error(error, "unidades"))?;

    let final_sat = tx
        .query_row(
            "SELECT TRIM(COALESCE(clave_sat, '')) FROM unidades WHERE id = ?1",
            [&id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .unwrap_or_else(|| sat_insert.to_string());

    Ok((id, final_sat))
}

fn find_catalog_by_legacy_id(
    tx: &Transaction<'_>,
    table: &str,
    prefixes: &[&str],
    legacy_id: i64,
) -> Result<Option<(String, String)>, AppError> {
    for prefix in prefixes {
        let candidate_id = format!("{prefix}-{legacy_id}");
        let found = tx
            .query_row(
                &format!(
                    "SELECT id, TRIM(COALESCE(nombre, ''))
                     FROM {table}
                     WHERE id = ?1 AND eliminado = 0"
                ),
                [&candidate_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        if let Some((id, name)) = found {
            let normalized_name = normalize_title_trim(&name);
            if !normalized_name.is_empty() {
                return Ok(Some((id, normalized_name)));
            }
        }
    }
    Ok(None)
}

fn find_provider_by_legacy_id(
    tx: &Transaction<'_>,
    prefixes: &[&str],
    legacy_id: i64,
) -> Result<Option<String>, AppError> {
    for prefix in prefixes {
        let candidate_id = format!("{prefix}-{legacy_id}");
        let found = tx
            .query_row(
                "SELECT id FROM proveedores WHERE id = ?1 AND eliminado = 0",
                [&candidate_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

fn upsert_import_provider(tx: &Transaction<'_>, id: &str, name: &str) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO proveedores (
            id, nombre, contacto_nombre, telefono, email, direccion,
            sincronizado, updated_at, eliminado
        )
        VALUES (?1, ?2, '', '', '', '', 0, datetime('now'), 0)
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        params![id, normalize_title_trim(name)],
    )
    .map_err(|error| map_write_error(error, "proveedor"))?;
    Ok(())
}

fn upsert_import_catalog_with_id(
    tx: &Transaction<'_>,
    table: &str,
    entity: &str,
    id: &str,
    name: &str,
    sat_key: Option<&str>,
) -> Result<(), AppError> {
    if table == "unidades" {
        tx.execute(
            "
            INSERT INTO unidades (
                id, nombre, clave_sat, sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                nombre = excluded.nombre,
                clave_sat = CASE
                    WHEN TRIM(COALESCE(unidades.clave_sat, '')) = ''
                    THEN excluded.clave_sat
                    ELSE unidades.clave_sat
                END,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![id, normalize_title_trim(name), sat_key.unwrap_or("H87")],
        )
        .map_err(|error| map_write_error(error, entity))?;
    } else {
        tx.execute(
            &format!(
                "
                INSERT INTO {table} (id, nombre, sincronizado, updated_at, eliminado)
                VALUES (?1, ?2, 0, datetime('now'), 0)
                ON CONFLICT(id) DO UPDATE SET
                    nombre = excluded.nombre,
                    eliminado = 0,
                    sincronizado = 0,
                    updated_at = datetime('now')
                "
            ),
            params![id, normalize_title_trim(name)],
        )
        .map_err(|error| map_write_error(error, entity))?;
    }
    Ok(())
}

pub fn import_legacy_articles(
    conn: &mut Connection,
    input: LegacyArticlesInput,
) -> Result<LegacyArticlesResult, AppError> {
    let branch_id = input.sucursal_id.trim().to_string();
    if branch_id.is_empty() {
        return Err(AppError::Validation(
            "Selecciona una sucursal válida para importar.".to_string(),
        ));
    }
    if input.rows.is_empty() {
        return Err(AppError::Validation(
            "No hay filas para importar.".to_string(),
        ));
    }
    let default_provider_id = if input.proveedor_default_id.trim().is_empty() {
        "PROV-SIN-ASIGNAR".to_string()
    } else {
        input.proveedor_default_id.trim().to_string()
    };
    let total_rows = input.rows.len();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let branch_exists: i64 = tx.query_row(
        "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
        [&branch_id],
        |row| row.get(0),
    )?;
    if branch_exists == 0 {
        return Err(AppError::Validation(
            "La sucursal seleccionada no existe o está eliminada.".to_string(),
        ));
    }
    upsert_import_provider(&tx, &default_provider_id, "PROVEEDOR SIN ASIGNAR")?;
    ensure_legacy_metadata_schema(&tx)?;

    let mut products_upserted = 0usize;
    let mut inventory_upserted = 0usize;
    let mut catalogs_updated = 0usize;

    for (index, row) in input.rows.iter().enumerate() {
        let description = row
            .descripcion_articulo
            .as_ref()
            .map(|value| normalize_title_trim(value))
            .unwrap_or_default();
        if description.is_empty() {
            continue;
        }
        let product_id = if let Some(legacy_id) = row.id {
            format!("LEGACY-ART-{legacy_id}")
        } else if let Some(code) = &row.clave {
            let code = code.trim();
            if code.is_empty() {
                format!("LEGACY-ART-AUTO-{}", index + 1)
            } else {
                catalog_id("LEGACY-ART", code)
            }
        } else {
            format!("LEGACY-ART-AUTO-{}", index + 1)
        };

        let provider_id =
            if let Some(provider_name) = optional_normalized_name(row.proveedor_nombre.as_ref()) {
                let id = row
                    .provedor
                    .map(|legacy_id| format!("LEGACY-PROV-{legacy_id}"))
                    .unwrap_or_else(|| catalog_id("LEGACY-PROV", &provider_name));
                upsert_import_provider(&tx, &id, &provider_name)?;
                catalogs_updated += 1;
                id
            } else if let Some(legacy_id) = row.provedor {
                if let Some(id) = find_provider_by_legacy_id(
                    &tx,
                    &["IMPORT-PROV", "LEGACY-PROV", "PROV", "PROVEEDOR"],
                    legacy_id,
                )? {
                    id
                } else {
                    let id = format!("LEGACY-PROV-{legacy_id}");
                    upsert_import_provider(&tx, &id, &format!("PROVEEDOR LEGACY #{legacy_id}"))?;
                    catalogs_updated += 1;
                    id
                }
            } else {
                default_provider_id.clone()
            };

        let (brand_id, brand_name) =
            if let Some(name) = optional_normalized_name(row.marca_nombre.as_ref()) {
                let id = row
                    .marca
                    .map(|legacy_id| format!("LEGACY-MARCA-{legacy_id}"))
                    .unwrap_or_else(|| catalog_id("LEGACY-MARCA", &name));
                (id, name)
            } else if let Some(legacy_id) = row.marca {
                find_catalog_by_legacy_id(
                    &tx,
                    "marcas",
                    &["IMPORT-MARCA", "LEGACY-MARCA", "MARCA"],
                    legacy_id,
                )?
                .unwrap_or_else(|| {
                    (
                        "LEGACY-MARCA-SIN_MARCA".to_string(),
                        "SIN MARCA".to_string(),
                    )
                })
            } else {
                (
                    "LEGACY-MARCA-SIN_MARCA".to_string(),
                    "SIN MARCA".to_string(),
                )
            };
        upsert_import_catalog_with_id(&tx, "marcas", "marca", &brand_id, &brand_name, None)?;

        let category_name = row
            .categoria
            .as_ref()
            .map(|value| normalize_title_trim(value))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "GENERAL".to_string());
        let category_id = catalog_id("LEGACY-CAT", &category_name);
        upsert_import_catalog_with_id(
            &tx,
            "categorias",
            "categoría",
            &category_id,
            &category_name,
            None,
        )?;

        let unit_name = row
            .unidad
            .as_ref()
            .map(|value| normalize_title_trim(value))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "PIEZA".to_string());
        let unit_id = catalog_id("LEGACY-UNI", &unit_name);
        upsert_import_catalog_with_id(
            &tx,
            "unidades",
            "unidad",
            &unit_id,
            &unit_name,
            Some("H87"),
        )?;
        catalogs_updated += 3;

        let cost = round_money(row.precio_compra.unwrap_or(0.0).max(0.0));
        let sale_price = round_money(
            row.precio_venta
                .filter(|value| *value > 0.0)

                .unwrap_or(0.0),
        );
        let provider_code = row
            .clave
            .as_ref()
            .map(|value| normalize_upper_trim(value))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| format!("LEGACY-COD-{}", index + 1));
        let barcode = row
            .codigo_barra
            .as_ref()
            .map(|value| normalize_upper_trim(value))
            .filter(|value| !value.is_empty());
        let expiration = row
            .caducidad
            .as_ref()
            .map(|value| normalize_plain_trim(value))
            .filter(|value| !value.is_empty());
        let catalog_description = row
            .descripcion_catalogo
            .as_ref()
            .map(|value| normalize_title_trim(value))
            .filter(|value| !value.is_empty());

        tx.execute(
            "
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
                descripcion, marca_id, categoria_id, unidad_id,
                precio_costo, costo_promedio,
                precio_venta, sat_clave_prod_serv, sat_clave_unidad,
                mayoreo_apartir, a_granel,
                no_en_catalogo, ventas_negativas, requiere_trazabilidad, caducidad,
                descripcion_catalogo, sincronizado, updated_at, eliminado
            )
            VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, '01010101', 'H87', ?13, ?14, ?15, ?16, ?17, ?18, ?19, 0, datetime('now'), 0
            )
            ON CONFLICT(id) DO UPDATE SET
                codigo_barras = excluded.codigo_barras,
                codigo_proveedor = excluded.codigo_proveedor,
                proveedor_id = excluded.proveedor_id,
                clave_producto = excluded.clave_producto,
                descripcion = excluded.descripcion,
                marca_id = excluded.marca_id,
                categoria_id = excluded.categoria_id,
                unidad_id = excluded.unidad_id,
                precio_costo = excluded.precio_costo,
                costo_promedio = excluded.costo_promedio,
                precio_venta = excluded.precio_venta,
                sat_clave_prod_serv = excluded.sat_clave_prod_serv,
                sat_clave_unidad = excluded.sat_clave_unidad,
                mayoreo_apartir = excluded.mayoreo_apartir,
                a_granel = excluded.a_granel,
                no_en_catalogo = excluded.no_en_catalogo,
                ventas_negativas = excluded.ventas_negativas,
                requiere_trazabilidad = excluded.requiere_trazabilidad,
                caducidad = excluded.caducidad,
                descripcion_catalogo = excluded.descripcion_catalogo,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                product_id,
                barcode,
                provider_code,
                provider_id,
                provider_code,
                description,
                brand_id,
                category_id,
                unit_id,
                cost,
                cost,
                sale_price,
                row.mayoreo_apartir.unwrap_or(0.0).max(0.0),
                legacy_truthy(row.a_granel.as_ref()),
                legacy_truthy(row.no_en_catalogo.as_ref()),
                legacy_truthy(row.ventas_negativas.as_ref()),
                0,
                expiration,
                catalog_description
            ],
        )
        .map_err(|error| map_write_error(error, "producto"))?;
        products_upserted += 1;

        tx.execute(
            "
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_venta, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                0, datetime('now'), 0)
            ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
                stock = excluded.stock,
                stock_minimo = excluded.stock_minimo,
                costo_promedio = excluded.costo_promedio,
                precio_venta = excluded.precio_venta,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                product_id,
                branch_id,
                row.existencia_stock.unwrap_or(0.0).max(0.0),
                row.cant_min_stock.unwrap_or(0.0).max(0.0),
                cost,
                sale_price
            ],
        )
        .map_err(|error| map_write_error(error, "inventario"))?;
        inventory_upserted += 1;

        tx.execute(
            "
            INSERT INTO productos_legacy_meta (
                producto_id, legacy_id, caducidad, descripcion_catalogo,
                mayoreo_apartir, a_granel, no_en_catalogo, ventas_negativas,
                requiere_trazabilidad, created_at_legacy, updated_at_legacy,
                sincronizado, updated_at, eliminado
            )
            VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11,
                0, datetime('now'), 0
            )
            ON CONFLICT(producto_id) DO UPDATE SET
                legacy_id = excluded.legacy_id,
                caducidad = excluded.caducidad,
                descripcion_catalogo = excluded.descripcion_catalogo,
                mayoreo_apartir = excluded.mayoreo_apartir,
                a_granel = excluded.a_granel,
                no_en_catalogo = excluded.no_en_catalogo,
                ventas_negativas = excluded.ventas_negativas,
                requiere_trazabilidad = excluded.requiere_trazabilidad,
                created_at_legacy = excluded.created_at_legacy,
                updated_at_legacy = excluded.updated_at_legacy,
                sincronizado = 0,
                updated_at = datetime('now'),
                eliminado = 0
            ",
            params![
                product_id,
                row.id,
                row.caducidad
                    .as_ref()
                    .map(|value| normalize_plain_trim(value)),
                row.descripcion_catalogo
                    .as_ref()
                    .map(|value| normalize_title_trim(value)),
                row.mayoreo_apartir,
                row.a_granel
                    .as_ref()
                    .map(|value| normalize_title_trim(value)),
                row.no_en_catalogo
                    .as_ref()
                    .map(|value| normalize_title_trim(value)),
                row.ventas_negativas
                    .as_ref()
                    .map(|value| normalize_title_trim(value)),
                0,
                row.created_at
                    .as_ref()
                    .map(|value| normalize_plain_trim(value)),
                row.updated_at
                    .as_ref()
                    .map(|value| normalize_plain_trim(value))
            ],
        )?;
    }

    tx.commit()?;
    Ok(LegacyArticlesResult {
        total_leidos: total_rows,
        productos_upsertados: products_upserted,
        inventario_upsertado: inventory_upserted,
        catalogos_actualizados: catalogs_updated,
    })
}

pub fn catalog_id(prefix: &str, raw: &str) -> String {
    let mut output = String::with_capacity(raw.len());
    for character in raw.trim().chars() {
        if character.is_ascii_alphanumeric() {
            output.push(character.to_ascii_uppercase());
        } else if matches!(character, ' ' | '-' | '_' | '/') {
            output.push('_');
        }
    }
    while output.contains("__") {
        output = output.replace("__", "_");
    }
    let output = output.trim_matches('_');
    if output.is_empty() {
        format!("{prefix}-GEN")
    } else {
        format!("{prefix}-{output}")
    }
}

pub fn optional_normalized_name(value: Option<&String>) -> Option<String> {
    value
        .map(|text| normalize_title_trim(text))
        .filter(|text| !text.is_empty())
}

pub fn legacy_truthy(value: Option<&String>) -> i64 {
    let normalized = value
        .map(|text| normalize_upper_trim(text))
        .unwrap_or_default()
        .replace('Í', "I");
    matches!(
        normalized.as_str(),
        "1" | "SI" | "S" | "TRUE" | "VERDADERO" | "YES" | "Y" | "X"
    ) as i64
}

pub fn json_value_text(row: &HashMap<String, JsonValue>, aliases: &[&str]) -> String {
    for alias in aliases {
        if let Some(text) = row.get(*alias).and_then(json_scalar_text) {
            if !text.is_empty() {
                return text;
            }
        }
    }
    for alias in aliases {
        let normalized_alias = normalize_import_key(alias);
        for (key, value) in row {
            if normalize_import_key(key) == normalized_alias {
                if let Some(text) = json_scalar_text(value) {
                    if !text.is_empty() {
                        return text;
                    }
                }
            }
        }
    }
    String::new()
}

pub fn json_value_number(row: &HashMap<String, JsonValue>, aliases: &[&str]) -> f64 {
    parse_non_negative_number(&json_value_text(row, aliases))
}

pub fn csv_value(
    record: &StringRecord,
    column_indexes: &HashMap<String, usize>,
    field: &str,
) -> String {
    column_indexes
        .get(field)
        .and_then(|index| record.get(*index))
        .map(normalize_plain_trim)
        .unwrap_or_default()
}

pub fn inspect_csv_file(path: &Path) -> Result<SelectedCsvFile, AppError> {
    let file_path = path.to_string_lossy().to_string();
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "archivo.csv".to_string());
    let delimiter = sniff_csv_delimiter(&file_path);
    let content = read_csv_file_to_utf8(&file_path)?;
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .delimiter(delimiter)
        .from_reader(content.as_bytes());
    let headers = reader
        .headers()
        .map_err(|error| {
            AppError::Validation(format!(
                "No se detectaron encabezados válidos en el CSV: {error}"
            ))
        })?
        .iter()
        .map(|header| header.trim().to_string())
        .collect::<Vec<_>>();
    if headers.is_empty() {
        return Err(AppError::Validation(
            "El CSV seleccionado no tiene encabezados.".to_string(),
        ));
    }
    Ok(SelectedCsvFile {
        file_path,
        file_name,
        headers,
        delimiter: delimiter_label(delimiter),
    })
}

fn normalize_import_key(value: &str) -> String {
    value
        .chars()
        .filter_map(|character| match character {
            'Á' | 'À' | 'Â' | 'Ä' | 'Ã' | 'á' | 'à' | 'â' | 'ä' | 'ã' => Some('a'),
            'É' | 'È' | 'Ê' | 'Ë' | 'é' | 'è' | 'ê' | 'ë' => Some('e'),
            'Í' | 'Ì' | 'Î' | 'Ï' | 'í' | 'ì' | 'î' | 'ï' => Some('i'),
            'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' | 'ó' | 'ò' | 'ô' | 'ö' | 'õ' => Some('o'),
            'Ú' | 'Ù' | 'Û' | 'Ü' | 'ú' | 'ù' | 'û' | 'ü' => Some('u'),
            'Ñ' | 'ñ' => Some('n'),
            character if character.is_ascii_alphanumeric() => Some(character.to_ascii_lowercase()),
            _ => None,
        })
        .collect()
}

fn json_scalar_text(value: &JsonValue) -> Option<String> {
    let text = match value {
        JsonValue::String(text) => text.trim().to_string(),
        JsonValue::Number(number) => number.to_string(),
        JsonValue::Bool(flag) => flag.to_string(),
        _ => return None,
    };
    Some(text)
}

fn parse_non_negative_number(raw: &str) -> f64 {
    if raw.trim().is_empty() {
        return 0.0;
    }
    let normalized = if raw.rfind(',') > raw.rfind('.') {
        raw.replace('.', "").replace(',', ".")
    } else {
        raw.replace(',', "")
    }
    .replace('$', "")
    .trim()
    .to_string();
    normalized.parse::<f64>().unwrap_or(0.0).max(0.0)
}

fn sniff_csv_delimiter(file_path: &str) -> u8 {
    let content = read_csv_file_to_utf8(file_path).unwrap_or_default();
    let first_line = content
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default();
    let comma = first_line.matches(',').count();
    let semicolon = first_line.matches(';').count();
    let tab = first_line.matches('\t').count();
    if semicolon >= comma && semicolon >= tab && semicolon > 0 {
        b';'
    } else if tab >= comma && tab >= semicolon && tab > 0 {
        b'\t'
    } else {
        b','
    }
}

fn delimiter_label(delimiter: u8) -> String {
    match delimiter {
        b';' => "PUNTO_COMA".to_string(),
        b'\t' => "TAB".to_string(),
        _ => "COMA".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_are_stable_and_clean() {
        assert_eq!(catalog_id("MARCA", " Truper / Pro "), "MARCA-TRUPER_PRO");
        assert_eq!(catalog_id("MARCA", "///"), "MARCA-GEN");
    }

    #[test]
    fn legacy_booleans_accept_common_variants() {
        assert_eq!(legacy_truthy(Some(&"Sí".to_string())), 1);
        assert_eq!(legacy_truthy(Some(&"TRUE".to_string())), 1);
        assert_eq!(legacy_truthy(Some(&"No".to_string())), 0);
    }

    #[test]
    fn money_parser_supports_mexican_and_international_formats() {
        assert_eq!(parse_non_negative_number("$1,234.50"), 1234.5);
        assert_eq!(parse_non_negative_number("1.234,50"), 1234.5);
        assert_eq!(parse_non_negative_number("-20"), 0.0);
    }

    #[test]
    fn json_aliases_are_case_and_separator_insensitive() {
        let row = HashMap::from([(
            "Razón Social".to_string(),
            JsonValue::String("Cliente Demo".to_string()),
        )]);
        assert_eq!(
            json_value_text(&row, &["razon_social"]),
            "Cliente Demo".to_string()
        );
    }

    #[test]
    fn legacy_metadata_schema_is_idempotent_and_adds_traceability() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE productos (id TEXT PRIMARY KEY);
            CREATE TABLE productos_legacy_meta (
                producto_id TEXT PRIMARY KEY,
                legacy_id INTEGER
            );
            ",
        )
        .map_err(|error| error.to_string())?;

        ensure_legacy_metadata_schema(&conn).map_err(|error| error.to_string())?;
        ensure_legacy_metadata_schema(&conn).map_err(|error| error.to_string())?;

        let columns: i64 = conn
            .query_row(
                "
            SELECT COUNT(*)
            FROM pragma_table_info('productos_legacy_meta')
            WHERE name = 'requiere_trazabilidad'
            ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(columns, 1);
        Ok(())
    }

    #[test]
    fn universal_import_rolls_back_the_whole_batch_on_write_error() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE clientes (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                telefono TEXT NOT NULL UNIQUE,
                direccion TEXT NOT NULL,
                limite_credito REAL NOT NULL DEFAULT 0,
                saldo_deudor REAL NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            ",
        )
        .map_err(|error| error.to_string())?;
        let input = UniversalImportInput {
            destino: "clientes".to_string(),
            rows: vec![
                HashMap::from([
                    ("id".to_string(), JsonValue::String("1".to_string())),
                    (
                        "nombre".to_string(),
                        JsonValue::String("Cliente Uno".to_string()),
                    ),
                    (
                        "telefono".to_string(),
                        JsonValue::String("5551234567".to_string()),
                    ),
                ]),
                HashMap::from([
                    ("id".to_string(), JsonValue::String("2".to_string())),
                    (
                        "nombre".to_string(),
                        JsonValue::String("Cliente Dos".to_string()),
                    ),
                    (
                        "telefono".to_string(),
                        JsonValue::String("5551234567".to_string()),
                    ),
                ]),
            ],
        };

        assert!(import_universal(&mut conn, input).is_err());
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM clientes", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(rows, 0);
        Ok(())
    }

    #[test]
    fn legacy_import_persists_product_inventory_and_metadata() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE sucursales (
                id TEXT PRIMARY KEY,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE proveedores (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                contacto_nombre TEXT NOT NULL DEFAULT '',
                telefono TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                direccion TEXT NOT NULL DEFAULT '',
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE marcas (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE categorias (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE unidades (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                clave_sat TEXT NOT NULL DEFAULT '',
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE productos (
                id TEXT PRIMARY KEY,
                codigo_barras TEXT,
                codigo_proveedor TEXT NOT NULL,
                proveedor_id TEXT NOT NULL,
                clave_producto TEXT NOT NULL,
                descripcion TEXT NOT NULL,
                marca_id TEXT NOT NULL DEFAULT '',
                categoria_id TEXT NOT NULL DEFAULT '',
                unidad_id TEXT NOT NULL DEFAULT '',
                precio_costo REAL NOT NULL,
                costo_promedio REAL NOT NULL,
                precio_venta REAL NOT NULL,
                precio_distribuidor_con_iva REAL NOT NULL DEFAULT 0,
                precio_mayoreo_con_iva REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo_con_iva REAL NOT NULL DEFAULT 0,
                sat_clave_prod_serv TEXT NOT NULL,
                sat_clave_unidad TEXT NOT NULL,
                mayoreo_apartir REAL NOT NULL DEFAULT 0,
                a_granel INTEGER NOT NULL DEFAULT 0,
                no_en_catalogo INTEGER NOT NULL DEFAULT 0,
                ventas_negativas INTEGER NOT NULL DEFAULT 0,
                requiere_trazabilidad INTEGER NOT NULL DEFAULT 0,
                caducidad TEXT,
                descripcion_catalogo TEXT,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (proveedor_id) REFERENCES proveedores(id)
            );
            CREATE TABLE inventario_sucursal (
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                stock REAL NOT NULL,
                stock_minimo REAL NOT NULL,
                costo_promedio REAL NOT NULL,
                precio_venta REAL NOT NULL,
                precio_distribuidor REAL NOT NULL DEFAULT 0,
                precio_mayoreo REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo REAL NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (producto_id, sucursal_id),
                FOREIGN KEY (producto_id) REFERENCES productos(id),
                FOREIGN KEY (sucursal_id) REFERENCES sucursales(id)
            );
            INSERT INTO sucursales (id, eliminado) VALUES ('SUC-1', 0);
            ",
        )
        .map_err(|error| error.to_string())?;
        let row: LegacyArticleRow = serde_json::from_value(serde_json::json!({
            "id": 15,
            "clave": "MART-15",
            "descripcionArticulo": "Martillo carpintero",
            "unidad": "Pieza",
            "existenciaStock": 8,
            "categoria": "Herramienta",
            "marcaNombre": "Truper",
            "proveedorNombre": "Proveedor Uno",
            "precioCompra": 80,
            "precioVenta": 120,
            "cantMinStock": 2,
            "aGranel": "No",
            "ventasNegativas": "No"
        }))
        .map_err(|error| error.to_string())?;
        let result = import_legacy_articles(
            &mut conn,
            LegacyArticlesInput {
                sucursal_id: "SUC-1".to_string(),
                proveedor_default_id: String::new(),
                rows: vec![row],
            },
        )
        .map_err(|error| error.to_string())?;

        assert_eq!(result.productos_upsertados, 1);
        assert_eq!(result.inventario_upsertado, 1);
        let product: (String, i64) = conn
            .query_row(
                "
                SELECT descripcion, requiere_trazabilidad
                FROM productos
                WHERE id = 'LEGACY-ART-15'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(product.0, "MARTILLO CARPINTERO");
        assert_eq!(product.1, 0);
        let stock: f64 = conn
            .query_row(
                "
                SELECT stock
                FROM inventario_sucursal
                WHERE producto_id = 'LEGACY-ART-15' AND sucursal_id = 'SUC-1'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(stock, 8.0);
        let metadata_traceability: i64 = conn
            .query_row(
                "
                SELECT requiere_trazabilidad
                FROM productos_legacy_meta
                WHERE producto_id = 'LEGACY-ART-15'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(metadata_traceability, 0);
        Ok(())
    }
}
