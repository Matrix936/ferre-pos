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
}

pub(crate) fn user_can_access_branch(
    conn: &Connection,
    user_id: &str,
    branch_id: &str,
) -> Result<bool, AppError> {
    let scope = load_active_user_scope(conn, user_id)?;
    user_can_access_branch_with_scope(conn, user_id, branch_id, &scope)
}

pub(crate) fn user_can_access_branch_with_scope(
    conn: &Connection,
    user_id: &str,
    branch_id: &str,
    scope: &UserScope,
) -> Result<bool, AppError> {
    if scope.is_superadmin() || scope.branch_id == branch_id {
        return Ok(true);
    }
    let authorized = conn
        .query_row(
            "
            SELECT 1
            FROM usuarios_sucursales_autorizadas
            WHERE usuario_id = ?1
              AND sucursal_id = ?2
              AND COALESCE(eliminado, 0) = 0
            ",
            [user_id, branch_id],
            |_| Ok(true),
        )
        .optional()?
        .is_some();
    Ok(authorized)
}

pub(crate) fn authorized_branch_ids(
    conn: &Connection,
    user_id: &str,
) -> Result<Option<Vec<String>>, AppError> {
    let scope = load_active_user_scope(conn, user_id)?;
    if scope.is_superadmin() {
        return Ok(None);
    }

    let mut branches = vec![scope.branch_id];
    let mut stmt = conn.prepare(
        "
        SELECT DISTINCT sucursal_id
        FROM usuarios_sucursales_autorizadas
        WHERE usuario_id = ?1
          AND COALESCE(eliminado, 0) = 0
        ORDER BY sucursal_id
        ",
    )?;
    let rows = stmt.query_map([user_id], |row| row.get::<_, String>(0))?;
    for row in rows {
        let branch_id = row?;
        if !branches.contains(&branch_id) {
            branches.push(branch_id);
        }
    }
    Ok(Some(branches))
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
    if !user_can_access_branch(conn, user_id, branch_id)? {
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

pub(crate) fn require_active_admin_in_branch(
    conn: &Connection,
    user_id: &str,
    branch_id: &str,
) -> Result<UserScope, AppError> {
    let scope = require_active_admin(conn, user_id)?;
    if !user_can_access_branch(conn, user_id, branch_id)? {
        return Err(AppError::Auth(
            "No tienes permisos para operar información de otra sucursal.".to_string(),
        ));
    }
    Ok(scope)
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
            CREATE TABLE sucursales (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL
            );
            CREATE TABLE usuarios_sucursales_autorizadas (
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                autorizado_por TEXT NOT NULL,
                creado_en TEXT NOT NULL DEFAULT (datetime('now')),
                eliminado INTEGER NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (usuario_id, sucursal_id)
            );
            INSERT INTO usuarios VALUES
                ('SUPER-1', 'SUPERADMIN', 'SUC-1', 1, 0),
                ('ADMIN-1', 'ADMIN', 'SUC-1', 1, 0),
                ('ADMIN-2', 'ADMIN', 'SUC-2', 1, 0),
                ('USER-1', 'USUARIO', 'SUC-1', 1, 0),
                ('BLOCKED-1', 'ADMIN', 'SUC-1', 0, 0),
                ('DELETED-1', 'ADMIN', 'SUC-1', 1, 1);
            INSERT INTO sucursales VALUES
                ('SUC-1', 'Sucursal Uno'),
                ('SUC-2', 'Sucursal Dos');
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

        assert!(!admin.is_superadmin());
        assert!(superadmin.is_superadmin());
        assert!(user_can_access_branch(&conn, "ADMIN-1", "SUC-2").unwrap() == false);
        assert!(user_can_access_branch(&conn, "SUPER-1", "SUC-2").unwrap());
        Ok(())
    }

    #[test]
    fn active_user_must_match_expected_branch() -> Result<(), String> {
        let conn = connection()?;
        assert!(require_active_user_in_branch(&conn, "ADMIN-1", "SUC-1").is_ok());
        assert!(require_active_user_in_branch(&conn, "ADMIN-2", "SUC-1").is_err());
        Ok(())
    }

    #[test]
    fn authorized_additional_branch_passes_guards() -> Result<(), String> {
        let conn = connection()?;
        conn.execute(
            "INSERT INTO usuarios_sucursales_autorizadas (usuario_id, sucursal_id, autorizado_por) VALUES ('ADMIN-1', 'SUC-2', 'SUPER-1')",
            [],
        )
        .map_err(|error| error.to_string())?;
        assert!(user_can_access_branch(&conn, "ADMIN-1", "SUC-1").unwrap());
        assert!(user_can_access_branch(&conn, "ADMIN-1", "SUC-2").unwrap());
        assert!(user_can_access_branch(&conn, "ADMIN-2", "SUC-1").unwrap() == false);
        assert!(user_can_access_branch(&conn, "SUPER-1", "SUC-2").unwrap());
        assert!(require_active_user_in_branch(&conn, "ADMIN-1", "SUC-2").is_ok());
        assert!(require_active_user_in_branch(&conn, "ADMIN-2", "SUC-2").is_ok());
        assert!(require_active_admin_in_branch(&conn, "ADMIN-1", "SUC-2").is_ok());
        assert!(require_active_admin_in_branch(&conn, "USER-1", "SUC-2").is_err());
        Ok(())
    }

    #[test]
    fn revoked_authorization_loses_additional_branch_access() -> Result<(), String> {
        let conn = connection()?;
        conn.execute(
            "INSERT INTO usuarios_sucursales_autorizadas (usuario_id, sucursal_id, autorizado_por) VALUES ('ADMIN-1', 'SUC-2', 'SUPER-1')",
            [],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "UPDATE usuarios_sucursales_autorizadas SET eliminado = 1 WHERE usuario_id = 'ADMIN-1' AND sucursal_id = 'SUC-2'",
            [],
        )
        .map_err(|error| error.to_string())?;
        assert!(user_can_access_branch(&conn, "ADMIN-1", "SUC-2").unwrap() == false);
        assert!(require_active_user_in_branch(&conn, "ADMIN-1", "SUC-2").is_err());
        assert!(user_can_access_branch(&conn, "ADMIN-1", "SUC-1").unwrap());
        Ok(())
    }

    #[test]
    fn authorized_branch_ids_returns_none_for_superadmin_and_grants_for_admin() -> Result<(), String> {
        let conn = connection()?;

        assert_eq!(
            authorized_branch_ids(&conn, "SUPER-1").map_err(|error| error.to_string())?,
            None
        );
        assert_eq!(
            authorized_branch_ids(&conn, "ADMIN-1").map_err(|error| error.to_string())?,
            Some(vec!["SUC-1".to_string()])
        );

        conn.execute(
            "INSERT INTO usuarios_sucursales_autorizadas (usuario_id, sucursal_id, autorizado_por) VALUES ('ADMIN-1', 'SUC-2', 'SUPER-1')",
            [],
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(
            authorized_branch_ids(&conn, "ADMIN-1").map_err(|error| error.to_string())?,
            Some(vec!["SUC-1".to_string(), "SUC-2".to_string()])
        );

        conn.execute(
            "UPDATE usuarios_sucursales_autorizadas SET eliminado = 1 WHERE usuario_id = 'ADMIN-1' AND sucursal_id = 'SUC-2'",
            [],
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(
            authorized_branch_ids(&conn, "ADMIN-1").map_err(|error| error.to_string())?,
            Some(vec!["SUC-1".to_string()])
        );

        assert!(authorized_branch_ids(&conn, "BLOCKED-1").is_err());
        assert!(authorized_branch_ids(&conn, "DELETED-1").is_err());
        Ok(())
    }
}
