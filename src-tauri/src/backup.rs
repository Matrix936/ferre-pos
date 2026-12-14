use crate::errors::AppError;
use crate::ids::current_timestamp_string;
use crate::schema::table_columns;
use crate::sqlite_json::{is_safe_identifier, json_to_sql_value, value_ref_to_json};
use crate::UUID_SYNC_TABLES;
use log::{error, warn};
use rusqlite::types::ValueRef;
use rusqlite::{params, params_from_iter, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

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

const LOCAL_ONLY_BACKUP_TABLES: &[&str] = &["notificaciones", "tickets_espera"];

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

fn create_pre_restore_snapshot_in_dir(
    conn: &Connection,
    dir: &Path,
) -> Result<PathBuf, AppError> {
    fs::create_dir_all(dir).map_err(|error| {
        AppError::Db(format!("No se pudo crear la carpeta de respaldos: {error}"))
    })?;
    let safe_ts: String = current_timestamp_string()
        .chars()
        .map(|ch| match ch {
            ':' | ' ' | '/' | '\\' => '-',
            other => other,
        })
        .collect();
    let snapshot_path = dir.join(format!("pre_restauracion_{safe_ts}.db"));
    let escaped = snapshot_path.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!("VACUUM INTO '{escaped}';"))
        .map_err(|error| {
            AppError::Db(format!(
                "No se pudo crear la copia de seguridad previa a la restauración: {error}"
            ))
        })?;

    // Verificación de defensa en profundidad: lee solo los 16 bytes de cabecera
    // para garantizar que nunca quede una copia sin cifrar en disco.
    let mut file = fs::File::open(&snapshot_path).map_err(|err| {
        AppError::Db(format!(
            "No se pudo verificar el cifrado de la copia previa: {err}"
        ))
    })?;
    let mut header = [0u8; 16];
    file.read_exact(&mut header).map_err(|err| {
        AppError::Db(format!(
            "No se pudo leer la cabecera de la copia previa: {err}"
        ))
    })?;
    drop(file);
    if header == *b"SQLite format 3\0" {
        if let Err(remove_err) = fs::remove_file(&snapshot_path) {
            error!(
                "[apply-backup] no se pudo eliminar la copia previa sin cifrar {}: {remove_err}",
                snapshot_path.display()
            );
        }
        return Err(AppError::Crypto(
            "La copia previa generada por VACUUM INTO quedó sin cifrar; se eliminó y se canceló la restauración."
                .to_string(),
        ));
    }

    Ok(snapshot_path)
}

pub(crate) fn create_pre_restore_snapshot(conn: &Connection) -> Result<PathBuf, AppError> {
    let dir = backup_dir()?;
    create_pre_restore_snapshot_in_dir(conn, &dir)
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
            if table == "configuracion_general" && name == "smtp_password" {
                continue;
            }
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
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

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
                "[apply-backup] {} fila(s) con error; se revierte la restauracion: {}",
                filas_con_error.len(),
                filas_con_error.join(" | ")
            );
            return Err(AppError::Validation(format!(
                "No se restauró nada; tus datos actuales siguen intactos. Filas con error: {}",
                filas_con_error.join(" | ")
            )));
        }

        if is_remote_backup {
            cleanup_remote_scoped_orphans(&tx)?;
        }

        let (fk_violations, fk_details) = describe_foreign_key_violations(&tx, 20)?;
        if fk_violations > 0 {
            let details = if fk_details.is_empty() {
                String::new()
            } else {
                format!(" Detalle: {}.", fk_details.join(" | "))
            };
            return Err(AppError::Validation(format!(
                "No se restauró nada; tus datos actuales siguen intactos. El respaldo contiene {fk_violations} referencias inválidas.{details}"
            )));
        }

        tx.commit()?;
        Ok(())
    })();

    let enable_result = conn
        .execute_batch("PRAGMA foreign_keys = ON")
        .map_err(AppError::from);
    apply_result?;
    enable_result?;
    Ok(())
}

