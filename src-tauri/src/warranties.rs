use rusqlite::{params, params_from_iter, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::audit;
use crate::authorization;
use crate::db::DbPool;
use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::traceability;
use crate::validation::normalize_plain_trim;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegisterWarrantyInput {
    id: String,
    venta_id: String,
    detalle_venta_id: String,
    producto_id: String,
    usuario_registro_id: String,
    fecha_registro: String,
    motivo: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResolveWarrantyInput {
    garantia_id: String,
    usuario_resolvio_id: String,
    fecha_resolucion: String,
    diagnostico: String,
    solucion: String,
    estado: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WarrantySummary {
    id: String,
    venta_id: String,
    detalle_venta_id: String,
    producto_id: String,
    producto_descripcion: String,
    sucursal_id: String,
    sucursal_nombre: String,
    cliente_id: Option<String>,
    cliente_nombre: Option<String>,
    usuario_registro_id: String,
    usuario_registro_nombre: String,
    usuario_resolvio_id: Option<String>,
    usuario_resolvio_nombre: Option<String>,
    fecha_registro: String,
    fecha_resolucion: Option<String>,
    motivo: String,
    diagnostico: Option<String>,
    solucion: Option<String>,
    estado: String,
}

fn validate_register(actor_id: &str, input: &RegisterWarrantyInput) -> Result<String, AppError> {
    let reason = normalize_plain_trim(&input.motivo);
    if input.id.trim().is_empty()
        || input.venta_id.trim().is_empty()
        || input.detalle_venta_id.trim().is_empty()
        || input.producto_id.trim().is_empty()
        || input.fecha_registro.trim().is_empty()
        || reason.len() < 5
    {
        return Err(AppError::Validation(
            "Captura los datos completos de la garantía.".to_string(),
        ));
    }
    if actor_id != input.usuario_registro_id {
        return Err(AppError::Auth(
            "No puedes registrar garantías a nombre de otro usuario.".to_string(),
        ));
    }
    Ok(reason)
}

pub(crate) fn register(
    pool: DbPool,
    actor_id: String,
    input: RegisterWarrantyInput,
) -> Result<(), AppError> {
    let reason = validate_register(&actor_id, &input)?;
    let mut conn = pool.get()?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    let sale = tx
        .query_row(
            "
            SELECT sucursal_id, cliente_id, estado
            FROM ventas
            WHERE id = ?1
            ",
            [&input.venta_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::Conflict("No se encontró la venta indicada.".to_string()))?;
    let (branch_id, customer_id, sale_status) = sale;
    authorization::require_active_admin_in_branch(&tx, &actor_id, &branch_id)?;
    if sale_status != "COMPLETADA" {
        return Err(AppError::Conflict(
            "Solo se pueden registrar garantías de ventas completadas.".to_string(),
        ));
    }

    let quantity = tx
        .query_row(
            "
            SELECT cantidad
            FROM detalle_ventas
            WHERE id = ?1
              AND venta_id = ?2
              AND producto_id = ?3
            ",
            params![input.detalle_venta_id, input.venta_id, input.producto_id],
            |row| row.get::<_, f64>(0),
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Conflict("El producto indicado no pertenece a la venta.".to_string())
        })?;
    if !quantity.is_finite() || quantity <= 0.0 {
        return Err(AppError::Validation(
            "La cantidad de la garantía es inválida.".to_string(),
        ));
    }

    let open_warranty_exists: i64 = tx.query_row(
        "
        SELECT COUNT(*)
        FROM garantias
        WHERE detalle_venta_id = ?1
          AND producto_id = ?2
          AND estado = 'ABIERTA'
          AND eliminado = 0
        ",
        params![input.detalle_venta_id, input.producto_id],
        |row| row.get(0),
    )?;
    if open_warranty_exists > 0 {
        return Err(AppError::Conflict(
            "Este producto ya tiene una garantía abierta pendiente de resolución.".to_string(),
        ));
    }

    tx.execute(
        "
        INSERT INTO garantias (
            id, venta_id, detalle_venta_id, producto_id, sucursal_id, cliente_id,
            usuario_registro_id, usuario_resolvio_id, fecha_registro, fecha_resolucion,
            motivo, diagnostico, solucion, estado, sync_uuid, sincronizado,
            updated_at, eliminado
        )
        VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, NULL,
            ?9, NULL, NULL, 'ABIERTA', ?10, 0, datetime('now'), 0
        )
        ",
        params![
            input.id,
            input.venta_id,
            input.detalle_venta_id,
            input.producto_id,
            branch_id,
            customer_id,
            input.usuario_registro_id,
            input.fecha_registro,
            reason,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "garantía"))?;

    traceability::restore_from_sale(
        &tx,
        &input.producto_id,
        &branch_id,
        quantity,
        &input.venta_id,
        &input.usuario_registro_id,
        "GARANTIA",
        Some("GARANTIA"),
        Some(&input.id),
    )?;
    audit::record(
        &tx,
        "garantia",
        &input.id,
        "REGISTRAR_GARANTIA",
        "Se registró una garantía.",
        &input.usuario_registro_id,
        Some(&branch_id),
        &format!("{{\"venta_id\":\"{}\"}}", input.venta_id),
    )?;

    tx.commit()?;
    Ok(())
}

fn validate_resolution(
    actor_id: &str,
    input: &ResolveWarrantyInput,
) -> Result<(String, String, String), AppError> {
    let status = input.estado.trim().to_ascii_uppercase();
    let diagnosis = normalize_plain_trim(&input.diagnostico);
    let solution = normalize_plain_trim(&input.solucion);
    if !matches!(status.as_str(), "RESUELTA" | "RECHAZADA") {
        return Err(AppError::Validation(
            "El estado de garantía debe ser RESUELTA o RECHAZADA.".to_string(),
        ));
    }
    if input.garantia_id.trim().is_empty()
        || input.usuario_resolvio_id.trim().is_empty()
        || input.fecha_resolucion.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Completa la garantía, el usuario y la fecha de resolución.".to_string(),
        ));
    }
    if diagnosis.len() < 5 || solution.len() < 3 {
        return Err(AppError::Validation(
            "Captura diagnóstico y solución de la garantía.".to_string(),
        ));
    }
    if actor_id != input.usuario_resolvio_id {
        return Err(AppError::Auth(
            "No puedes resolver garantías a nombre de otro usuario.".to_string(),
        ));
    }
    Ok((status, diagnosis, solution))
}

