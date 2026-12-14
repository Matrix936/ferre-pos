use crate::errors::AppError;
use crate::ids::generate_uuid_like;
use rusqlite::{params, params_from_iter, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub categoria: String,
    pub severidad: String,
    pub titulo: String,
    pub mensaje: String,
    pub entidad_tipo: Option<String>,
    pub entidad_id: Option<String>,
    pub event_key: String,
    pub leida: bool,
    pub creada_at: String,
}

pub fn evaluate_business_notifications(conn: &Connection) -> Result<(), AppError> {
    evaluate_inventory_alerts(conn)?;
    evaluate_cash_alerts(conn)?;
    evaluate_credit_alerts(conn)?;
    evaluate_billing_alerts(conn)?;
    Ok(())
}

pub fn list_notifications(
    conn: &Connection,
    branch_id: Option<&str>,
    only_unread: bool,
) -> Result<Vec<Notification>, AppError> {
    let mut sql = String::from(
        "
        SELECT id, categoria, severidad, titulo, mensaje, entidad_tipo, entidad_id, event_key, leida, creada_at
        FROM notificaciones
        WHERE 1 = 1
        ",
    );
    let mut values = Vec::new();

    if only_unread {
        sql.push_str(" AND leida = 0");
    }
    if let Some(branch_id) = branch_id {
        append_branch_scope(&mut sql, 1);
        values.push(branch_id.to_string());
        values.push(format!("%:{branch_id}"));
        values.push(branch_id.to_string());
        values.push(branch_id.to_string());
    }
    sql.push_str(" ORDER BY leida ASC, creada_at DESC LIMIT 50");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(values.iter()), |row| {
        Ok(Notification {
            id: row.get(0)?,
            categoria: row.get(1)?,
            severidad: row.get(2)?,
            titulo: row.get(3)?,
            mensaje: row.get(4)?,
            entidad_tipo: row.get(5)?,
            entidad_id: row.get(6)?,
            event_key: row.get(7)?,
            leida: row.get::<_, i64>(8)? != 0,
            creada_at: row.get(9)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
}

pub fn mark_notification_read(
    conn: &Connection,
    id: &str,
    branch_id: Option<&str>,
) -> Result<bool, AppError> {
    let affected = if let Some(branch_id) = branch_id {
        conn.execute(
            "
            UPDATE notificaciones
            SET leida = 1
            WHERE id = ?1
              AND (
                (entidad_tipo = 'sucursal' AND entidad_id = ?2)
                OR event_key LIKE ?3
                OR (
                    entidad_tipo = 'caja_sesion'
                    AND entidad_id IN (
                        SELECT id FROM cajas_sesiones WHERE sucursal_id = ?4
                    )
                )
                OR (
                    entidad_tipo = 'factura'
                    AND entidad_id IN (
                        SELECT fe.id
                        FROM facturas_emitidas fe
                        INNER JOIN ventas v ON v.id = fe.venta_id
                        WHERE v.sucursal_id = ?5
                    )
                )
              )
            ",
            params![
                id,
                branch_id,
                format!("%:{branch_id}"),
                branch_id,
                branch_id
            ],
        )?
    } else {
        conn.execute("UPDATE notificaciones SET leida = 1 WHERE id = ?1", [id])?
    };
    Ok(affected == 1)
}

pub fn mark_all_notifications_read(
    conn: &Connection,
    branch_id: Option<&str>,
) -> Result<usize, AppError> {
    if let Some(branch_id) = branch_id {
        return conn
            .execute(
                "
                UPDATE notificaciones
                SET leida = 1
                WHERE leida = 0
                  AND (
                    (entidad_tipo = 'sucursal' AND entidad_id = ?1)
                    OR event_key LIKE ?2
                    OR (
                        entidad_tipo = 'caja_sesion'
                        AND entidad_id IN (
                            SELECT id FROM cajas_sesiones WHERE sucursal_id = ?3
                        )
                    )
                    OR (
                        entidad_tipo = 'factura'
                        AND entidad_id IN (
                            SELECT fe.id
                            FROM facturas_emitidas fe
                            INNER JOIN ventas v ON v.id = fe.venta_id
                            WHERE v.sucursal_id = ?4
                        )
                    )
                  )
                ",
                params![branch_id, format!("%:{branch_id}"), branch_id, branch_id],
            )
            .map_err(AppError::from);
    }
    conn.execute("UPDATE notificaciones SET leida = 1 WHERE leida = 0", [])
        .map_err(AppError::from)
}

fn append_branch_scope(sql: &mut String, first_parameter: usize) {
    let branch = first_parameter;
    let event = first_parameter + 1;
    let cash = first_parameter + 2;
    let invoice = first_parameter + 3;
    sql.push_str(&format!(
        "
        AND (
            (entidad_tipo = 'sucursal' AND entidad_id = ?{branch})
            OR event_key LIKE ?{event}
            OR (
                entidad_tipo = 'caja_sesion'
                AND entidad_id IN (
                    SELECT id FROM cajas_sesiones WHERE sucursal_id = ?{cash}
                )
            )
            OR (
                entidad_tipo = 'factura'
                AND entidad_id IN (
                    SELECT fe.id
                    FROM facturas_emitidas fe
                    INNER JOIN ventas v ON v.id = fe.venta_id
                    WHERE v.sucursal_id = ?{invoice}
                )
            )
        )
        "
    ));
}

pub fn upsert_notification(
    conn: &Connection,
    category: &str,
    severity: &str,
    title: &str,
    message: &str,
    entity_type: Option<&str>,
    entity_id: Option<&str>,
    event_key: &str,
) -> Result<(), AppError> {
    // OT-033: el WHERE del DO UPDATE evita reescribir la fila (y un commit en el WAL) cuando la
    // notificación no cambió; antes cada sondeo de 15 s escribía todas las alertas vigentes.
    conn.execute(
        "
        INSERT INTO notificaciones (
            id, categoria, severidad, titulo, mensaje, entidad_tipo, entidad_id, event_key, leida, creada_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, datetime('now'))
        ON CONFLICT(event_key) DO UPDATE SET
            categoria = excluded.categoria,
            severidad = excluded.severidad,
            titulo = excluded.titulo,
            mensaje = excluded.mensaje,
            entidad_tipo = excluded.entidad_tipo,
            entidad_id = excluded.entidad_id
        WHERE notificaciones.categoria IS NOT excluded.categoria
           OR notificaciones.severidad IS NOT excluded.severidad
           OR notificaciones.titulo IS NOT excluded.titulo
           OR notificaciones.mensaje IS NOT excluded.mensaje
           OR notificaciones.entidad_tipo IS NOT excluded.entidad_tipo
           OR notificaciones.entidad_id IS NOT excluded.entidad_id
        ",
        params![
            generate_uuid_like(),
            category,
            severity,
            title,
            message,
            entity_type,
            entity_id,
            event_key
        ],
    )?;
    Ok(())
}

fn evaluate_inventory_alerts(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT p.id, p.descripcion, COALESCE(m.nombre, ''), i.sucursal_id, s.nombre, i.stock, i.stock_minimo
        FROM inventario_sucursal i
        INNER JOIN productos p ON p.id = i.producto_id
        LEFT JOIN marcas m ON m.id = p.marca_id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        WHERE p.eliminado = 0
          AND i.eliminado = 0
          AND s.eliminado = 0
          AND i.stock_minimo > 0
          AND i.stock <= i.stock_minimo
        ",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, f64>(5)?,
            row.get::<_, f64>(6)?,
        ))
    })?;
    for row in rows {
        let (product_id, description, brand, branch_id, branch_name, stock, minimum) = row?;
        let product = if brand.trim().is_empty() {
            description
        } else {
            format!("{description} {brand}")
        };
        if stock <= 0.0 {
            upsert_notification(
                conn,
                "INVENTARIO",
                "CRITICAL",
                "Producto agotado",
                &format!("'{product}' llegó a 0 piezas en {branch_name}. Se sugiere generar orden de compra."),
                Some("producto"),
                Some(&product_id),
                &format!("inventario:agotado:{product_id}:{branch_id}"),
            )?;
        } else {
            upsert_notification(
                conn,
                "INVENTARIO",
                "WARNING",
                "Stock mínimo alcanzado",
                &format!(
                    "'{product}' bajó de su stock mínimo en {branch_name}. Quedan {stock:.2} piezas; mínimo configurado: {minimum:.2}."
                ),
                Some("producto"),
                Some(&product_id),
                &format!("inventario:minimo:{product_id}:{branch_id}"),
            )?;
        }
    }
    Ok(())
}