fn cleanup_remote_scoped_orphans(tx: &Transaction<'_>) -> Result<(), AppError> {
    // En una restauracion desde nube para una sucursal/equipo, algunas tablas hijas pueden
    // traer registros remotos cuyo encabezado no pertenece al alcance descargado.
    // Esos registros no son utiles localmente y solo bloquean el FK check.
    tx.execute(
        "
        DELETE FROM detalle_traspasos
        WHERE traspaso_id NOT IN (SELECT id FROM traspasos)
        ",
        [],
    )?;

    tx.execute(
        "
        DELETE FROM detalle_ordenes_compra_sugeridas
        WHERE producto_id NOT IN (SELECT id FROM productos)
           OR sucursal_id NOT IN (SELECT id FROM sucursales)
           OR orden_id NOT IN (SELECT id FROM ordenes_compra_sugeridas)
        ",
        [],
    )?;

    tx.execute(
        "
        DELETE FROM movimientos_inventario
        WHERE producto_id NOT IN (SELECT id FROM productos)
           OR sucursal_id NOT IN (SELECT id FROM sucursales)
           OR (
                usuario_id IS NOT NULL
            AND usuario_id <> ''
            AND usuario_id NOT IN (SELECT id FROM usuarios)
           )
        ",
        [],
    )?;

    tx.execute(
        "
        DELETE FROM inventario_sucursal
        WHERE producto_id NOT IN (SELECT id FROM productos)
           OR sucursal_id NOT IN (SELECT id FROM sucursales)
        ",
        [],
    )?;

    tx.execute(
        "
        DELETE FROM detalle_compras
        WHERE producto_id NOT IN (SELECT id FROM productos)
           OR compra_id NOT IN (SELECT id FROM compras)
        ",
        [],
    )?;

    tx.execute(
        "
        DELETE FROM bitacora_auditoria
        WHERE usuario_id NOT IN (SELECT id FROM usuarios)
           OR (
                sucursal_id IS NOT NULL
            AND sucursal_id <> ''
            AND sucursal_id NOT IN (SELECT id FROM sucursales)
           )
        ",
        [],
    )?;

    Ok(())
}

fn table_columns_tx(tx: &Transaction<'_>, table: &str) -> Result<Vec<String>, AppError> {
    if !is_safe_identifier(table) {
        return Ok(Vec::new());
    }

    let mut stmt = tx.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut columns = Vec::new();
    for column in columns_iter {
        columns.push(column?);
    }
    Ok(columns)
}

fn fk_row_label(
    tx: &Transaction<'_>,
    table: &str,
    rowid: Option<i64>,
) -> Result<String, AppError> {
    let Some(rowid) = rowid else {
        return Ok("rowid=?".to_string());
    };
    if !is_safe_identifier(table) {
        return Ok(format!("rowid={rowid}"));
    }

    let columns = table_columns_tx(tx, table)?;
    let candidates = [
        "id",
        "uuid",
        "sync_uuid",
        "codigo",
        "producto_id",
        "sucursal_id",
        "venta_id",
        "compra_id",
        "traspaso_id",
        "apartado_id",
        "cotizacion_id",
        "usuario_id",
    ];
    let present: Vec<&str> = candidates
        .iter()
        .copied()
        .filter(|column| columns.iter().any(|local| local == column))
        .take(4)
        .collect();

    if present.is_empty() {
        return Ok(format!("rowid={rowid}"));
    }

    let sql = format!(
        "SELECT {} FROM {table} WHERE rowid = ?1",
        present.join(", ")
    );
    let mut stmt = tx.prepare(&sql)?;
    let label = stmt
        .query_row(params![rowid], |row| {
            let mut parts = Vec::new();
            for (index, column) in present.iter().enumerate() {
                let value = value_ref_to_json(row.get_ref(index)?);
                let rendered = value
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| value.to_string());
                parts.push(format!("{column}={rendered}"));
            }
            Ok(parts.join(", "))
        })
        .unwrap_or_else(|_| format!("rowid={rowid}"));

    Ok(label)
}

