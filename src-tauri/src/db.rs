use crate::errors::AppError;
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use std::path::PathBuf;

pub type DbPool = Pool<SqliteConnectionManager>;

pub struct DbState(pub DbPool);

pub fn ferrepos_data_dir() -> Result<PathBuf, String> {
    let dir = dirs::data_dir()
        .ok_or_else(|| "No se pudo determinar el directorio de datos del usuario.".to_string())?
        .join("Ferre-POS");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo crear el directorio de datos de Ferre-POS: {e}"))?;
    Ok(dir)
}

pub fn ferrepos_db_path() -> Result<String, String> {
    let dir = ferrepos_data_dir()?;
    Ok(dir.join("ferreteria.db").to_string_lossy().to_string())
}

pub fn create_sqlite_pool(db_path: &str, key: &str) -> Result<DbPool, String> {
    let key_owned = key.to_string();
    let manager = SqliteConnectionManager::file(db_path).with_init(move |conn| {
        conn.execute_batch(&format!("PRAGMA key = '{}';", key_owned))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;
            ",
        )
    });

    Pool::builder()
        .max_size(4)
        .build(manager)
        .map_err(|error| format!("No se pudo crear el pool de conexiones SQLite: {error}"))
}

pub fn get_conn(
    state_db: &tauri::State<DbState>,
) -> Result<r2d2::PooledConnection<SqliteConnectionManager>, AppError> {
    Ok(state_db.0.get()?)
}