pub(crate) fn resolve(
    pool: DbPool,
    actor_id: String,
    input: ResolveWarrantyInput,
) -> Result<(), AppError> {
    let (status, diagnosis, solution) = validate_resolution(&actor_id, &input)?;
    let mut conn = pool.get()?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    let branch_id = tx
        .query_row(
            "
            SELECT sucursal_id
            FROM garantias
            WHERE id = ?1
              AND eliminado = 0
            ",
            [&input.garantia_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or_else(|| AppError::Conflict("No se encontró la garantía indicada.".to_string()))?;
    authorization::require_active_admin_in_branch(&tx, &actor_id, &branch_id)?;
    ensure_trace_disposition_is_resolved(&tx, &input.garantia_id)?;

    let affected = tx
        .execute(
            "
            UPDATE garantias
            SET usuario_resolvio_id = ?1,
                fecha_resolucion = ?2,
                diagnostico = ?3,
                solucion = ?4,
                estado = ?5,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?6
              AND estado = 'ABIERTA'
              AND eliminado = 0
            ",
            params![
                input.usuario_resolvio_id,
                input.fecha_resolucion,
                diagnosis,
                solution,
                status,
                input.garantia_id
            ],
        )
        .map_err(|error| map_write_error(error, "garantía"))?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "La garantía ya fue resuelta o no existe.".to_string(),
        ));
    }

    audit::record(
        &tx,
        "GARANTIA",
        &input.garantia_id,
        "RESOLVER",
        "Se resolvió una garantía.",
        &input.usuario_resolvio_id,
        Some(&branch_id),
        &format!("{{\"estado\":\"{}\"}}", status.replace('"', "")),
    )?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn list(pool: DbPool, actor_id: String) -> Result<Vec<WarrantySummary>, AppError> {
    let conn = pool.get()?;
    let scope = authorization::require_active_admin(&conn, &actor_id)?;
    let mut sql = String::from(
        "
        SELECT g.id, g.venta_id, g.detalle_venta_id, g.producto_id, p.descripcion,
               g.sucursal_id, s.nombre, g.cliente_id, c.nombre,
               g.usuario_registro_id, ur.nombre, g.usuario_resolvio_id, ux.nombre,
               g.fecha_registro, g.fecha_resolucion, g.motivo, g.diagnostico,
               g.solucion, g.estado
        FROM garantias g
        INNER JOIN productos p ON p.id = g.producto_id
        INNER JOIN sucursales s ON s.id = g.sucursal_id
        INNER JOIN usuarios ur ON ur.id = g.usuario_registro_id
        LEFT JOIN usuarios ux ON ux.id = g.usuario_resolvio_id
        LEFT JOIN clientes c ON c.id = g.cliente_id
        WHERE g.eliminado = 0
        ",
    );
    let mut query_params = Vec::new();
    if !scope.is_superadmin() {
        sql.push_str(" AND g.sucursal_id = ?");
        query_params.push(scope.branch_id);
    }
    sql.push_str(" ORDER BY g.fecha_registro DESC LIMIT 300");

    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(params_from_iter(query_params.iter()), map_warranty_summary)?;
    let mut warranties = Vec::new();
    for row in rows {
        warranties.push(row?);
    }
    Ok(warranties)
}

