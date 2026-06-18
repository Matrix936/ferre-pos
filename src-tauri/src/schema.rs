use crate::errors::AppError;
use rusqlite::Connection;

pub(crate) fn table_has_column(
    conn: &Connection,
    table: &str,
    column: &str,
) -> Result<bool, AppError> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;

    for col in columns_iter {
        if col? == column {
            return Ok(true);
        }
    }

    Ok(false)
}

pub(crate) fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>, AppError> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut columns = Vec::new();
    for col in columns_iter {
        columns.push(col?);
    }
    Ok(columns)
}

pub(crate) fn add_column_if_missing(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), AppError> {
    if !table_has_column(conn, table, column)? {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
            [],
        )?;
    }
    Ok(())
}
