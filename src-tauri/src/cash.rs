use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::money::{cents_to_money, money_to_cents, normalize_money};
use crate::validation::normalize_plain_trim;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CashSession {
    pub id: String,
    pub usuario_id: String,
    pub sucursal_id: String,
    pub fecha_apertura: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto_inicial: f64,
    pub fecha_cierre: Option<String>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub monto_final_real: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto_esperado: f64,
    pub estado: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CashState {
    pub sesion: CashSession,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub ventas_efectivo: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub ingresos: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub egresos: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto_esperado_actual: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCashInput {
    pub id: String,
    pub usuario_id: String,
    pub sucursal_id: String,
    pub fecha_apertura: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto_inicial: f64,
    #[serde(default)]
    pub operacion_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashMovementInput {
    pub id: String,
    pub sesion_id: String,
    pub tipo: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto: f64,
    pub motivo: String,
    #[serde(default)]
    pub operacion_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseCashInput {
    pub sesion_id: String,
    pub fecha_cierre: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub monto_final_real: f64,
    #[serde(default)]
    pub operacion_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CashActor {
    pub id: String,
    pub branch_id: String,
}

pub fn validate_open_cash(input: &OpenCashInput) -> Result<(), AppError> {
    if input.id.trim().is_empty()
        || input.usuario_id.trim().is_empty()
        || input.sucursal_id.trim().is_empty()
        || input.fecha_apertura.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Datos incompletos para abrir caja.".to_string(),
        ));
    }
    if !input.monto_inicial.is_finite() || input.monto_inicial < 0.0 {
        return Err(AppError::Validation(
            "El fondo inicial no puede ser negativo.".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_cash_movement(input: &CashMovementInput) -> Result<(), AppError> {
    if input.id.trim().is_empty() || input.sesion_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Datos incompletos para el movimiento de caja.".to_string(),
        ));
    }
    if !matches!(input.tipo.as_str(), "INGRESO" | "EGRESO") {
        return Err(AppError::Validation(
            "El tipo de movimiento debe ser INGRESO o EGRESO.".to_string(),
        ));
    }
    if !input.monto.is_finite() || input.monto <= 0.0 {
        return Err(AppError::Validation(
            "El monto del movimiento debe ser mayor que cero.".to_string(),
        ));
    }
    if input.motivo.trim().is_empty() {
        return Err(AppError::Validation(
            "El motivo del movimiento es obligatorio.".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_close_cash(input: &CloseCashInput) -> Result<(), AppError> {
    if input.sesion_id.trim().is_empty() || input.fecha_cierre.trim().is_empty() {
        return Err(AppError::Validation(
            "Datos incompletos para cerrar caja.".to_string(),
        ));
    }
    if !input.monto_final_real.is_finite() || input.monto_final_real < 0.0 {
        return Err(AppError::Validation(
            "El monto final real no puede ser negativo.".to_string(),
        ));
    }
    Ok(())
}

pub fn expected_cash_amount(
    opening_amount: f64,
    cash_sales: f64,
    income: f64,
    expenses: f64,
) -> f64 {
    cents_to_money(
        money_to_cents(opening_amount) + money_to_cents(cash_sales) + money_to_cents(income)
            - money_to_cents(expenses),
    )
}

pub fn calculate_cash_summary(
    conn: &Connection,
    session: &CashSession,
) -> Result<CashState, AppError> {
    let cash_sales: f64 = conn.query_row(
        "
        SELECT COALESCE(SUM(total), 0)
        FROM ventas
        WHERE usuario_id = ?1
          AND sucursal_id = ?2
          AND metodo_pago = 'EFECTIVO'
          AND estado IN ('COMPLETADA', 'CANCELADA')
          AND fecha >= ?3
          AND (?4 IS NULL OR fecha <= ?4)
        ",
        params![
            session.usuario_id,
            session.sucursal_id,
            session.fecha_apertura,
            session.fecha_cierre
        ],
        |row| row.get(0),
    )?;
    let income = movement_total(conn, &session.id, "INGRESO")?;
    let expenses = movement_total(conn, &session.id, "EGRESO")?;
    let expected = expected_cash_amount(session.monto_inicial, cash_sales, income, expenses);

    Ok(CashState {
        sesion: session.clone(),
        ventas_efectivo: cash_sales,
        ingresos: income,
        egresos: expenses,
        monto_esperado_actual: expected,
    })
}

/// Regla D-8 (OT-035): ningún egreso en efectivo deja el esperado de la caja por debajo de 0.
/// Compara en centavos contra el esperado calculado (regla D-1), no contra el almacenado.
/// Debe llamarse dentro de la transacción IMMEDIATE y antes de cualquier escritura; si no
/// alcanza, devuelve `Validation` con el mensaje que arma `insufficient(esperado)`.
pub(crate) fn ensure_cash_outflow_fits(
    conn: &Connection,
    session: &CashSession,
    amount: f64,
    insufficient: impl FnOnce(f64) -> String,
) -> Result<(), AppError> {
    let summary = calculate_cash_summary(conn, session)?;
    if money_to_cents(amount) > money_to_cents(summary.monto_esperado_actual) {
        return Err(AppError::Validation(insufficient(summary.monto_esperado_actual)));
    }
    Ok(())
}

/// Regla D-8 para egresos que no son movimientos manuales (devoluciones, pagos a proveedor):
/// carga la sesión ABIERTA por id y aplica `ensure_cash_outflow_fits`.
pub(crate) fn ensure_cash_outflow_fits_in_session(
    conn: &Connection,
    session_id: &str,
    amount: f64,
    insufficient: impl FnOnce(f64) -> String,
) -> Result<(), AppError> {
    let session = conn
        .query_row(
            "
            SELECT id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                   fecha_cierre, monto_final_real, monto_esperado, estado
            FROM cajas_sesiones
            WHERE id = ?1 AND estado = 'ABIERTA'
            ",
            [session_id],
            map_cash_session,
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Conflict("La caja ya no está ABIERTA. Actualiza e intenta de nuevo.".to_string())
        })?;
    ensure_cash_outflow_fits(conn, &session, amount, insufficient)
}

/// Monto para mensajes al usuario: "$1,234.56" (o "-$200.00" si la caja ya venía negativa).
pub(crate) fn format_cash_amount(amount: f64) -> String {
    let cents = money_to_cents(amount);
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    let digits = (abs / 100).to_string();
    let mut grouped = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    format!("{sign}${grouped}.{:02}", abs % 100)
}

/// Mensaje D-8 para devoluciones en efectivo (cancelación, devolución parcial, apartado).
pub(crate) fn cash_refund_insufficient_message(expected: f64) -> String {
    format!(
        "La caja solo tiene {} en efectivo. Devuelve por transferencia o tarjeta, o registra un ingreso a caja primero.",
        format_cash_amount(expected)
    )
}

/// Mensaje D-8 para pagos a proveedor en efectivo que salen de caja.
pub(crate) fn supplier_payment_insufficient_message(expected: f64) -> String {
    format!(
        "La caja solo tiene {} en efectivo. Registra el pago como 'Pago externo' si sale de otra fuente.",
        format_cash_amount(expected)
    )
}

/// Regla D-1 (OT-010): reescribe `cajas_sesiones.monto_esperado` con el valor de
/// `calculate_cash_summary`, sin sumas ni restas incrementales. Solo toca sesiones
/// ABIERTA: el esperado almacenado de una sesión CERRADA es dato de auditoría del corte
/// y nunca se reescribe. Devuelve `false` si la sesión no existe o no está ABIERTA.
pub(crate) fn refresh_open_session_expected(
    conn: &Connection,
    session_id: &str,
) -> Result<bool, AppError> {
    let session = conn
        .query_row(
            "
            SELECT id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                   fecha_cierre, monto_final_real, monto_esperado, estado
            FROM cajas_sesiones
            WHERE id = ?1
            ",
            [session_id],
            map_cash_session,
        )
        .optional()?;
    let Some(session) = session else {
        return Ok(false);
    };
    if session.estado != "ABIERTA" {
        return Ok(false);
    }
    let summary = calculate_cash_summary(conn, &session)?;
    let affected = conn.execute(
        "
        UPDATE cajas_sesiones
        SET monto_esperado = ?1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?2 AND estado = 'ABIERTA'
        ",
        params![summary.monto_esperado_actual, session.id],
    )?;
    Ok(affected == 1)
}

pub fn get_open_cash_state(
    conn: &Connection,
    user_id: &str,
    branch_id: &str,
) -> Result<Option<CashState>, AppError> {
    let session = conn
        .query_row(
            "
            SELECT id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                   fecha_cierre, monto_final_real, monto_esperado, estado
            FROM cajas_sesiones
            WHERE usuario_id = ?1
              AND sucursal_id = ?2
              AND estado = 'ABIERTA'
            ORDER BY fecha_apertura DESC
            LIMIT 1
            ",
            params![user_id, branch_id],
            map_cash_session,
        )
        .optional()?;
    session
        .map(|value| calculate_cash_summary(conn, &value))
        .transpose()
}

pub fn open_cash(
    conn: &mut Connection,
    actor: &CashActor,
    input: OpenCashInput,
) -> Result<CashState, AppError> {
    validate_open_cash(&input)?;
    let opening_amount = normalize_money(input.monto_inicial, "El fondo inicial", true)?;
    ensure_actor_matches(actor, &input.usuario_id, &input.sucursal_id)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_user(&tx, &actor.id)?;

    let op_id = input
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(op_id) = op_id {
        let existing: Option<(String, String, f64)> = tx
            .query_row(
                "SELECT usuario_id, sucursal_id, monto_inicial FROM cajas_sesiones WHERE id = ?1",
                [op_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        if let Some((existing_user, existing_branch, existing_monto)) = existing {
            if existing_user == input.usuario_id
                && existing_branch == input.sucursal_id
                && money_to_cents(existing_monto) == money_to_cents(opening_amount)
            {
                let session = load_cash_session(&tx, op_id)?;
                let summary = calculate_cash_summary(&tx, &session)?;
                return Ok(summary);
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para una apertura de caja con datos distintos."
                    .to_string(),
            ));
        }
    }
    let session_id = op_id.map(str::to_string).unwrap_or_else(|| input.id.clone());

    let open_count: i64 = tx.query_row(
        "
        SELECT COUNT(*)
        FROM cajas_sesiones
        WHERE usuario_id = ?1 AND sucursal_id = ?2 AND estado = 'ABIERTA'
        ",
        params![input.usuario_id, input.sucursal_id],
        |row| row.get(0),
    )?;
    if open_count > 0 {
        return Err(AppError::Conflict(
            "Ya existe una caja ABIERTA para este usuario en esta sucursal.".to_string(),
        ));
    }

    tx.execute(
        "
        INSERT INTO cajas_sesiones (
            id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
            fecha_cierre, monto_final_real, monto_esperado, estado,
            sync_uuid, sincronizado, updated_at
        )
        VALUES (
            ?1, ?2, ?3, ?4, ?5, NULL, NULL, ?5, 'ABIERTA',
            ?6, 0, datetime('now')
        )
        ",
        params![
            session_id,
            input.usuario_id,
            input.sucursal_id,
            input.fecha_apertura,
            opening_amount,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "sesión de caja"))?;

    let session = CashSession {
        id: session_id,
        usuario_id: input.usuario_id,
        sucursal_id: input.sucursal_id,
        fecha_apertura: input.fecha_apertura,
        monto_inicial: opening_amount,
        fecha_cierre: None,
        monto_final_real: None,
        monto_esperado: opening_amount,
        estado: "ABIERTA".to_string(),
    };
    let summary = calculate_cash_summary(&tx, &session)?;
    insert_cash_audit(
        &tx,
        &session.id,
        "ABRIR",
        "Se abrió una sesión de caja.",
        actor,
        serde_json::json!({ "monto_inicial": opening_amount }),
    )?;
    tx.commit()?;
    Ok(summary)
}

pub fn register_cash_movement(
    conn: &mut Connection,
    actor: &CashActor,
    input: CashMovementInput,
) -> Result<CashState, AppError> {
    validate_cash_movement(&input)?;
    let amount = normalize_money(input.monto, "El monto del movimiento", false)?;
    let reason = normalize_plain_trim(&input.motivo);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_user(&tx, &actor.id)?;

    let op_id = input
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(op_id) = op_id {
        let existing: Option<(String, String, f64, String)> = tx
            .query_row(
                "SELECT sesion_id, tipo, monto, motivo FROM caja_movimientos WHERE id = ?1",
                [op_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;
        if let Some((existing_sesion, existing_tipo, existing_monto, existing_motivo)) = existing {
            if existing_sesion == input.sesion_id
                && existing_tipo == input.tipo
                && money_to_cents(existing_monto) == money_to_cents(amount)
                && normalize_plain_trim(&existing_motivo) == reason
            {
                let session = load_cash_session(&tx, &existing_sesion)?;
                ensure_actor_matches(actor, &session.usuario_id, &session.sucursal_id)?;
                let summary = calculate_cash_summary(&tx, &session)?;
                return Ok(summary);
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para un movimiento de caja con datos distintos."
                    .to_string(),
            ));
        }
    }
    let movement_id = op_id.unwrap_or(&input.id);

    let session = load_cash_session(&tx, &input.sesion_id)?;
    ensure_open_owned_session(&session, actor)?;

    if input.tipo == "EGRESO" {
        ensure_cash_outflow_fits(&tx, &session, amount, |expected| {
            format!(
                "No puedes registrar un egreso de ${amount:.2} porque el efectivo esperado en caja es ${expected:.2}."
            )
        })?;
    }

    tx.execute(
        "
        INSERT INTO caja_movimientos (
            id, sesion_id, tipo, monto, motivo, afecta_efectivo,
            sync_uuid, sincronizado, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, 0, datetime('now'))
        ",
        params![
            movement_id,
            input.sesion_id,
            input.tipo,
            amount,
            reason,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "movimiento de caja"))?;

    let summary = calculate_cash_summary(&tx, &session)?;
    let affected = tx.execute(
        "
        UPDATE cajas_sesiones
        SET monto_esperado = ?1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?2 AND estado = 'ABIERTA'
        ",
        params![summary.monto_esperado_actual, session.id],
    )?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "La caja cambió de estado antes de confirmar el movimiento. Intenta de nuevo."
                .to_string(),
        ));
    }
    insert_cash_audit(
        &tx,
        &session.id,
        &format!("MOVIMIENTO_{}", input.tipo),
        "Se registró un movimiento manual de caja.",
        actor,
        serde_json::json!({ "monto": amount, "motivo": reason }),
    )?;
    tx.commit()?;
    Ok(summary)
}

pub fn close_cash(
    conn: &mut Connection,
    actor: &CashActor,
    input: CloseCashInput,
) -> Result<CashState, AppError> {
    validate_close_cash(&input)?;
    let final_amount = normalize_money(input.monto_final_real, "El monto final real", true)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_active_user(&tx, &actor.id)?;

    let op_id = input
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(op_id) = op_id {
        let existing: Option<(String, String, String)> = tx
            .query_row(
                "SELECT entidad_id, accion, metadata_json FROM bitacora_auditoria WHERE id = ?1",
                [op_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        if let Some((existing_sesion, existing_action, existing_meta)) = existing {
            let parsed = serde_json::from_str::<serde_json::Value>(&existing_meta).ok();
            let existing_final = parsed
                .as_ref()
                .and_then(|v| v.get("monto_final_real"))
                .and_then(|v| v.as_f64());
            if existing_action == "CERRAR"
                && existing_sesion == input.sesion_id
                && existing_final.is_some_and(|m| money_to_cents(m) == money_to_cents(final_amount))
            {
                let session = load_cash_session(&tx, &existing_sesion)?;
                ensure_actor_matches(actor, &session.usuario_id, &session.sucursal_id)?;
                let summary = calculate_cash_summary(&tx, &session)?;
                return Ok(summary);
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para un cierre de caja con datos distintos."
                    .to_string(),
            ));
        }
    }

    let session = load_cash_session(&tx, &input.sesion_id)?;
    ensure_open_owned_session(&session, actor)?;
    let summary = calculate_cash_summary(&tx, &session)?;
    if summary.monto_esperado_actual > 0.0 && final_amount <= 0.0 {
        return Err(AppError::Validation(
            "No puedes cerrar la caja en $0.00 cuando el monto esperado es mayor a cero."
                .to_string(),
        ));
    }

    let affected = tx
        .execute(
            "
        UPDATE cajas_sesiones
        SET fecha_cierre = ?1,
            monto_final_real = ?2,
            monto_esperado = ?3,
            estado = 'CERRADA',
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?4 AND estado = 'ABIERTA'
        ",
            params![
                input.fecha_cierre,
                final_amount,
                summary.monto_esperado_actual,
                input.sesion_id
            ],
        )
        .map_err(|error| map_write_error(error, "cierre de caja"))?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "La caja ya no está ABIERTA. No se aplicó el cierre.".to_string(),
        ));
    }
    let difference = cents_to_money(
        money_to_cents(final_amount) - money_to_cents(summary.monto_esperado_actual),
    );
    insert_cash_audit_with_id(
        &tx,
        op_id,
        &session.id,
        "CERRAR",
        "Se cerró una sesión de caja.",
        actor,
        serde_json::json!({
            "monto_final_real": final_amount,
            "monto_esperado": summary.monto_esperado_actual,
            "diferencia": difference
        }),
    )?;
    tx.commit()?;

    Ok(CashState {
        sesion: CashSession {
            fecha_cierre: Some(input.fecha_cierre),
            monto_final_real: Some(final_amount),
            monto_esperado: summary.monto_esperado_actual,
            estado: "CERRADA".to_string(),
            ..session
        },
        ..summary
    })
}

pub fn repair_duplicate_open_sessions(conn: &Connection) -> Result<usize, AppError> {
    conn.execute(
        "
        UPDATE cajas_sesiones AS older
        SET estado = 'CERRADA',
            fecha_cierre = COALESCE(fecha_cierre, updated_at, datetime('now')),
            monto_final_real = COALESCE(monto_final_real, monto_esperado, monto_inicial),
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE older.estado = 'ABIERTA'
          AND EXISTS (
            SELECT 1
            FROM cajas_sesiones AS newer
            WHERE newer.usuario_id = older.usuario_id
              AND newer.sucursal_id = older.sucursal_id
              AND newer.estado = 'ABIERTA'
              AND (
                newer.fecha_apertura > older.fecha_apertura
                OR (
                    newer.fecha_apertura = older.fecha_apertura
                    AND newer.id > older.id
                )
              )
          )
        ",
        [],
    )
    .map_err(AppError::from)
}

fn load_cash_session(tx: &Transaction<'_>, session_id: &str) -> Result<CashSession, AppError> {
    tx.query_row(
        "
        SELECT id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
               fecha_cierre, monto_final_real, monto_esperado, estado
        FROM cajas_sesiones
        WHERE id = ?1
        ",
        [session_id],
        map_cash_session,
    )
    .map_err(AppError::from)
}

fn ensure_active_user(tx: &Transaction<'_>, user_id: &str) -> Result<(), AppError> {
    let exists: i64 = tx.query_row(
        "
        SELECT COUNT(*)
        FROM usuarios
        WHERE id = ?1 AND eliminado = 0 AND COALESCE(activo, 1) = 1
        ",
        [user_id],
        |row| row.get(0),
    )?;
    if exists != 1 {
        return Err(AppError::Auth(
            "El usuario no existe o está bloqueado.".to_string(),
        ));
    }
    Ok(())
}

fn ensure_actor_matches(actor: &CashActor, user_id: &str, branch_id: &str) -> Result<(), AppError> {
    if actor.id != user_id || actor.branch_id != branch_id {
        return Err(AppError::Auth(
            "No puedes operar una caja de otro usuario o sucursal.".to_string(),
        ));
    }
    Ok(())
}

fn ensure_open_owned_session(session: &CashSession, actor: &CashActor) -> Result<(), AppError> {
    if session.estado != "ABIERTA" {
        return Err(AppError::Conflict(
            "La caja seleccionada no está ABIERTA.".to_string(),
        ));
    }
    ensure_actor_matches(actor, &session.usuario_id, &session.sucursal_id)
}

fn insert_cash_audit(
    tx: &Transaction<'_>,
    session_id: &str,
    action: &str,
    description: &str,
    actor: &CashActor,
    metadata: serde_json::Value,
) -> Result<(), AppError> {
    insert_cash_audit_with_id(tx, None, session_id, action, description, actor, metadata)
}

fn insert_cash_audit_with_id(
    tx: &Transaction<'_>,
    custom_id: Option<&str>,
    session_id: &str,
    action: &str,
    description: &str,
    actor: &CashActor,
    metadata: serde_json::Value,
) -> Result<(), AppError> {
    let audit_id = custom_id
        .map(str::to_string)
        .unwrap_or_else(generate_uuid_like);
    tx.execute(
        "
        INSERT INTO bitacora_auditoria (
            id, entidad_tipo, entidad_id, accion, descripcion, usuario_id,
            sucursal_id, fecha, metadata_json, sync_uuid, sincronizado,
            updated_at, eliminado
        )
        VALUES (
            ?1, 'CAJA', ?2, ?3, ?4, ?5, ?6, datetime('now'), ?7, ?8,
            0, datetime('now'), 0
        )
        ",
        params![
            audit_id,
            session_id,
            action,
            description,
            actor.id,
            actor.branch_id,
            metadata.to_string(),
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

fn movement_total(
    conn: &Connection,
    session_id: &str,
    movement_type: &str,
) -> Result<f64, AppError> {
    conn.query_row(
        "
        SELECT COALESCE(SUM(monto), 0)
        FROM caja_movimientos
        WHERE sesion_id = ?1
          AND tipo = ?2
          AND COALESCE(afecta_efectivo, 1) = 1
        ",
        params![session_id, movement_type],
        |row| row.get(0),
    )
    .map_err(AppError::from)
}

fn map_cash_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<CashSession> {
    Ok(CashSession {
        id: row.get(0)?,
        usuario_id: row.get(1)?,
        sucursal_id: row.get(2)?,
        fecha_apertura: row.get(3)?,
        monto_inicial: row.get(4)?,
        fecha_cierre: row.get(5)?,
        monto_final_real: row.get(6)?,
        monto_esperado: row.get(7)?,
        estado: row.get(8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_cash_test_schema(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE usuarios (
                id TEXT PRIMARY KEY,
                activo INTEGER NOT NULL DEFAULT 1,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE ventas (
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                metodo_pago TEXT NOT NULL,
                estado TEXT NOT NULL,
                fecha TEXT NOT NULL,
                total REAL NOT NULL
            );
            CREATE TABLE cajas_sesiones (
                id TEXT PRIMARY KEY,
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha_apertura TEXT NOT NULL,
                monto_inicial REAL NOT NULL,
                fecha_cierre TEXT,
                monto_final_real REAL,
                monto_esperado REAL NOT NULL,
                estado TEXT NOT NULL,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE caja_movimientos (
                id TEXT PRIMARY KEY,
                sesion_id TEXT NOT NULL,
                tipo TEXT NOT NULL,
                monto REAL NOT NULL,
                motivo TEXT NOT NULL,
                origen TEXT NOT NULL DEFAULT 'MANUAL',
                afecta_efectivo INTEGER NOT NULL DEFAULT 1,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE bitacora_auditoria (
                id TEXT PRIMARY KEY,
                entidad_tipo TEXT NOT NULL,
                entidad_id TEXT NOT NULL,
                accion TEXT NOT NULL,
                descripcion TEXT NOT NULL,
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha TEXT NOT NULL,
                metadata_json TEXT,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO usuarios (id, activo, eliminado) VALUES ('USR-1', 1, 0);
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn test_actor() -> CashActor {
        CashActor {
            id: "USR-1".to_string(),
            branch_id: "SUC-1".to_string(),
        }
    }

    fn open_test_cash(conn: &mut Connection, amount: f64) -> Result<CashState, String> {
        open_cash(
            conn,
            &test_actor(),
            OpenCashInput {
                id: "CAJA-1".to_string(),
                usuario_id: "USR-1".to_string(),
                sucursal_id: "SUC-1".to_string(),
                fecha_apertura: "2026-06-14T09:00:00".to_string(),
                monto_inicial: amount,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())
    }

    #[test]
    fn expected_amount_is_calculated_in_cents() {
        assert_eq!(expected_cash_amount(100.10, 20.20, 0.10, 0.30), 120.10);
    }

    #[test]
    fn invalid_cash_inputs_are_rejected() {
        let movement = CashMovementInput {
            id: "MOV-1".to_string(),
            sesion_id: "CAJA-1".to_string(),
            tipo: "AJUSTE".to_string(),
            monto: 10.0,
            motivo: "Prueba".to_string(),
            operacion_id: None,
        };
        assert!(validate_cash_movement(&movement).is_err());
    }

    #[test]
    fn summary_counts_cancelled_cash_sales_and_ignores_non_cash_movements() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE ventas (
                usuario_id TEXT,
                sucursal_id TEXT,
                metodo_pago TEXT,
                estado TEXT,
                fecha TEXT,
                total REAL
            );
            CREATE TABLE caja_movimientos (
                sesion_id TEXT,
                tipo TEXT,
                monto REAL,
                afecta_efectivo INTEGER,
                origen TEXT
            );
            INSERT INTO ventas VALUES
                ('USR-1', 'SUC-1', 'EFECTIVO', 'COMPLETADA', '2026-06-14T10:00:00', 50.25),
                ('USR-1', 'SUC-1', 'TARJETA', 'COMPLETADA', '2026-06-14T10:01:00', 100),
                ('USR-1', 'SUC-1', 'EFECTIVO', 'CANCELADA', '2026-06-14T10:02:00', 200);
            INSERT INTO caja_movimientos VALUES
                ('CAJA-1', 'INGRESO', 10.10, 1, 'MANUAL'),
                ('CAJA-1', 'EGRESO', 5.05, 1, 'MANUAL'),
                ('CAJA-1', 'EGRESO', 30, 0, 'MANUAL');
            ",
        )
        .map_err(|error| error.to_string())?;
        let session = CashSession {
            id: "CAJA-1".to_string(),
            usuario_id: "USR-1".to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha_apertura: "2026-06-14T09:00:00".to_string(),
            monto_inicial: 100.0,
            fecha_cierre: None,
            monto_final_real: None,
            monto_esperado: 0.0,
            estado: "ABIERTA".to_string(),
        };
        let summary = calculate_cash_summary(&conn, &session).map_err(|error| error.to_string())?;
        // Regla D-1: la venta en efectivo CANCELADA (200) sigue contando en su turno.
        assert_eq!(summary.ventas_efectivo, 250.25);
        assert_eq!(summary.ingresos, 10.10);
        assert_eq!(summary.egresos, 5.05);
        assert_eq!(summary.monto_esperado_actual, 355.30);
        Ok(())
    }

    #[test]
    fn duplicate_open_sessions_keep_only_the_newest() -> Result<(), String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE cajas_sesiones (
                id TEXT PRIMARY KEY,
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha_apertura TEXT NOT NULL,
                fecha_cierre TEXT,
                monto_inicial REAL NOT NULL,
                monto_final_real REAL,
                monto_esperado REAL NOT NULL,
                estado TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT
            );
            INSERT INTO cajas_sesiones VALUES
                ('CAJA-1', 'USR-1', 'SUC-1', '2026-06-14T08:00:00', NULL, 100, NULL, 120, 'ABIERTA', 1, '2026-06-14T08:00:00'),
                ('CAJA-2', 'USR-1', 'SUC-1', '2026-06-14T09:00:00', NULL, 200, NULL, 250, 'ABIERTA', 1, '2026-06-14T09:00:00');
            ",
        )
        .map_err(|error| error.to_string())?;

        let repaired = repair_duplicate_open_sessions(&conn).map_err(|error| error.to_string())?;
        assert_eq!(repaired, 1);
        let open_id: String = conn
            .query_row(
                "SELECT id FROM cajas_sesiones WHERE estado = 'ABIERTA'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(open_id, "CAJA-2");
        let closed_amount: f64 = conn
            .query_row(
                "SELECT monto_final_real FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(closed_amount, 120.0);
        Ok(())
    }

    #[test]
    fn complete_cash_lifecycle_is_atomic_and_audited() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_cash_test_schema(&conn)?;

        let opened = open_test_cash(&mut conn, 100.0)?;
        assert_eq!(opened.monto_esperado_actual, 100.0);

        let after_income = register_cash_movement(
            &mut conn,
            &test_actor(),
            CashMovementInput {
                id: "MOV-INGRESO".to_string(),
                sesion_id: "CAJA-1".to_string(),
                tipo: "INGRESO".to_string(),
                monto: 20.0,
                motivo: "Fondo adicional".to_string(),
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(after_income.monto_esperado_actual, 120.0);

        let after_expense = register_cash_movement(
            &mut conn,
            &test_actor(),
            CashMovementInput {
                id: "MOV-EGRESO".to_string(),
                sesion_id: "CAJA-1".to_string(),
                tipo: "EGRESO".to_string(),
                monto: 5.0,
                motivo: "Gasto operativo".to_string(),
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(after_expense.monto_esperado_actual, 115.0);

        let closed = close_cash(
            &mut conn,
            &test_actor(),
            CloseCashInput {
                sesion_id: "CAJA-1".to_string(),
                fecha_cierre: "2026-06-14T18:00:00".to_string(),
                monto_final_real: 115.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(closed.sesion.estado, "CERRADA");
        assert_eq!(closed.sesion.monto_final_real, Some(115.0));

        let pending_sessions: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cajas_sesiones WHERE sincronizado = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let pending_movements: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM caja_movimientos WHERE sincronizado = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let audit_entries: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;

        assert_eq!(pending_sessions, 1);
        assert_eq!(pending_movements, 2);
        assert_eq!(audit_entries, 4);
        Ok(())
    }

    #[test]
    fn rejected_expense_does_not_leave_partial_writes() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_cash_test_schema(&conn)?;
        open_test_cash(&mut conn, 10.0)?;

        let result = register_cash_movement(
            &mut conn,
            &test_actor(),
            CashMovementInput {
                id: "MOV-INVALIDO".to_string(),
                sesion_id: "CAJA-1".to_string(),
                tipo: "EGRESO".to_string(),
                monto: 10.01,
                motivo: "Debe rechazarse".to_string(),
                operacion_id: None,
            },
        );
        assert!(result.is_err());

        let movement_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM caja_movimientos", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        let expected_amount: f64 = conn
            .query_row(
                "SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let audit_entries: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;

        assert_eq!(movement_count, 0);
        assert_eq!(expected_amount, 10.0);
        assert_eq!(audit_entries, 1);
        Ok(())
    }
}
