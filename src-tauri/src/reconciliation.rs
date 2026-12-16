use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::errors::{to_command_error, AppError, AppResult};
use crate::{
    ensure_can_read_sucursal, is_admin_or_superadmin_role, require_admin_or_superadmin,
    run_blocking_task, DbPool, DbState, SesionActual, Usuario,
};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FilaConciliacion {
    pub producto_id: String,
    pub codigo: String,
    pub descripcion: String,
    pub stock: f64,
    pub stock_kardex: f64,
    pub diferencia: f64,
    pub movimientos: i64,
    pub ultimo_movimiento: Option<String>,
}

#[tauri::command]
pub async fn get_conciliacion_inventario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
) -> AppResult<Vec<FilaConciliacion>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La conciliación de inventario", move || {
        get_conciliacion_inventario_blocking(pool, user, sucursal_id)
    })
    .await
}

fn get_conciliacion_inventario_blocking(
    pool: DbPool,
    user: Usuario,
    sucursal_id: String,
) -> AppResult<Vec<FilaConciliacion>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    get_conciliacion_inventario_conn(&conn, &user, &sucursal_id)
}

pub(crate) fn get_conciliacion_inventario_conn(
    conn: &Connection,
    user: &Usuario,
    sucursal_id: &str,
) -> AppResult<Vec<FilaConciliacion>> {
    if !is_admin_or_superadmin_role(&user.role) {
        return Err(
            "No tienes permisos para consultar la conciliación de inventario.".to_string(),
        );
    }

    let branch_id = sucursal_id.trim();
    if branch_id.is_empty() {
        return Err("Selecciona una sucursal válida para consultar la conciliación.".to_string());
    }

    ensure_can_read_sucursal(conn, user, branch_id)?;

    let exclude_diverse = crate::sql_exclude_diverse_product("p");
    let sql = format!(
        "
            SELECT
                i.producto_id,
                COALESCE(
                    NULLIF(TRIM(p.clave_producto), ''),
                    NULLIF(TRIM(p.codigo_barras), ''),
                    NULLIF(TRIM(p.codigo_proveedor), ''),
                    i.producto_id
                ) AS codigo,
                COALESCE(p.descripcion, '') AS descripcion,
                i.stock,
                COALESCE(SUM(m.cantidad), 0.0) AS stock_kardex,
                (i.stock - COALESCE(SUM(m.cantidad), 0.0)) AS diferencia,
                COUNT(m.uuid) AS movimientos,
                MAX(m.fecha) AS ultimo_movimiento
            FROM inventario_sucursal i
            INNER JOIN productos p ON p.id = i.producto_id
            LEFT JOIN movimientos_inventario m
                ON m.producto_id = i.producto_id
               AND m.sucursal_id = i.sucursal_id
            WHERE i.sucursal_id = ?1
              AND COALESCE(i.eliminado, 0) = 0
              AND {exclude_diverse}
            GROUP BY
                i.producto_id,
                p.clave_producto,
                p.codigo_barras,
                p.codigo_proveedor,
                p.descripcion,
                i.stock
            HAVING ABS(i.stock - COALESCE(SUM(m.cantidad), 0.0)) > 0.0005
            ORDER BY ABS(i.stock - COALESCE(SUM(m.cantidad), 0.0)) DESC, i.producto_id ASC
            "
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let rows = stmt
        .query_map(params![branch_id], |row| {
            Ok(FilaConciliacion {
                producto_id: row.get(0)?,
                codigo: row.get(1)?,
                descripcion: row.get(2)?,
                stock: row.get(3)?,
                stock_kardex: row.get(4)?,
                diferencia: row.get(5)?,
                movimientos: row.get(6)?,
                ultimo_movimiento: row.get(7)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut result = Vec::new();
    for row in rows {
        result.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_reconciliation_db_real(conn: &Connection) -> Result<(), String> {
        crate::init_db(conn).map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            INSERT INTO sucursales (id, nombre, direccion, sincronizado) VALUES
                ('SUC-1', 'Matriz', 'Calle 1', 1),
                ('SUC-2', 'Centro', 'Calle 2', 1);

            INSERT INTO usuarios (
                id, email, nombre, role, sucursal_id, password_hash,
                activo, eliminado, sincronizado
            ) VALUES
                ('USR-ADMIN', 'admin@test.local', 'Admin Matriz', 'ADMIN', 'SUC-1', '1234', 1, 0, 1),
                ('USR-SUPER', 'super@test.local', 'Super Admin', 'SUPERADMIN', 'SUC-1', '1234', 1, 0, 1),
                ('USR-CAJA', 'caja@test.local', 'Cajero', 'USUARIO', 'SUC-1', '1234', 1, 0, 1);

            INSERT INTO proveedores (id, nombre, sincronizado)
            VALUES ('PROV-1', 'Proveedor Test', 1);

            INSERT INTO marcas (id, nombre, sincronizado)
            VALUES ('MARCA-1', 'Marca Test', 1);

            INSERT INTO categorias (id, nombre, sincronizado)
            VALUES ('CAT-1', 'Herramientas', 1);

            INSERT INTO unidades (id, nombre, sincronizado)
            VALUES ('UNI-1', 'Pieza', 1);

            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
                descripcion, marca_id, categoria_id, unidad_id, eliminado, sincronizado
            ) VALUES
                ('PROD-OK', '750000000101', 'P-OK', 'PROV-1', 'CLV-OK', 'Producto cuadrado', 'MARCA-1', 'CAT-1', 'UNI-1', 0, 1),
                ('PROD-DIFF', '750000000102', 'P-DIFF', 'PROV-1', 'CLV-DIFF', 'Producto stock mayor a kardex', 'MARCA-1', 'CAT-1', 'UNI-1', 0, 1),
                ('PROD-NOMOV', '750000000103', 'P-NM', 'PROV-1', 'CLV-NOMOV', 'Producto sin movimientos', 'MARCA-1', 'CAT-1', 'UNI-1', 0, 1);

            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, eliminado, sincronizado
            ) VALUES
                ('PROD-OK', 'SUC-1', 10.0, 1.0, 0, 1),
                ('PROD-DIFF', 'SUC-1', 15.0, 1.0, 0, 1),
                ('PROD-NOMOV', 'SUC-1', 7.0, 1.0, 0, 1),
                ('PROD-NOMOV', 'SUC-2', 3.0, 1.0, 0, 1);

            INSERT INTO movimientos_inventario (
                uuid, producto_id, sucursal_id, tipo, referencia_tipo, referencia_id,
                cantidad, costo_unitario, usuario_id, fecha, sincronizado
            ) VALUES
                ('MOV-1', 'PROD-OK', 'SUC-1', 'COMPRA', 'COMPRA', 'CMP-1', 12.0, 10.0, 'USR-ADMIN', '2026-06-14T09:00:00', 1),
                ('MOV-2', 'PROD-OK', 'SUC-1', 'VENTA', 'VENTA', 'VTA-1', -2.0, 10.0, 'USR-ADMIN', '2026-06-14T10:00:00', 1),
                ('MOV-3', 'PROD-DIFF', 'SUC-1', 'COMPRA', 'COMPRA', 'CMP-2', 12.0, 10.0, 'USR-ADMIN', '2026-06-14T09:30:00', 1),
                ('MOV-4', 'PROD-DIFF', 'SUC-1', 'VENTA', 'VENTA', 'VTA-2', -2.0, 10.0, 'USR-ADMIN', '2026-06-14T12:00:00', 1);
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn make_user(id: &str, role: &str, sucursal_id: &str) -> Usuario {
        Usuario {
            id: id.to_string(),
            email: format!("{id}@test.local"),
            nombre: id.to_string(),
            role: role.to_string(),
            sucursal_id: sucursal_id.to_string(),
            activo: true,
            email_verificado: true,
        }
    }

    #[test]
    fn reconciliation_excludes_squared_rows_and_orders_mismatches_desc() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_reconciliation_db_real(&conn)?;
        let admin = make_user("USR-ADMIN", "ADMIN", "SUC-1");

        let rows = get_conciliacion_inventario_conn(&conn, &admin, "SUC-1")?;

        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| row.producto_id != "PROD-OK"));

        // PROD-NOMOV: |7.0 - 0.0| = 7.0 (primero por ABS(diferencia) DESC)
        assert_eq!(rows[0].producto_id, "PROD-NOMOV");
        assert_eq!(rows[0].codigo, "CLV-NOMOV");
        assert_eq!(rows[0].stock, 7.0);
        assert_eq!(rows[0].stock_kardex, 0.0);
        assert_eq!(rows[0].diferencia, 7.0);
        assert_eq!(rows[0].movimientos, 0);
        assert_eq!(rows[0].ultimo_movimiento, None);

        // PROD-DIFF: |15.0 - 10.0| = 5.0 (segundo)
        assert_eq!(rows[1].producto_id, "PROD-DIFF");
        assert_eq!(rows[1].codigo, "CLV-DIFF");
        assert_eq!(rows[1].stock, 15.0);
        assert_eq!(rows[1].stock_kardex, 10.0);
        assert_eq!(rows[1].diferencia, 5.0);
        assert_eq!(rows[1].movimientos, 2);
        assert_eq!(
            rows[1].ultimo_movimiento.as_deref(),
            Some("2026-06-14T12:00:00")
        );
        Ok(())
    }

    #[test]
    fn reconciliation_rejects_operational_user() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_reconciliation_db_real(&conn)?;
        let cashier = make_user("USR-CAJA", "USUARIO", "SUC-1");

        let result = get_conciliacion_inventario_conn(&conn, &cashier, "SUC-1");
        assert!(result.is_err());
        Ok(())
    }

    #[test]
    fn reconciliation_rejects_admin_on_unauthorized_branch_and_allows_superadmin()
        -> Result<(), String>
    {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_reconciliation_db_real(&conn)?;
        let admin = make_user("USR-ADMIN", "ADMIN", "SUC-1");
        let superadmin = make_user("USR-SUPER", "SUPERADMIN", "SUC-1");

        let admin_err = get_conciliacion_inventario_conn(&conn, &admin, "SUC-2");
        assert!(admin_err.is_err());

        let super_rows = get_conciliacion_inventario_conn(&conn, &superadmin, "SUC-2")?;
        assert_eq!(super_rows.len(), 1);
        assert_eq!(super_rows[0].producto_id, "PROD-NOMOV");
        assert_eq!(super_rows[0].diferencia, 3.0);
        Ok(())
    }

    #[test]
    fn ot040_reconciliation_excludes_diverse_technical_product() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_reconciliation_db_real(&conn)?;
        conn.execute_batch(
            "
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
                descripcion, marca_id, categoria_id, unidad_id, no_en_catalogo, eliminado, sincronizado
            ) VALUES (
                'VENTA-DIVERSA', 'VENTA-DIVERSA', 'VENTA-DIVERSA', 'PROV-1', 'venta_diversa',
                'Artículo diverso', 'MARCA-1', 'CAT-1', 'UNI-1', 1, 0, 1
            );
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, eliminado, sincronizado
            ) VALUES ('VENTA-DIVERSA', 'SUC-1', 1.0, 0.0, 0, 1);
            ",
        )
        .map_err(|error| error.to_string())?;
        let admin = make_user("USR-ADMIN", "ADMIN", "SUC-1");

        let rows = get_conciliacion_inventario_conn(&conn, &admin, "SUC-1")?;
        assert!(
            rows.iter().all(|row| row.producto_id != "VENTA-DIVERSA"),
            "el producto técnico VENTA_DIVERSA no debe aparecer como descuadrado en conciliación"
        );
        assert_eq!(rows.len(), 2);
        Ok(())
    }
}
