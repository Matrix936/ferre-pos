use crate::errors::AppError;
use crate::ids::current_timestamp_string;
use crate::schema::table_columns;
use crate::sqlite_json::{is_safe_identifier, json_to_sql_value, value_ref_to_json};
use crate::UUID_SYNC_TABLES;
use log::warn;
use rusqlite::types::ValueRef;
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

pub(crate) const BACKUP_TABLES: &[&str] = &[
    "sucursales",
    "empresa_config_fiscal",
    "configuracion_general",
    "usuarios",
    "usuarios_sucursales_autorizadas",
    "proveedores",
    "marcas",
    "categorias",
    "unidades",
    "productos",
    "inventario_sucursal",
    "catalogo_dun",
    "clientes",
    "clientes_datos_fiscales",
    "compras",
    "detalle_compras",
    "pagos_compras",
    "ventas",
    "detalle_ventas",
    "creditos_abonos",
    "cajas_sesiones",
    "caja_movimientos",
    "traspasos",
    "detalle_traspasos",
    "mermas_ajustes",
    "movimientos_inventario",
    "facturas_emitidas",
    "promociones",
    "promocion_sucursales",
    "devoluciones",
    "detalle_devoluciones",
    "garantias",
    "bitacora_auditoria",
    "apartados",
    "detalle_apartados",
    "apartados_pagos",
    "ordenes_compra_sugeridas",
    "detalle_ordenes_compra_sugeridas",
    "producto_trazabilidad",
    "cotizaciones",
    "cotizacion_detalles",
];

const LOCAL_ONLY_BACKUP_TABLES: &[&str] = &["notificaciones"];

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BackupLocal {
    pub(crate) version: String,
    pub(crate) generado_at: String,
    pub(crate) tablas: HashMap<String, Vec<JsonValue>>,
}

pub(crate) fn backup_dir() -> Result<PathBuf, AppError> {
    let dir = dirs::data_dir()
        .ok_or_else(|| AppError::Db("No se pudo determinar el directorio de datos del usuario.".to_string()))?
        .join("Ferre-POS")
        .join("respaldos");
    fs::create_dir_all(&dir).map_err(|error| {
        AppError::Db(format!("No se pudo crear la carpeta de respaldos: {error}"))
    })?;
    Ok(dir)
}

fn export_table(conn: &Connection, table: &str) -> Result<Vec<JsonValue>, AppError> {
    let mut stmt = conn.prepare(&format!("SELECT * FROM {table}"))?;
    let column_names: Vec<String> = stmt
        .column_names()
        .iter()
        .map(|value| value.to_string())
        .collect();
    let rows = stmt.query_map([], |row| {
        let mut object = JsonMap::new();
        for (index, name) in column_names.iter().enumerate() {
            let value = if name == "sincronizado" || name == "eliminado" {
                match row.get_ref(index)? {
                    ValueRef::Integer(value) => JsonValue::Bool(value != 0),
                    other => value_ref_to_json(other),
                }
            } else {
                value_ref_to_json(row.get_ref(index)?)
            };
            object.insert(name.clone(), value);
        }
        Ok(JsonValue::Object(object))
    })?;

    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}

pub(crate) fn build_backup(conn: &Connection) -> Result<BackupLocal, AppError> {
    let mut tablas = HashMap::new();
    for table in BACKUP_TABLES {
        tablas.insert((*table).to_string(), export_table(conn, table)?);
    }
    for table in LOCAL_ONLY_BACKUP_TABLES {
        tablas.insert((*table).to_string(), export_table(conn, table)?);
    }

    Ok(BackupLocal {
        version: "1".to_string(),
        generado_at: current_timestamp_string(),
        tablas,
    })
}

fn validate_backup_payload(backup: &BackupLocal) -> Result<(), AppError> {
    if !matches!(backup.version.as_str(), "1" | "supabase-rest-v1") {
        return Err(AppError::Validation(format!(
            "Version de respaldo no compatible: {}.",
            backup.version
        )));
    }

    let missing_tables: Vec<&str> = BACKUP_TABLES
        .iter()
        .copied()
        .filter(|table| !backup.tablas.contains_key(*table))
        .collect();
    if !missing_tables.is_empty() {
        return Err(AppError::Validation(format!(
            "El respaldo esta incompleto. Faltan tablas criticas: {}.",
            missing_tables.join(", ")
        )));
    }

    Ok(())
}

