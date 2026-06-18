use rusqlite::Error as SqliteError;
use std::fmt;

pub type AppResult<T> = Result<T, String>;

#[derive(Debug)]
pub enum AppError {
    Db(String),
    Pool(String),
    Auth(String),
    Validation(String),
    Conflict(String),
    Crypto(String),
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AppError::Db(message) => write!(f, "Error de base de datos: {message}"),
            AppError::Pool(message) => write!(
                f,
                "No se pudo obtener conexión a la base de datos: {message}"
            ),
            AppError::Auth(message) => write!(f, "{message}"),
            AppError::Validation(message) => write!(f, "{message}"),
            AppError::Conflict(message) => write!(f, "{message}"),
            AppError::Crypto(message) => {
                write!(f, "Error de seguridad al procesar contraseña: {message}")
            }
        }
    }
}

impl From<SqliteError> for AppError {
    fn from(error: SqliteError) -> Self {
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
    error.to_string()
}

pub fn map_write_error(error: SqliteError, entity: &str) -> AppError {
    match error {
        SqliteError::SqliteFailure(_, Some(message)) if message.contains("UNIQUE") => {
            AppError::Conflict(format!("Ya existe un registro de {entity} con esos datos."))
        }
        SqliteError::SqliteFailure(_, Some(message)) if message.contains("FOREIGN KEY") => {
            AppError::Conflict(
                "La operación viola una relación requerida entre los registros.".to_string(),
            )
        }
        other => AppError::from(other),
    }
}
