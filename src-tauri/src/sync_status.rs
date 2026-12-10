use crate::db::DbPool;
use crate::errors::AppError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncTableStatus {
    tabla: String,
    pendientes: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncStatus {
    pendientes: i64,
    ventas_pendientes: i64,
    tablas_pendientes: Vec<SyncTableStatus>,
    ultimo_intento_at: Option<String>,
    ultimo_exito_at: Option<String>,
    ultimo_error_at: Option<String>,
    ultimo_error: Option<String>,
}

pub(crate) fn current_sqlite_timestamp(conn: &Connection) -> Result<String, AppError> {
    conn.query_row("SELECT datetime('now')", [], |row| row.get(0))
        .map_err(AppError::from)
}

pub(crate) fn count_sync_pending(conn: &Connection, sync_tables: &[&str]) -> Result<i64, AppError> {
    let mut total = 0;
    for table in sync_tables {
        total += count_table_sync_pending(conn, table)?;
    }
    Ok(total)
}

pub(crate) fn count_table_sync_pending(conn: &Connection, table: &str) -> Result<i64, AppError> {
    conn.query_row(
        &format!("SELECT COUNT(*) FROM {table} WHERE sincronizado = 0"),
        [],
        |row| row.get::<_, i64>(0),
    )
    .map_err(AppError::from)
}

pub(crate) fn get_sync_status_from_conn(
    conn: &Connection,
    sync_tables: &[&str],
) -> Result<SyncStatus, AppError> {
    let mut pendientes = 0;
    let mut ventas_pendientes = 0;
    let mut tablas_pendientes = Vec::new();

    for table in sync_tables {
        let count = count_table_sync_pending(conn, table)?;
        pendientes += count;
        if *table == "ventas" {
            ventas_pendientes = count;
        }
        if count > 0 {
            tablas_pendientes.push(SyncTableStatus {
                tabla: (*table).to_string(),
                pendientes: count,
            });
        }
    }

    let runtime = conn
        .query_row(
            "
            SELECT ultimo_intento_at, ultimo_exito_at, ultimo_error_at, ultimo_error
            FROM sync_runtime_status
            WHERE id = 1
            ",
            [],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()?;
    let (ultimo_intento_at, ultimo_exito_at, ultimo_error_at, ultimo_error) =
        runtime.unwrap_or((None, None, None, None));

    Ok(SyncStatus {
        pendientes,
        ventas_pendientes,
        tablas_pendientes,
        ultimo_intento_at,
        ultimo_exito_at,
        ultimo_error_at,
        ultimo_error,
    })
}

pub(crate) fn update_sync_runtime_status(
    conn: &Connection,
    error: Option<&str>,
) -> Result<(), AppError> {
    if let Some(error) = error {
        let error = error.chars().take(700).collect::<String>();
        conn.execute(
            "
            INSERT INTO sync_runtime_status (id, ultimo_intento_at, ultimo_error_at, ultimo_error)
            VALUES (1, datetime('now', 'localtime'), datetime('now', 'localtime'), ?1)
            ON CONFLICT(id) DO UPDATE SET
              ultimo_intento_at = excluded.ultimo_intento_at,
              ultimo_error_at = excluded.ultimo_error_at,
              ultimo_error = excluded.ultimo_error
            ",
            params![error],
        )?;
    } else {
        conn.execute(
            "
            INSERT INTO sync_runtime_status (id, ultimo_intento_at, ultimo_exito_at, ultimo_error_at, ultimo_error)
            VALUES (1, datetime('now', 'localtime'), datetime('now', 'localtime'), NULL, NULL)
            ON CONFLICT(id) DO UPDATE SET
              ultimo_intento_at = excluded.ultimo_intento_at,
              ultimo_exito_at = excluded.ultimo_exito_at,
              ultimo_error_at = NULL,
              ultimo_error = NULL
            ",
            [],
        )?;
    }
    Ok(())
}

pub(crate) fn record_sync_worker_status(pool: &DbPool, error: Option<&str>) {
    match pool.get() {
        Ok(conn) => {
            if let Err(error) = update_sync_runtime_status(&conn, error) {
                eprintln!("[sync-worker] no se pudo actualizar estado runtime: {error}");
            }
        }
        Err(error) => {
            eprintln!("[sync-worker] no se pudo obtener conexion para estado runtime: {error}")
        }
    }
}