pub(crate) fn map_backup_column_to_local(
    table: &str,
    column: &str,
    is_remote_backup: bool,
) -> Option<String> {
    if is_remote_backup && UUID_SYNC_TABLES.contains(&table) && column == "uuid" {
        return Some("sync_uuid".to_string());
    }
    if is_remote_backup && table == "facturas_emitidas" && column == "uuid_sat" {
        return Some("uuid".to_string());
    }
    if is_remote_backup && column.ends_with("_uuid") {
        return None;
    }
    Some(column.to_string())
}

pub(crate) fn apply_backup_to_conn(
    conn: &mut Connection,
    backup: BackupLocal,
) -> Result<(), AppError> {
    validate_backup_payload(&backup)?;

    let is_remote_backup = backup.version == "supabase-rest-v1";
    let mut columns_by_table: HashMap<String, Vec<String>> = HashMap::new();
    for table in BACKUP_TABLES {
        columns_by_table.insert((*table).to_string(), table_columns(conn, table)?);
    }
    if !is_remote_backup {
        for table in LOCAL_ONLY_BACKUP_TABLES {
            columns_by_table.insert((*table).to_string(), table_columns(conn, table)?);
        }
    }

    conn.execute_batch("PRAGMA foreign_keys = OFF")?;
    let apply_result = (|| -> Result<(), AppError> {
        let tx = conn.transaction()?;

        if !is_remote_backup {
            for table in LOCAL_ONLY_BACKUP_TABLES.iter().rev() {
                tx.execute(&format!("DELETE FROM {table}"), [])?;
            }
        }
        for table in BACKUP_TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM {table}"), [])?;
        }

        let mut filas_con_error: Vec<String> = Vec::new();

        for table in BACKUP_TABLES.iter().chain(if is_remote_backup {
            [].iter()
        } else {
            LOCAL_ONLY_BACKUP_TABLES.iter()
        }) {
            let Some(rows) = backup.tablas.get(*table) else {
                continue;
            };

            for row in rows {
                let JsonValue::Object(object) = row else {
                    return Err(AppError::Validation(format!(
                        "La tabla {table} contiene un renglon invalido en el respaldo."
                    )));
                };

                let local_columns = columns_by_table.get(*table).ok_or_else(|| {
                    AppError::Db(format!("No se pudieron leer columnas de {table}."))
                })?;
                let mut columns = Vec::new();
                let mut values = Vec::new();
                for (column, value) in object {
                    let Some(local_column) =
                        map_backup_column_to_local(table, column, is_remote_backup)
                    else {
                        continue;
                    };
                    if !is_safe_identifier(&local_column) {
                        return Err(AppError::Validation(format!(
                            "El respaldo contiene una columna invalida: {local_column}."
                        )));
                    }
                    if !local_columns.contains(&local_column) {
                        continue;
                    }
                    columns.push(local_column);
                    values.push(json_to_sql_value(value)?);
                }

                if columns.is_empty() {
                    continue;
                }

                let placeholders = vec!["?"; columns.len()].join(", ");
                let sql = format!(
                    "INSERT OR REPLACE INTO {table} ({}) VALUES ({})",
                    columns.join(", "),
                    placeholders
                );
                if let Err(e) = tx.execute(&sql, params_from_iter(values.iter())) {
                    let id = object.get("id")
                        .or_else(|| object.get("codigo"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("?");
                    warn!("[apply-backup] fila omitida en {table}/{id}: {e}");
                    filas_con_error.push(format!("{table}/{id}: {e}"));
                }
            }
        }

        if !filas_con_error.is_empty() {
            warn!(
                "[apply-backup] {} fila(s) con error: {}",
                filas_con_error.len(),
                filas_con_error.join(" | ")
            );
        }

        let fk_violations: i64 =
            tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })?;
        if fk_violations > 0 {
            return Err(AppError::Validation(format!(
                "El respaldo no se aplico porque contiene {fk_violations} referencias invalidas."
            )));
        }

        tx.commit()?;
        if !filas_con_error.is_empty() {
            return Err(AppError::Validation(format!(
                "Respaldo aplicado parcialmente. {} fila(s) omitidas por error: {}",
                filas_con_error.len(),
                filas_con_error.join(" | ")
            )));
        }
        Ok(())
    })();

    let enable_result = conn
        .execute_batch("PRAGMA foreign_keys = ON")
        .map_err(AppError::from);
    apply_result?;
    enable_result?;
    Ok(())
}
