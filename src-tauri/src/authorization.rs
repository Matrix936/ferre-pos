use rusqlite::{Connection, OptionalExtension};

use crate::errors::AppError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct UserScope {
    pub(crate) role: String,
    pub(crate) branch_id: String,
}

impl UserScope {
    pub(crate) fn is_superadmin(&self) -> bool {
        self.role == "SUPERADMIN"
    }

    pub(crate) fn ensure_branch_access(&self, branch_id: &str) -> Result<(), AppError> {
        if self.is_superadmin() || self.branch_id == branch_id {
            Ok(())
        } else {
            Err(AppError::Auth(
                "No tienes permisos para operar información de otra sucursal.".to_string(),
            ))
        }
    }
}

pub(crate) fn load_active_user_scope(
    conn: &Connection,
    user_id: &str,
) -> Result<UserScope, AppError> {
    conn.query_row(
        "
        SELECT UPPER(TRIM(role)), sucursal_id
        FROM usuarios
        WHERE id = ?1
          AND eliminado = 0
          AND COALESCE(activo, 1) = 1
        ",
        [user_id],
        |row| {
            Ok(UserScope {
                role: row.get(0)?,
                branch_id: row.get(1)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::Auth("El usuario no existe o está bloqueado.".to_string()))
}

pub(crate) fn require_active_user(conn: &Connection, user_id: &str) -> Result<UserScope, AppError> {
    load_active_user_scope(conn, user_id)
}

pub(crate) fn require_active_user_in_branch(
    conn: &Connection,
    user_id: &str,
    branch_id: &str,
) -> Result<UserScope, AppError> {
    let scope = load_active_user_scope(conn, user_id)?;
    if scope.branch_id != branch_id {
        return Err(AppError::Auth(
            "El usuario activo no pertenece a la sucursal indicada.".to_string(),
        ));
    }
    Ok(scope)
}

pub(crate) fn require_active_admin(
    conn: &Connection,
    user_id: &str,
) -> Result<UserScope, AppError> {
    let scope = load_active_user_scope(conn, user_id)?;
    if matches!(scope.role.as_str(), "SUPERADMIN" | "ADMIN") {
        Ok(scope)
    } else {
        Err(AppError::Auth(
            "No tienes permisos para realizar esta operación.".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn connection() -> Result<Connection, String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE usuarios (
                id TEXT PRIMARY KEY,
                role TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                activo INTEGER NOT NULL DEFAULT 1,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO usuarios VALUES
                ('SUPER-1', 'SUPERADMIN', 'SUC-1', 1, 0),
                ('ADMIN-1', 'ADMIN', 'SUC-1', 1, 0),
                ('USER-1', 'USUARIO', 'SUC-1', 1, 0),
                ('BLOCKED-1', 'ADMIN', 'SUC-1', 0, 0),
                ('DELETED-1', 'ADMIN', 'SUC-1', 1, 1);
            ",
        )
        .map_err(|error| error.to_string())?;
        Ok(conn)
    }

    #[test]
    fn blocked_and_deleted_users_are_rejected() -> Result<(), String> {
        let conn = connection()?;
        assert!(require_active_user(&conn, "BLOCKED-1").is_err());
        assert!(require_active_user(&conn, "DELETED-1").is_err());
        Ok(())
    }

    #[test]
    fn operational_user_cannot_pass_admin_guard() -> Result<(), String> {
        let conn = connection()?;
        assert!(require_active_admin(&conn, "USER-1").is_err());
        assert!(require_active_admin(&conn, "ADMIN-1").is_ok());
        Ok(())
    }

    #[test]
    fn admin_is_scoped_and_superadmin_is_global() -> Result<(), String> {
        let conn = connection()?;
        let admin = require_active_admin(&conn, "ADMIN-1").map_err(|error| error.to_string())?;
        let superadmin =
            require_active_admin(&conn, "SUPER-1").map_err(|error| error.to_string())?;

        assert!(admin.ensure_branch_access("SUC-2").is_err());
        assert!(superadmin.ensure_branch_access("SUC-2").is_ok());
        Ok(())
    }

    #[test]
    fn active_user_must_match_expected_branch() -> Result<(), String> {
        let conn = connection()?;
        assert!(require_active_user_in_branch(&conn, "ADMIN-1", "SUC-1").is_ok());
        assert!(require_active_user_in_branch(&conn, "ADMIN-1", "SUC-2").is_err());
        Ok(())
    }
}