fn describe_foreign_key_violations(
    tx: &Transaction<'_>,
    limit: usize,
) -> Result<(i64, Vec<String>), AppError> {
    let total: i64 =
        tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })?;
    if total == 0 {
        return Ok((0, Vec::new()));
    }

    let sql = format!(
        "SELECT \"table\", rowid, parent, fkid FROM pragma_foreign_key_check LIMIT {}",
        limit.max(1)
    );
    let mut stmt = tx.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<i64>>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
        ))
    })?;

    let mut details = Vec::new();
    for row in rows {
        let (table, rowid, parent, fkid) = row?;
        let row_label = fk_row_label(tx, &table, rowid)?;
        details.push(format!(
            "{table}({row_label}) -> falta referencia en {parent} [fkid={fkid}]"
        ));
    }

    Ok((total, details))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_excludes_smtp_password_and_restores_configuracion_general() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        crate::init_db(&conn).map_err(|error| error.to_string())?;

        conn.execute(
            "INSERT INTO sucursales (id, nombre, direccion, eliminado, sincronizado, updated_at) VALUES ('SUC-1', 'Matriz', 'Centro', 0, 0, datetime('now'))",
            [],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "INSERT INTO configuracion_general (sucursal_id, mayoreo_global, smtp_host, smtp_port, smtp_usuario, smtp_password, email_origen, email_nombre_remitente, sincronizado, updated_at)
             VALUES ('SUC-1', 0, 'smtp.gmail.com', '587', 'correo@ejemplo.com', 'clave-no-exportable', 'correo@ejemplo.com', 'Ferre-POS', 0, datetime('now'))",
            [],
        )
        .map_err(|error| error.to_string())?;

        let backup = build_backup(&conn).map_err(|error| error.to_string())?;
        let config_rows = backup
            .tablas
            .get("configuracion_general")
            .ok_or_else(|| "El respaldo debe incluir configuracion_general".to_string())?;
        assert_eq!(config_rows.len(), 1);
        let row_obj = config_rows[0]
            .as_object()
            .ok_or_else(|| "La fila de configuracion_general debe ser un objeto JSON".to_string())?;
        assert!(
            !row_obj.contains_key("smtp_password"),
            "El respaldo JSON no debe emitir smtp_password"
        );
        assert_eq!(
            row_obj.get("smtp_usuario").and_then(|v| v.as_str()),
            Some("correo@ejemplo.com")
        );

        apply_backup_to_conn(&mut conn, backup).map_err(|error| error.to_string())?;

        let (restored_host, restored_user, restored_pass): (String, String, String) = conn
            .query_row(
                "SELECT COALESCE(smtp_host, ''), COALESCE(smtp_usuario, ''), COALESCE(smtp_password, '') FROM configuracion_general WHERE sucursal_id = 'SUC-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(restored_host, "smtp.gmail.com");
        assert_eq!(restored_user, "correo@ejemplo.com");
        assert_eq!(restored_pass, "");
        Ok(())
    }

    #[test]
    fn apply_backup_rolls_back_completely_on_invalid_row_and_keeps_foreign_keys_on()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        crate::init_db(&conn).map_err(|error| error.to_string())?;

        // Datos previos buenos en tabla testigo (sucursales)
        conn.execute(
            "INSERT INTO sucursales (id, nombre, direccion, eliminado, sincronizado, updated_at)
             VALUES ('SUC-ORIG', 'Matriz Original', 'Av. Principal 100', 0, 1, '2026-06-14 08:00:00')",
            [],
        )
        .map_err(|error| error.to_string())?;

        // Respaldo con 1 sucursal válida + 1 fila inválida (nombre = NULL viola NOT NULL)
        let mut backup = build_backup(&conn).map_err(|error| error.to_string())?;
        backup.tablas.insert(
            "sucursales".to_string(),
            vec![
                serde_json::json!({
                    "id": "SUC-NEW",
                    "nombre": "Sucursal Nueva",
                    "direccion": "Calle Nueva 1",
                    "eliminado": 0,
                    "sincronizado": 1,
                    "updated_at": "2026-06-14 09:00:00"
                }),
                serde_json::json!({
                    "id": "SUC-BAD",
                    "nombre": null,
                    "direccion": "Sin nombre",
                    "eliminado": 0,
                    "sincronizado": 1,
                    "updated_at": "2026-06-14 09:05:00"
                }),
            ],
        );

        let err = match apply_backup_to_conn(&mut conn, backup) {
            Ok(()) => {
                return Err("Se esperaba error al restaurar respaldo con fila inválida".to_string())
            }
            Err(error) => error.to_string(),
        };
        assert!(
            err.starts_with("No se restauró nada; tus datos actuales siguen intactos. Filas con error:"),
            "Mensaje inesperado: {err}"
        );

        // La BD queda idéntica a la previa (conteo y contenido)
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sucursales", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let (id, nombre, direccion): (String, String, String) = conn
            .query_row(
                "SELECT id, nombre, direccion FROM sucursales WHERE id = 'SUC-ORIG'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(count, 1);
        assert_eq!(id, "SUC-ORIG");
        assert_eq!(nombre, "Matriz Original");
        assert_eq!(direccion, "Av. Principal 100");

        // PRAGMA foreign_keys vuelve a 1 tras el fallo
        let fk_enabled: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(fk_enabled, 1);
        Ok(())
    }

    #[test]
    fn apply_backup_valid_restores_completely_and_keeps_foreign_keys_on() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        crate::init_db(&conn).map_err(|error| error.to_string())?;

        conn.execute(
            "INSERT INTO sucursales (id, nombre, direccion, eliminado, sincronizado, updated_at)
             VALUES ('SUC-1', 'Matriz', 'Centro', 0, 1, '2026-06-14 08:00:00')",
            [],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "INSERT INTO marcas (id, nombre, eliminado, sincronizado, updated_at)
             VALUES ('M-1', 'Truper', 0, 1, '2026-06-14 08:00:00')",
            [],
        )
        .map_err(|error| error.to_string())?;

        let backup = build_backup(&conn).map_err(|error| error.to_string())?;

        // Modifica la BD antes de restaurar para comprobar que la restauración sí reemplaza todo.
        conn.execute("DELETE FROM marcas", [])
            .map_err(|error| error.to_string())?;
        conn.execute(
            "UPDATE sucursales SET nombre = 'Alterada' WHERE id = 'SUC-1'",
            [],
        )
        .map_err(|error| error.to_string())?;

        apply_backup_to_conn(&mut conn, backup).map_err(|error| error.to_string())?;

        let branch_name: String = conn
            .query_row(
                "SELECT nombre FROM sucursales WHERE id = 'SUC-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let brand_name: String = conn
            .query_row("SELECT nombre FROM marcas WHERE id = 'M-1'", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        let fk_enabled: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(branch_name, "Matriz");
        assert_eq!(brand_name, "Truper");
        assert_eq!(fk_enabled, 1);
        Ok(())
    }

    #[test]
    fn pre_restore_snapshot_vacuum_into_preserves_sqlcipher_encryption() -> Result<(), String> {
        let key = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2";
        let temp_dir = std::env::temp_dir().join(format!(
            "ferre_pos_vacuum_probe_{}",
            crate::ids::unix_millis()
        ));
        fs::create_dir_all(&temp_dir).map_err(|e| e.to_string())?;
        let src_path = temp_dir.join("src.db");

        let snapshot_path = {
            let conn = Connection::open(&src_path).map_err(|e| e.to_string())?;
            conn.execute_batch(&format!("PRAGMA key = '{key}';"))
                .map_err(|e| e.to_string())?;
            conn.execute_batch(
                "CREATE TABLE testigo (id INTEGER PRIMARY KEY, texto TEXT);
                 INSERT INTO testigo VALUES (1, 'secreto');",
            )
            .map_err(|e| e.to_string())?;
            create_pre_restore_snapshot_in_dir(&conn, &temp_dir).map_err(|e| e.to_string())?
        };

        let dst_bytes = fs::read(&snapshot_path).map_err(|e| e.to_string())?;
        assert!(
            !dst_bytes.starts_with(b"SQLite format 3\0"),
            "La copia previa debe quedar cifrada (sin cabecera SQLite en texto plano)"
        );

        let open_without_key_ok = (|| -> Result<String, rusqlite::Error> {
            let c = Connection::open(&snapshot_path)?;
            c.query_row("SELECT texto FROM testigo WHERE id = 1", [], |r| r.get(0))
        })()
        .is_ok();
        assert!(
            !open_without_key_ok,
            "La copia previa no debe abrirse sin la llave SQLCipher"
        );

        let open_with_key_val = (|| -> Result<String, rusqlite::Error> {
            let c = Connection::open(&snapshot_path)?;
            c.execute_batch(&format!("PRAGMA key = '{key}';"))?;
            c.query_row("SELECT texto FROM testigo WHERE id = 1", [], |r| r.get(0))
        })()
        .map_err(|e| e.to_string())?;
        assert_eq!(open_with_key_val, "secreto");

        let _ = fs::remove_dir_all(&temp_dir);
        Ok(())
    }
}