fn evaluate_cash_alerts(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT cs.id, cs.sucursal_id, s.nombre, cs.fecha_apertura, cs.monto_esperado
        FROM cajas_sesiones cs
        INNER JOIN sucursales s ON s.id = cs.sucursal_id
        WHERE cs.estado = 'ABIERTA'
          AND s.eliminado = 0
        ",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, f64>(4)?,
        ))
    })?;
    for row in rows {
        let (session_id, branch_id, branch_name, opened_at, expected_amount) = row?;
        if expected_amount >= 5000.0 {
            upsert_notification(
                conn,
                "CAJA",
                "CRITICAL",
                "Efectivo máximo alcanzado",
                &format!(
                    "Hay más de $5,000 MXN en caja de {branch_name}. Monto esperado actual: ${expected_amount:.2}. Se sugiere realizar un retiro parcial."
                ),
                Some("caja_sesion"),
                Some(&session_id),
                &format!("caja:efectivo-maximo:{session_id}"),
            )?;
        }
        let hour = opened_at
            .split('T')
            .nth(1)
            .or_else(|| opened_at.split(' ').nth(1))
            .and_then(|time| time.get(0..2))
            .and_then(|value| value.parse::<u32>().ok());
        if matches!(hour, Some(value) if value < 6 || value >= 22) {
            upsert_notification(
                conn,
                "CAJA",
                "CRITICAL",
                "Apertura fuera de horario",
                &format!(
                    "La caja de {branch_name} fue abierta a las {opened_at}. Verifica si corresponde a una operación autorizada."
                ),
                Some("sucursal"),
                Some(&branch_id),
                &format!("caja:fuera-horario:{session_id}"),
            )?;
        }
    }
    Ok(())
}

