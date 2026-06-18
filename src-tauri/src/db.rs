use crate::errors::AppError;
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;

pub type DbPool = Pool<SqliteConnectionManager>;

pub struct DbState(pub DbPool);

pub fn create_sqlite_pool(db_path: &str) -> Result<DbPool, String> {
    let manager = SqliteConnectionManager::file(db_path).with_init(|conn| {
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