pub(crate) fn ensure_trace_disposition_is_resolved(
    tx: &Transaction<'_>,
    warranty_id: &str,
) -> Result<(), AppError> {
    let pending_traces: i64 = tx.query_row(
        "
        SELECT COUNT(*)
        FROM producto_trazabilidad
        WHERE referencia_tipo = 'GARANTIA'
          AND referencia_id = ?1
          AND estado = 'GARANTIA'
          AND eliminado = 0
        ",
        params![warranty_id],
        |row| row.get(0),
    )?;
    if pending_traces > 0 {
        return Err(AppError::Validation(
            "La garantía tiene seriales o lotes aún en custodia. Define primero su disposición en Trazabilidad (devuelto, vendido o baja) antes de cerrarla."
                .to_string(),
        ));
    }
    Ok(())
}

fn map_warranty_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<WarrantySummary> {
    Ok(WarrantySummary {
        id: row.get(0)?,
        venta_id: row.get(1)?,
        detalle_venta_id: row.get(2)?,
        producto_id: row.get(3)?,
        producto_descripcion: row.get(4)?,
        sucursal_id: row.get(5)?,
        sucursal_nombre: row.get(6)?,
        cliente_id: row.get(7)?,
        cliente_nombre: row.get(8)?,
        usuario_registro_id: row.get(9)?,
        usuario_registro_nombre: row.get(10)?,
        usuario_resolvio_id: row.get(11)?,
        usuario_resolvio_nombre: row.get(12)?,
        fecha_registro: row.get(13)?,
        fecha_resolucion: row.get(14)?,
        motivo: row.get(15)?,
        diagnostico: row.get(16)?,
        solucion: row.get(17)?,
        estado: row.get(18)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use r2d2_sqlite::SqliteConnectionManager;

    fn warranty_pool() -> Result<DbPool, String> {
        let manager = SqliteConnectionManager::memory().with_init(|conn| {
            conn.execute_batch(
                "
                PRAGMA foreign_keys = ON;
                CREATE TABLE usuarios (
                    id TEXT PRIMARY KEY,
                    nombre TEXT NOT NULL,
                    role TEXT NOT NULL,
                    sucursal_id TEXT NOT NULL,
                    activo INTEGER NOT NULL DEFAULT 1,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE ventas (
                    id TEXT PRIMARY KEY,
                    sucursal_id TEXT NOT NULL,
                    cliente_id TEXT,
                    estado TEXT NOT NULL
                );
                CREATE TABLE detalle_ventas (
                    id TEXT PRIMARY KEY,
                    venta_id TEXT NOT NULL,
                    producto_id TEXT NOT NULL,
                    cantidad REAL NOT NULL
                );
                CREATE TABLE productos (
                    id TEXT PRIMARY KEY,
                    descripcion TEXT NOT NULL,
                    requiere_trazabilidad INTEGER NOT NULL DEFAULT 0,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE sucursales (
                    id TEXT PRIMARY KEY,
                    nombre TEXT NOT NULL
                );
                CREATE TABLE clientes (
                    id TEXT PRIMARY KEY,
                    nombre TEXT NOT NULL
                );
                CREATE TABLE garantias (
                    id TEXT PRIMARY KEY,
                    venta_id TEXT NOT NULL,
                    detalle_venta_id TEXT NOT NULL,
                    producto_id TEXT NOT NULL,
                    sucursal_id TEXT NOT NULL,
                    cliente_id TEXT,
                    usuario_registro_id TEXT NOT NULL,
                    usuario_resolvio_id TEXT,
                    fecha_registro TEXT NOT NULL,
                    fecha_resolucion TEXT,
                    motivo TEXT NOT NULL,
                    diagnostico TEXT,
                    solucion TEXT,
                    estado TEXT NOT NULL,
                    sync_uuid TEXT NOT NULL,
                    sincronizado INTEGER NOT NULL,
                    updated_at TEXT,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE producto_trazabilidad (
                    id TEXT PRIMARY KEY,
                    estado TEXT NOT NULL,
                    referencia_tipo TEXT,
                    referencia_id TEXT,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE bitacora_auditoria (
                    id TEXT PRIMARY KEY,
                    entidad_tipo TEXT NOT NULL,
                    entidad_id TEXT NOT NULL,
                    accion TEXT NOT NULL,
                    descripcion TEXT NOT NULL,
                    usuario_id TEXT NOT NULL,
                    sucursal_id TEXT,
                    fecha TEXT NOT NULL,
                    metadata_json TEXT NOT NULL,
                    sync_uuid TEXT NOT NULL,
                    sincronizado INTEGER NOT NULL,
                    updated_at TEXT,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                INSERT INTO usuarios VALUES
                    ('ADMIN-1', 'Admin Uno', 'ADMIN', 'SUC-1', 1, 0),
                    ('ADMIN-2', 'Admin Dos', 'ADMIN', 'SUC-2', 1, 0);
                INSERT INTO sucursales VALUES
                    ('SUC-1', 'Matriz'),
                    ('SUC-2', 'Sucursal Dos');
                INSERT INTO productos VALUES ('PROD-1', 'Martillo', 0, 0);
                INSERT INTO ventas VALUES ('VENTA-1', 'SUC-1', NULL, 'COMPLETADA');
                INSERT INTO detalle_ventas VALUES ('DET-1', 'VENTA-1', 'PROD-1', 1);
                ",
            )
        });
        r2d2::Pool::builder()
            .max_size(1)
            .build(manager)
            .map_err(|error| error.to_string())
    }

    #[test]
    fn registration_is_atomic_and_audited() -> Result<(), String> {
        let pool = warranty_pool()?;
        register(
            pool.clone(),
            "ADMIN-1".to_string(),
            RegisterWarrantyInput {
                id: "GAR-1".to_string(),
                venta_id: "VENTA-1".to_string(),
                detalle_venta_id: "DET-1".to_string(),
                producto_id: "PROD-1".to_string(),
                usuario_registro_id: "ADMIN-1".to_string(),
                fecha_registro: "2026-06-15 10:00:00".to_string(),
                motivo: "Falla en el mango".to_string(),
            },
        )
        .map_err(|error| error.to_string())?;

        let conn = pool.get().map_err(|error| error.to_string())?;
        let warranty_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM garantias", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(warranty_count, 1);
        assert_eq!(audit_count, 1);
        Ok(())
    }

    #[test]
    fn admin_cannot_register_warranty_for_another_branch() -> Result<(), String> {
        let pool = warranty_pool()?;
        let result = register(
            pool.clone(),
            "ADMIN-2".to_string(),
            RegisterWarrantyInput {
                id: "GAR-X".to_string(),
                venta_id: "VENTA-1".to_string(),
                detalle_venta_id: "DET-1".to_string(),
                producto_id: "PROD-1".to_string(),
                usuario_registro_id: "ADMIN-2".to_string(),
                fecha_registro: "2026-06-15 10:00:00".to_string(),
                motivo: "Falla en el mango".to_string(),
            },
        );
        assert!(result.is_err());

        let conn = pool.get().map_err(|error| error.to_string())?;
        let warranty_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM garantias", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(warranty_count, 0);
        Ok(())
    }

    #[test]
    fn resolution_updates_status_and_writes_audit() -> Result<(), String> {
        let pool = warranty_pool()?;
        {
            let conn = pool.get().map_err(|error| error.to_string())?;
            conn.execute(
                "
                INSERT INTO garantias (
                    id, venta_id, detalle_venta_id, producto_id, sucursal_id,
                    cliente_id, usuario_registro_id, fecha_registro, motivo,
                    estado, sync_uuid, sincronizado, eliminado
                )
                VALUES (
                    'GAR-1', 'VENTA-1', 'DET-1', 'PROD-1', 'SUC-1',
                    NULL, 'ADMIN-1', '2026-06-15 10:00:00', 'Falla en mango',
                    'ABIERTA', 'SYNC-GAR-1', 0, 0
                )
                ",
                [],
            )
            .map_err(|error| error.to_string())?;
        }

        resolve(
            pool.clone(),
            "ADMIN-1".to_string(),
            ResolveWarrantyInput {
                garantia_id: "GAR-1".to_string(),
                usuario_resolvio_id: "ADMIN-1".to_string(),
                fecha_resolucion: "2026-06-15 12:00:00".to_string(),
                diagnostico: "Defecto de fabricación".to_string(),
                solucion: "Cambio".to_string(),
                estado: "resuelta".to_string(),
            },
        )
        .map_err(|error| error.to_string())?;

        let conn = pool.get().map_err(|error| error.to_string())?;
        let status: String = conn
            .query_row(
                "SELECT estado FROM garantias WHERE id = 'GAR-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "RESUELTA");
        assert_eq!(audit_count, 1);
        Ok(())
    }

    #[test]
    fn admin_list_is_scoped_to_its_branch() -> Result<(), String> {
        let pool = warranty_pool()?;
        {
            let conn = pool.get().map_err(|error| error.to_string())?;
            conn.execute_batch(
                "
                INSERT INTO garantias (
                    id, venta_id, detalle_venta_id, producto_id, sucursal_id,
                    cliente_id, usuario_registro_id, fecha_registro, motivo,
                    estado, sync_uuid, sincronizado, eliminado
                )
                VALUES
                    ('GAR-1', 'VENTA-1', 'DET-1', 'PROD-1', 'SUC-1',
                     NULL, 'ADMIN-1', '2026-06-15 10:00:00', 'Falla uno',
                     'ABIERTA', 'SYNC-GAR-1', 0, 0),
                    ('GAR-2', 'VENTA-1', 'DET-1', 'PROD-1', 'SUC-2',
                     NULL, 'ADMIN-2', '2026-06-15 11:00:00', 'Falla dos',
                     'ABIERTA', 'SYNC-GAR-2', 0, 0);
                ",
            )
            .map_err(|error| error.to_string())?;
        }

        let rows = list(pool, "ADMIN-1".to_string()).map_err(|error| error.to_string())?;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "GAR-1");
        assert_eq!(rows[0].sucursal_id, "SUC-1");
        Ok(())
    }

    #[test]
    fn traced_warranty_cannot_close_while_item_is_in_custody() -> Result<(), String> {
        let pool = warranty_pool()?;
        let mut conn = pool.get().map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO producto_trazabilidad
                (id, estado, referencia_tipo, referencia_id, eliminado)
            VALUES ('TRACE-1', 'GARANTIA', 'GARANTIA', 'GAR-1', 0)
            ",
            [],
        )
        .map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        assert!(ensure_trace_disposition_is_resolved(&tx, "GAR-1").is_err());
        Ok(())
    }

    #[test]
    fn warranty_can_close_after_trace_disposition_is_defined() -> Result<(), String> {
        let pool = warranty_pool()?;
        let mut conn = pool.get().map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO producto_trazabilidad
                (id, estado, referencia_tipo, referencia_id, eliminado)
            VALUES ('TRACE-1', 'BAJA', 'GARANTIA', 'GAR-1', 0)
            ",
            [],
        )
        .map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        ensure_trace_disposition_is_resolved(&tx, "GAR-1").map_err(|error| error.to_string())?;
        Ok(())
    }
}
