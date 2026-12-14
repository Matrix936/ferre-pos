use rusqlite::{Error as SqliteError, ErrorCode};
use std::fmt;

pub type AppResult<T> = Result<T, String>;

#[derive(Debug)]
pub enum AppError {
    #[allow(dead_code)]
    Db(String),
    #[allow(dead_code)]
    Pool(String),
    Auth(String),
    Validation(String),
    Conflict(String),
    #[allow(dead_code)]
    Crypto(String),
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AppError::Db(message) => write!(f, "{message}"),
            AppError::Pool(_) => write!(f, "No se pudo obtener conexión a la base de datos."),
            AppError::Auth(message) => write!(f, "{message}"),
            AppError::Validation(message) => write!(f, "{message}"),
            AppError::Conflict(message) => write!(f, "{message}"),
            AppError::Crypto(_) => write!(f, "Error interno de seguridad."),
        }
    }
}

impl From<SqliteError> for AppError {
    fn from(error: SqliteError) -> Self {
        // Se conserva el texto original de SQLite ("database is locked"): el reintento del
        // frontend (Topbar) y with_sqlite_busy_retry lo reconocen por ese texto.
        if is_busy_or_locked(&error) {
            log::error!("[db] operación rechazada por base ocupada: {error:?}");
        }
        match error {
            SqliteError::QueryReturnedNoRows => {
                AppError::Auth("Credenciales inválidas o usuario no encontrado.".to_string())
            }
            SqliteError::SqliteFailure(_, Some(message)) => AppError::Db(message),
            other => AppError::Db(other.to_string()),
        }
    }
}

impl From<r2d2::Error> for AppError {
    fn from(error: r2d2::Error) -> Self {
        AppError::Pool(error.to_string())
    }
}

impl From<bcrypt::BcryptError> for AppError {
    fn from(error: bcrypt::BcryptError) -> Self {
        AppError::Crypto(error.to_string())
    }
}

pub fn to_command_error(error: AppError) -> String {
    // OT-033: los mensajes genéricos ocultan el detalle; se deja el original en el log.
    match &error {
        AppError::Pool(detalle) => log::error!("[db] error del pool de conexiones: {detalle}"),
        AppError::Crypto(detalle) => log::error!("[seguridad] error interno: {detalle}"),
        _ => {}
    }
    error.to_string()
}

/// Mensaje al usuario cuando SQLite responde BUSY o LOCKED (incluidos sus códigos extendidos,
/// como SQLITE_BUSY_SNAPSHOT).
pub const MENSAJE_BASE_OCUPADA: &str = "La base está ocupada; intenta de nuevo en unos segundos.";

/// SQLITE_BUSY y SQLITE_LOCKED con cualquier código extendido (BUSY_SNAPSHOT, BUSY_RECOVERY,
/// LOCKED_SHAREDCACHE, ...): `ErrorCode` se calcula a partir del código primario.
pub fn is_busy_or_locked(error: &SqliteError) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked)
    )
}

pub fn map_write_error(error: SqliteError, entity: &str) -> AppError {
    if is_busy_or_locked(&error) {
        log::error!("[db] escritura de {entity} rechazada por base ocupada: {error:?}");
        return AppError::Db(MENSAJE_BASE_OCUPADA.to_string());
    }
    match error {
        SqliteError::SqliteFailure(_, Some(message)) if message.contains("UNIQUE") => {
            AppError::Conflict(format!("Ya existe un registro de {entity} con esos datos."))
        }
        SqliteError::SqliteFailure(_, Some(message)) if message.contains("FOREIGN KEY") => {
            AppError::Conflict(
                "La operación viola una relación requerida entre los registros.".to_string(),
            )
        }
        other => {
            log::error!("[db] error interno al guardar {entity}: {other:?}");
            AppError::Db("Error interno al guardar.".to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sqlite_error(extended_code: i32) -> SqliteError {
        SqliteError::SqliteFailure(
            rusqlite::ffi::Error::new(extended_code),
            Some("database is locked".to_string()),
        )
    }

    #[test]
    fn map_write_error_busy_y_locked_dan_mensaje_de_base_ocupada() {
        for code in [
            rusqlite::ffi::SQLITE_BUSY,
            rusqlite::ffi::SQLITE_BUSY_SNAPSHOT,
            rusqlite::ffi::SQLITE_BUSY_RECOVERY,
            rusqlite::ffi::SQLITE_LOCKED,
            rusqlite::ffi::SQLITE_LOCKED_SHAREDCACHE,
        ] {
            assert_eq!(
                map_write_error(sqlite_error(code), "venta").to_string(),
                MENSAJE_BASE_OCUPADA,
                "código {code}"
            );
        }
    }

    #[test]
    fn map_write_error_conserva_los_demas_mensajes() {
        let unique = SqliteError::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE),
            Some("UNIQUE constraint failed: ventas.id".to_string()),
        );
        assert_eq!(
            map_write_error(unique, "venta").to_string(),
            "Ya existe un registro de venta con esos datos."
        );
        let otro = SqliteError::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_IOERR),
            Some("disk I/O error".to_string()),
        );
        assert_eq!(map_write_error(otro, "venta").to_string(), "Error interno al guardar.");
    }

    #[test]
    fn from_sqlite_busy_conserva_el_texto_que_reconocen_los_reintentos() {
        let error = AppError::from(sqlite_error(rusqlite::ffi::SQLITE_BUSY_SNAPSHOT));
        assert_eq!(error.to_string(), "database is locked");
    }
}