fn evaluate_credit_alerts(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT id, nombre, limite_credito, saldo_deudor
        FROM clientes
        WHERE eliminado = 0
          AND limite_credito > 0
          AND saldo_deudor >= limite_credito * 0.9
        ",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
        ))
    })?;
    for row in rows {
        let (client_id, name, credit_limit, balance) = row?;
        let percentage = (balance / credit_limit) * 100.0;
        let severity = if balance >= credit_limit {
            "CRITICAL"
        } else {
            "WARNING"
        };
        upsert_notification(
            conn,
            "CREDITOS",
            severity,
            "Límite de crédito alcanzado",
            &format!(
                "El cliente '{name}' está al {percentage:.0}% de su límite de crédito. Saldo: ${balance:.2} / Límite: ${credit_limit:.2}."
            ),
            Some("cliente"),
            Some(&client_id),
            &format!("credito:limite:{client_id}"),
        )?;
    }
    Ok(())
}

fn evaluate_billing_alerts(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT fe.id, fe.venta_id, fe.rfc_receptor, fe.monto_total, fe.fecha_emision
        FROM facturas_emitidas fe
        INNER JOIN ventas v ON v.id = fe.venta_id
        INNER JOIN sucursales s ON s.id = v.sucursal_id
        WHERE fe.estado = 'PENDIENTE'
          AND v.estado = 'COMPLETADA'
          AND s.eliminado = 0
          AND datetime(fe.fecha_emision) <= datetime('now', '-1 day')
        ",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, String>(4)?,
        ))
    })?;
    for row in rows {
        let (invoice_id, sale_id, receiver_rfc, total, issued_at) = row?;
        upsert_notification(
            conn,
            "FACTURACION",
            "WARNING",
            "Factura pendiente de timbrar",
            &format!(
                "La factura de la venta {sale_id} sigue pendiente desde {issued_at}. RFC receptor: {receiver_rfc}. Total: ${total:.2}."
            ),
            Some("factura"),
            Some(&invoice_id),
            &format!("facturacion:pendiente:{invoice_id}"),
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_connection() -> Result<Connection, AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "
            CREATE TABLE notificaciones (
                id TEXT PRIMARY KEY,
                categoria TEXT NOT NULL,
                severidad TEXT NOT NULL,
                titulo TEXT NOT NULL,
                mensaje TEXT NOT NULL,
                entidad_tipo TEXT,
                entidad_id TEXT,
                event_key TEXT NOT NULL UNIQUE,
                leida INTEGER NOT NULL DEFAULT 0,
                creada_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE sucursales (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE productos (
                id TEXT PRIMARY KEY,
                marca_id TEXT,
                descripcion TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE marcas (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL
            );
            CREATE TABLE inventario_sucursal (
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                stock REAL NOT NULL,
                stock_minimo REAL NOT NULL,
                precio_distribuidor REAL NOT NULL DEFAULT 0,
                precio_mayoreo REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo REAL NOT NULL DEFAULT 0,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE cajas_sesiones (
                id TEXT PRIMARY KEY,
                sucursal_id TEXT NOT NULL,
                fecha_apertura TEXT NOT NULL,
                monto_esperado REAL NOT NULL,
                estado TEXT NOT NULL
            );
            CREATE TABLE clientes (
                id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                limite_credito REAL NOT NULL DEFAULT 0,
                saldo_deudor REAL NOT NULL DEFAULT 0,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE ventas (
                id TEXT PRIMARY KEY,
                sucursal_id TEXT NOT NULL,
                estado TEXT NOT NULL
            );
            CREATE TABLE facturas_emitidas (
                id TEXT PRIMARY KEY,
                venta_id TEXT NOT NULL,
                rfc_receptor TEXT NOT NULL,
                monto_total REAL NOT NULL,
                fecha_emision TEXT NOT NULL,
                estado TEXT NOT NULL
            );
            ",
        )?;
        Ok(conn)
    }

    #[test]
    fn business_evaluation_is_idempotent_by_event_key() -> Result<(), AppError> {
        let conn = test_connection()?;
        conn.execute(
            "INSERT INTO sucursales (id, nombre) VALUES ('S1', 'Matriz')",
            [],
        )?;
        conn.execute(
            "INSERT INTO marcas (id, nombre) VALUES ('M1', 'Truper')",
            [],
        )?;
        conn.execute(
            "INSERT INTO productos (id, marca_id, descripcion) VALUES ('P1', 'M1', 'Martillo')",
            [],
        )?;
        conn.execute(
            "INSERT INTO inventario_sucursal (producto_id, sucursal_id, stock, stock_minimo, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo) VALUES ('P1', 'S1', 0, 5, 0.0, 0.0, 0.0)",
            [],
        )?;

        evaluate_business_notifications(&conn)?;
        evaluate_business_notifications(&conn)?;

        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notificaciones WHERE event_key = 'inventario:agotado:P1:S1'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(count, 1);
        Ok(())
    }

    #[test]
    fn branch_scope_blocks_foreign_notifications() -> Result<(), AppError> {
        let conn = test_connection()?;
        upsert_notification(
            &conn,
            "CAJA",
            "INFO",
            "Sucursal uno",
            "Visible para S1",
            Some("sucursal"),
            Some("S1"),
            "test:sucursal:S1",
        )?;
        upsert_notification(
            &conn,
            "CAJA",
            "INFO",
            "Sucursal dos",
            "Visible para S2",
            Some("sucursal"),
            Some("S2"),
            "test:sucursal:S2",
        )?;

        let notifications = list_notifications(&conn, Some("S1"), false)?;
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].entidad_id.as_deref(), Some("S1"));
        assert!(!mark_notification_read(
            &conn,
            &notifications[0].id,
            Some("S2")
        )?);
        assert!(mark_notification_read(
            &conn,
            &notifications[0].id,
            Some("S1")
        )?);
        Ok(())
    }

    #[test]
    fn ot033_upsert_sin_cambios_no_escribe() -> Result<(), AppError> {
        // Archivo temporal en disco con WAL, como en producción: se mide también el WAL.
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| AppError::Db(error.to_string()))?
            .as_nanos();
        let path = std::env::temp_dir().join(format!("ferre_pos_ot033_upsert_{nanos}.db"));
        let wal = std::path::PathBuf::from(format!("{}-wal", path.display()));
        let resultado = (|| -> Result<(), AppError> {
            let conn = Connection::open(&path)?;
            conn.execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA busy_timeout = 5000;
                CREATE TABLE notificaciones (
                    id TEXT PRIMARY KEY,
                    categoria TEXT NOT NULL,
                    severidad TEXT NOT NULL,
                    titulo TEXT NOT NULL,
                    mensaje TEXT NOT NULL,
                    entidad_tipo TEXT,
                    entidad_id TEXT,
                    event_key TEXT NOT NULL UNIQUE,
                    leida INTEGER NOT NULL DEFAULT 0,
                    creada_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                ",
            )?;
            let upsert = |mensaje: &str, entidad_tipo: Option<&str>| {
                upsert_notification(
                    &conn,
                    "CAJA",
                    "WARNING",
                    "Caja abierta",
                    mensaje,
                    entidad_tipo,
                    None,
                    "caja:abierta:CAJA-1",
                )
            };
            let wal_bytes = || std::fs::metadata(&wal).map(|m| m.len()).unwrap_or(0);

            upsert("Caja abierta hace 9 horas", Some("caja"))?;
            assert_eq!(conn.changes(), 1);
            let wal_antes = wal_bytes();
            let total_changes = || -> Result<i64, AppError> {
                Ok(conn.query_row("SELECT total_changes()", [], |row| row.get(0))?)
            };
            let total_antes = total_changes()?;

            // Mismos valores (incluido un NULL): no actualiza la fila ni agrega páginas al WAL.
            upsert("Caja abierta hace 9 horas", Some("caja"))?;
            assert_eq!(conn.changes(), 0);
            assert_eq!(total_changes()?, total_antes);
            assert_eq!(wal_bytes(), wal_antes);

            // Un valor distinto, y el paso de valor a NULL, sí escriben (IS NOT maneja NULL).
            upsert("Caja abierta hace 10 horas", Some("caja"))?;
            assert_eq!(conn.changes(), 1);
            upsert("Caja abierta hace 10 horas", None)?;
            assert_eq!(conn.changes(), 1);
            upsert("Caja abierta hace 10 horas", None)?;
            assert_eq!(conn.changes(), 0);
            let filas: i64 = conn.query_row("SELECT COUNT(*) FROM notificaciones", [], |row| row.get(0))?;
            assert_eq!(filas, 1);
            Ok(())
        })();
        for sufijo in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{sufijo}", path.display()));
        }
        resultado
    }
}
