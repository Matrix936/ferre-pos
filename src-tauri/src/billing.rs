use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::money::{canonical_money, cents_to_money, try_money_to_cents, round_money, sum_money_cents};
use crate::{iva_rate_from_porcentaje, normalize_iva_porcentaje, DEFAULT_IVA_PORCENTAJE};
use crate::validation::{
    normalize_upper_trim,
    validate_codigo_postal_sat, validate_regimen_fiscal_sat, validate_rfc_sat,
};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Invoice {
    pub id: String,
    pub venta_id: String,
    pub uuid: Option<String>,
    pub rfc_receptor: String,
    pub monto_total: f64,
    pub estado: String,
    pub fecha_emision: String,
    pub pdf_path: Option<String>,
    pub xml_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoicePage {
    pub rows: Vec<Invoice>,
    pub total: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CfdiIssuer {
    pub rfc: String,
    pub nombre: String,
    pub regimen_fiscal: String,
    pub lugar_expedicion: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CfdiReceiver {
    pub cliente_id: String,
    pub rfc: String,
    pub nombre: String,
    pub regimen_fiscal: String,
    pub domicilio_fiscal_receptor: String,
    pub uso_cfdi: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CfdiTaxTransfer {
    pub base: f64,
    pub impuesto: String,
    pub tipo_factor: String,
    pub tasa_o_cuota: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub importe: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CfdiConcept {
    pub producto_id: String,
    pub clave_prod_serv: String,
    pub no_identificacion: String,
    pub cantidad: f64,
    pub clave_unidad: String,
    pub unidad: String,
    pub descripcion: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub valor_unitario: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub importe: f64,
    pub objeto_imp: String,
    pub impuestos: Vec<CfdiTaxTransfer>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InvoicePayload {
    pub version: String,
    pub serie: String,
    pub folio: String,
    pub fecha: String,
    pub moneda: String,
    pub tipo_de_comprobante: String,
    pub exportacion: String,
    pub metodo_pago: String,
    pub forma_pago: String,
    pub subtotal: f64,
    pub total_impuestos_trasladados: f64,
    pub total: f64,
    pub emisor: CfdiIssuer,
    pub receptor: CfdiReceiver,
    pub conceptos: Vec<CfdiConcept>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInvoiceStatusInput {
    pub factura_id: String,
    pub uuid: String,
    pub pdf_path: Option<String>,
    pub xml_path: Option<String>,
}

fn default_captura_costo_base() -> String {
    "CON_IVA".to_string()
}

fn default_acredita_iva() -> bool {
    true
}

fn default_password_min_admin() -> i64 {
    8
}

fn default_password_requiere_letra_numero_admin() -> bool {
    true
}

fn default_password_min_usuario() -> i64 {
    6
}

fn default_color_acento() -> String {
    crate::validation::DEFAULT_ACCENT_COLOR.to_string()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CompanyFiscalConfig {
    pub rfc: String,
    pub razon_social: String,
    pub regimen_fiscal: String,
    pub registro_patronal: Option<String>,
    #[serde(default = "default_captura_costo_base")]
    pub captura_costo_base: String,
    #[serde(default = "default_acredita_iva")]
    pub acredita_iva: bool,
    #[serde(default = "default_password_min_admin")]
    pub password_min_admin: i64,
    #[serde(default = "default_password_requiere_letra_numero_admin")]
    pub password_requiere_letra_numero_admin: bool,
    #[serde(default = "default_password_min_usuario")]
    pub password_min_usuario: i64,
    #[serde(default = "default_color_acento")]
    pub color_acento: String,
    pub actualizado_at: String,
}

pub fn normalize_company_config(
    input: CompanyFiscalConfig,
) -> Result<CompanyFiscalConfig, AppError> {
    let captura_raw = input.captura_costo_base.trim().to_uppercase();
    let captura_costo_base = if captura_raw.is_empty() {
        default_captura_costo_base()
    } else {
        captura_raw
    };
    let color_acento = crate::validation::validate_accent_color(&input.color_acento)?;
    let normalized = CompanyFiscalConfig {
        rfc: normalize_upper_trim(&input.rfc),
        razon_social: input.razon_social.trim().to_string(),
        regimen_fiscal: input.regimen_fiscal.trim().to_string(),
        registro_patronal: input
            .registro_patronal
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string),
        captura_costo_base,
        acredita_iva: input.acredita_iva,
        password_min_admin: input.password_min_admin,
        password_requiere_letra_numero_admin: input.password_requiere_letra_numero_admin,
        password_min_usuario: input.password_min_usuario,
        color_acento,
        actualizado_at: String::new(),
    };
    validate_company_config(&normalized)?;
    Ok(normalized)
}

pub fn validate_company_config(input: &CompanyFiscalConfig) -> Result<(), AppError> {
    if input.rfc.is_empty() || input.razon_social.is_empty() || input.regimen_fiscal.is_empty() {
        return Err(AppError::Validation(
            "RFC, razón social y régimen fiscal son obligatorios.".to_string(),
        ));
    }
    validate_rfc_sat(&input.rfc)?;
    validate_regimen_fiscal_sat(&input.regimen_fiscal)?;
    if input.captura_costo_base != "CON_IVA" && input.captura_costo_base != "SIN_IVA" {
        return Err(AppError::Validation(
            "La base de captura de costos en compras debe ser CON_IVA o SIN_IVA.".to_string(),
        ));
    }
    crate::validation::validate_password_policy_config(&crate::validation::PasswordPolicyConfig {
        min_admin: input.password_min_admin,
        requiere_letra_numero_admin: input.password_requiere_letra_numero_admin,
        min_usuario: input.password_min_usuario,
    })?;
    crate::validation::validate_accent_color(&input.color_acento)?;
    Ok(())
}

pub fn validate_concept_keys(
    product_service_key: &str,
    unit_key: &str,
    description: &str,
) -> Result<(), AppError> {
    let product_service_key = product_service_key.trim();
    let unit_key = unit_key.trim();
    if product_service_key.len() != 8
        || !product_service_key
            .chars()
            .all(|value| value.is_ascii_digit())
    {
        return Err(AppError::Validation(format!(
            "El producto '{description}' debe tener Clave Producto/Servicio SAT de 8 dígitos."
        )));
    }
    if unit_key.len() != 3 {
        return Err(AppError::Validation(format!(
            "El producto '{description}' debe tener Clave Unidad SAT de exactamente 3 caracteres."
        )));
    }
    Ok(())
}

pub fn cfdi_payment_form(payment_method: &str) -> String {
    match payment_method {
        "EFECTIVO" => "01",
        "TRANSFERENCIA" => "03",
        "TARJETA" => "04",
        "CREDITO" => "99",
        _ => "99",
    }
    .to_string()
}

pub fn cfdi_payment_method(payment_method: &str) -> String {
    if payment_method == "CREDITO" {
        "PPD".to_string()
    } else {
        "PUE".to_string()
    }
}

pub fn get_company_config(conn: &Connection) -> Result<Option<CompanyFiscalConfig>, AppError> {
    conn.query_row(
        "
        SELECT
            rfc,
            razon_social,
            regimen_fiscal,
            registro_patronal,
            COALESCE(NULLIF(TRIM(captura_costo_base), ''), 'CON_IVA'),
            COALESCE(acredita_iva, 1),
            COALESCE(password_min_admin, 8),
            COALESCE(password_requiere_letra_numero_admin, 1),
            COALESCE(password_min_usuario, 6),
            COALESCE(NULLIF(TRIM(color_acento), ''), '#0097B2'),
            actualizado_at
        FROM empresa_config_fiscal
        WHERE id = 1
        ",
        [],
        map_company_config,
    )
    .optional()
    .map_err(AppError::from)
}

pub fn company_password_policy(
    conn: &Connection,
) -> Result<crate::validation::PasswordPolicyConfig, AppError> {
    match conn
        .query_row(
            "SELECT COALESCE(password_min_admin, 8), COALESCE(password_requiere_letra_numero_admin, 1), COALESCE(password_min_usuario, 6) FROM empresa_config_fiscal WHERE id = 1",
            [],
            |row| {
                let min_admin: i64 = row.get(0)?;
                let requiere: bool = row.get::<_, i64>(1)? != 0;
                let min_usuario: i64 = row.get(2)?;
                Ok(crate::validation::PasswordPolicyConfig {
                    min_admin: min_admin.max(if requiere { 8 } else { 6 }),
                    requiere_letra_numero_admin: requiere,
                    min_usuario: min_usuario.max(6),
                })
            },
        )
        .optional()
    {
        Ok(val) => Ok(val.unwrap_or_default()),
        Err(err) => {
            let msg = err.to_string();
            if msg.contains("no such table") || msg.contains("no such column") {
                Ok(crate::validation::PasswordPolicyConfig::default())
            } else {
                Err(AppError::from(err))
            }
        }
    }
}

pub fn company_acredita_iva(conn: &Connection) -> Result<bool, AppError> {
    match conn
        .query_row(
            "SELECT COALESCE(acredita_iva, 1) FROM empresa_config_fiscal WHERE id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
    {
        Ok(val) => Ok(val.unwrap_or(1) != 0),
        Err(rusqlite::Error::SqliteFailure(_, Some(ref msg)))
            if msg.contains("no such table") || msg.contains("no such column") =>
        {
            Ok(true)
        }
        Err(err) => Err(AppError::from(err)),
    }
}

pub fn company_captura_costo_base(conn: &Connection) -> Result<String, AppError> {
    match conn
        .query_row(
            "SELECT COALESCE(NULLIF(TRIM(captura_costo_base), ''), 'CON_IVA') FROM empresa_config_fiscal WHERE id = 1",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
    {
        Ok(val) => Ok(match val.as_deref().map(str::trim) {
            Some(v) if v.eq_ignore_ascii_case("SIN_IVA") => "SIN_IVA".to_string(),
            _ => "CON_IVA".to_string(),
        }),
        Err(rusqlite::Error::SqliteFailure(_, Some(ref msg)))
            if msg.contains("no such table") || msg.contains("no such column") =>
        {
            Ok("CON_IVA".to_string())
        }
        Err(err) => Err(AppError::from(err)),
    }
}

pub fn branch_iva_porcentaje_or_default(conn: &Connection, sucursal_id: Option<&str>) -> f64 {
    let result = if let Some(sid) = sucursal_id {
        conn.query_row(
            "SELECT COALESCE(iva_porcentaje, ?2) FROM configuracion_general WHERE sucursal_id = ?1",
            params![sid, DEFAULT_IVA_PORCENTAJE],
            |row| row.get::<_, f64>(0),
        )
        .optional()
    } else {
        conn.query_row(
            "SELECT COALESCE(AVG(COALESCE(iva_porcentaje, ?1)), ?1) FROM configuracion_general",
            params![DEFAULT_IVA_PORCENTAJE],
            |row| row.get::<_, f64>(0),
        )
        .optional()
    };
    match result {
        Ok(Some(v)) if v.is_finite() => normalize_iva_porcentaje(v),
        _ => DEFAULT_IVA_PORCENTAJE,
    }
}

pub fn save_company_config(
    conn: &Connection,
    config: &CompanyFiscalConfig,
) -> Result<CompanyFiscalConfig, AppError> {
    conn.execute(
        "
        INSERT INTO empresa_config_fiscal (
            id, rfc, razon_social, regimen_fiscal, registro_patronal,
            captura_costo_base, acredita_iva,
            password_min_admin, password_requiere_letra_numero_admin, password_min_usuario,
            color_acento, actualizado_at
        ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            rfc = excluded.rfc,
            razon_social = excluded.razon_social,
            regimen_fiscal = excluded.regimen_fiscal,
            registro_patronal = excluded.registro_patronal,
            captura_costo_base = excluded.captura_costo_base,
            acredita_iva = excluded.acredita_iva,
            password_min_admin = excluded.password_min_admin,
            password_requiere_letra_numero_admin = excluded.password_requiere_letra_numero_admin,
            password_min_usuario = excluded.password_min_usuario,
            color_acento = excluded.color_acento,
            actualizado_at = datetime('now')
        ",
        params![
            config.rfc,
            config.razon_social,
            config.regimen_fiscal,
            config.registro_patronal,
            config.captura_costo_base,
            if config.acredita_iva { 1 } else { 0 },
            config.password_min_admin,
            if config.password_requiere_letra_numero_admin { 1 } else { 0 },
            config.password_min_usuario,
            config.color_acento,
        ],
    )
    .map_err(|error| map_write_error(error, "configuración fiscal de empresa"))?;
    get_company_config(conn)?.ok_or_else(|| {
        AppError::Db("No se pudo volver a leer la configuración fiscal guardada.".to_string())
    })
}

pub fn save_company_accent_color(conn: &Connection, raw_color: &str) -> Result<String, AppError> {
    let normalized = crate::validation::validate_accent_color(raw_color)?;
    conn.execute(
        "
        INSERT INTO empresa_config_fiscal (
            id, rfc, razon_social, regimen_fiscal, color_acento, actualizado_at
        ) VALUES (1, '', '', '', ?1, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            color_acento = excluded.color_acento,
            actualizado_at = datetime('now')
        ",
        params![normalized],
    )
    .map_err(|error| map_write_error(error, "color de acento de empresa"))?;
    Ok(normalized)
}

pub fn build_invoice_payload(
    conn: &mut Connection,
    sale_id: &str,
    branch_scope: Option<&str>,
) -> Result<InvoicePayload, AppError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let sale: Option<(String, String, String, Option<String>, String, f64)> = tx
        .query_row(
            "
            SELECT fecha, metodo_pago, estado, cliente_id, sucursal_id, total
            FROM ventas
            WHERE id = ?1
            ",
            [sale_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .optional()?;
    let (sale_date, payment_method, sale_status, client_id, branch_id, paid_total) = sale
        .ok_or_else(|| {
            AppError::Validation("No se encontró la venta que se desea facturar.".to_string())
        })?;
    ensure_branch_scope(branch_scope, &branch_id)?;
    if sale_status != "COMPLETADA" {
        return Err(AppError::Validation(
            "Solo se pueden facturar ventas COMPLETADAS.".to_string(),
        ));
    }

    let existing_status: Option<String> = tx
        .query_row(
            "SELECT estado FROM facturas_emitidas WHERE venta_id = ?1 ORDER BY fecha_emision DESC LIMIT 1",
            [sale_id],
            |row| row.get(0),
        )
        .optional()?;
    if matches!(existing_status.as_deref(), Some("TIMBRADA")) {
        return Err(AppError::Conflict(
            "Esta venta ya tiene una factura TIMBRADA.".to_string(),
        ));
    }

    let company = get_company_config(&tx)?.ok_or_else(|| {
        AppError::Validation(
            "Configura los datos fiscales de la empresa emisora antes de facturar.".to_string(),
        )
    })?;
    validate_company_config(&company)?;

    let expedition_place: Option<String> = tx
        .query_row(
            "SELECT codigo_postal FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&branch_id],
            |row| row.get(0),
        )
        .optional()?;
    let expedition_place = expedition_place
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            AppError::Validation(
                "La sucursal de la venta no tiene código postal para LugarExpedicion.".to_string(),
            )
        })?;
    validate_codigo_postal_sat(&expedition_place)?;

    let client_id = client_id.ok_or_else(|| {
        AppError::Validation(
            "La venta no tiene cliente asociado. Asigna cliente antes de generar CFDI.".to_string(),
        )
    })?;
    let receiver = tx
        .query_row(
            "
            SELECT cliente_id, rfc, razon_social, regimen_fiscal, codigo_postal
            FROM clientes_datos_fiscales
            WHERE cliente_id = ?1
            ",
            [&client_id],
            |row| {
                Ok(CfdiReceiver {
                    cliente_id: row.get(0)?,
                    rfc: row.get(1)?,
                    nombre: row.get(2)?,
                    regimen_fiscal: row.get(3)?,
                    domicilio_fiscal_receptor: row.get(4)?,
                    uso_cfdi: "G03".to_string(),
                })
            },
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Validation("El cliente no tiene datos fiscales registrados.".to_string())
        })?;
    validate_rfc_sat(&normalize_upper_trim(&receiver.rfc))?;
    validate_regimen_fiscal_sat(receiver.regimen_fiscal.trim())?;
    validate_codigo_postal_sat(receiver.domicilio_fiscal_receptor.trim())?;

    let iva_porcentaje: f64 = tx
        .query_row(
            "SELECT COALESCE(iva_porcentaje, ?2) FROM configuracion_general WHERE sucursal_id = ?1",
            params![branch_id, DEFAULT_IVA_PORCENTAJE],
            |row| row.get(0),
        )
        .optional()?
        .map(normalize_iva_porcentaje)
        .unwrap_or(DEFAULT_IVA_PORCENTAJE);
    let iva_rate = iva_rate_from_porcentaje(iva_porcentaje);
    let iva_factor = 1.0 + iva_rate;
    let tasa_o_cuota = format!("{iva_rate:.6}");

    let concepts = {
        let mut stmt = tx.prepare(
            "
            SELECT dv.producto_id, p.clave_producto, p.descripcion, COALESCE(u.nombre, ''),
                   p.sat_clave_prod_serv, p.sat_clave_unidad, dv.cantidad,
                   dv.precio_venta_pactado
            FROM detalle_ventas dv
            INNER JOIN productos p ON p.id = dv.producto_id
            LEFT JOIN unidades u ON u.id = p.unidad_id
            WHERE dv.venta_id = ?1
            ORDER BY p.descripcion
            ",
        )?;
        let rows = stmt.query_map([sale_id], |row| {
            let quantity: f64 = row.get(6)?;
            let net_unit_price: f64 = row.get(7)?;
            let unit_value = round_money(net_unit_price / iva_factor);
            let amount = round_money(quantity * unit_value);
            let line_total = round_money(quantity * net_unit_price);
            Ok(CfdiConcept {
                producto_id: row.get(0)?,
                no_identificacion: row.get(1)?,
                descripcion: row.get(2)?,
                unidad: row.get(3)?,
                clave_prod_serv: row.get(4)?,
                clave_unidad: row.get(5)?,
                cantidad: quantity,
                valor_unitario: unit_value,
                importe: amount,
                objeto_imp: "02".to_string(),
                impuestos: vec![CfdiTaxTransfer {
                    base: amount,
                    impuesto: "002".to_string(),
                    tipo_factor: "Tasa".to_string(),
                    tasa_o_cuota: tasa_o_cuota.clone(),
                    importe: round_money(line_total - amount),
                }],
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    if concepts.is_empty() {
        return Err(AppError::Validation(
            "La venta no tiene conceptos para facturar.".to_string(),
        ));
    }
    for concept in &concepts {
        validate_concept_keys(
            &concept.clave_prod_serv,
            &concept.clave_unidad,
            &concept.descripcion,
        )?;
    }

    let subtotal = sum_money_cents(concepts.iter().map(|concept| concept.importe));
    let transferred_taxes = sum_money_cents(
        concepts
            .iter()
            .flat_map(|concept| concept.impuestos.iter())
            .map(|tax| tax.importe),
    );
    let calculated_total_cents = try_money_to_cents(subtotal)?
        .checked_add(try_money_to_cents(transferred_taxes)?)
        .ok_or_else(|| {
            AppError::Validation(
                "El total fiscal de la factura excede el rango monetario permitido.".to_string(),
            )
        })?;
    let (total, paid_total_cents) = canonical_money(paid_total)?;
    if calculated_total_cents != paid_total_cents {
        return Err(AppError::Conflict(format!(
            "La venta tiene una inconsistencia fiscal: los conceptos suman ${:.2}, pero caja registró ${:.2}.",
            cents_to_money(calculated_total_cents),
            cents_to_money(paid_total_cents)
        )));
    }
    let payload = InvoicePayload {
        version: "4.0".to_string(),
        serie: "POS".to_string(),
        folio: sale_id.to_string(),
        fecha: sale_date.clone(),
        moneda: "MXN".to_string(),
        tipo_de_comprobante: "I".to_string(),
        exportacion: "01".to_string(),
        metodo_pago: cfdi_payment_method(&payment_method),
        forma_pago: cfdi_payment_form(&payment_method),
        subtotal,
        total_impuestos_trasladados: transferred_taxes,
        total,
        emisor: CfdiIssuer {
            rfc: company.rfc,
            nombre: company.razon_social,
            regimen_fiscal: company.regimen_fiscal,
            lugar_expedicion: expedition_place,
        },
        receptor: receiver,
        conceptos: concepts,
    };

    tx.execute(
        "
        INSERT OR IGNORE INTO facturas_emitidas (
            id, venta_id, uuid, rfc_receptor, monto_total, estado, fecha_emision,
            pdf_path, xml_path, sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, NULL, ?3, ?4, 'PENDIENTE', ?5, NULL, NULL, ?6, 0, datetime('now'))
        ",
        params![
            format!("FAC-{sale_id}"),
            sale_id,
            payload.receptor.rfc,
            total,
            sale_date,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "factura"))?;
    tx.commit()?;
    Ok(payload)
}

pub fn mark_invoice_stamped(
    conn: &mut Connection,
    branch_scope: Option<&str>,
    invoice_id: &str,
    uuid: &str,
    pdf_path: Option<&str>,
    xml_path: Option<&str>,
) -> Result<(), AppError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let invoice: Option<(String, String)> = tx
        .query_row(
            "
            SELECT v.sucursal_id, v.estado
            FROM facturas_emitidas fe
            INNER JOIN ventas v ON v.id = fe.venta_id
            WHERE fe.id = ?1
            ",
            [invoice_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let (branch_id, sale_status) = invoice
        .ok_or_else(|| AppError::Validation("No se encontró la factura indicada.".to_string()))?;
    ensure_branch_scope(branch_scope, &branch_id)?;
    if sale_status != "COMPLETADA" {
        return Err(AppError::Validation(
            "No se puede timbrar una factura cuya venta ya fue cancelada.".to_string(),
        ));
    }

    let uuid_exists: i64 = tx.query_row(
        "SELECT COUNT(*) FROM facturas_emitidas WHERE uuid = ?1 AND id <> ?2",
        params![uuid, invoice_id],
        |row| row.get(0),
    )?;
    if uuid_exists > 0 {
        return Err(AppError::Conflict(
            "El UUID indicado ya está asignado a otra factura.".to_string(),
        ));
    }

    let affected = tx
        .execute(
            "
            UPDATE facturas_emitidas
            SET estado = 'TIMBRADA',
                uuid = ?2,
                pdf_path = ?3,
                xml_path = ?4,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?1
              AND estado = 'PENDIENTE'
            ",
            params![invoice_id, uuid, pdf_path, xml_path],
        )
        .map_err(|error| map_write_error(error, "factura"))?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "No se encontró una factura PENDIENTE para timbrar.".to_string(),
        ));
    }
    tx.commit()?;
    Ok(())
}

fn ensure_branch_scope(branch_scope: Option<&str>, actual_branch: &str) -> Result<(), AppError> {
    if branch_scope.is_some_and(|allowed| allowed != actual_branch) {
        return Err(AppError::Auth(
            "No tienes permisos para operar datos de otra sucursal.".to_string(),
        ));
    }
    Ok(())
}

pub fn list_invoices(conn: &Connection, branch_id: Option<&str>) -> Result<Vec<Invoice>, AppError> {
    let mut sql = invoice_select();
    let mut values = Vec::new();
    if let Some(branch_id) = branch_id {
        sql.push_str(" WHERE v.sucursal_id = ?1");
        values.push(branch_id.to_string());
    }
    sql.push_str(" ORDER BY fe.fecha_emision DESC");
    query_invoices(conn, &sql, &values)
}

pub fn list_invoices_page(
    conn: &Connection,
    branch_id: Option<&str>,
    page: i64,
    page_size: i64,
) -> Result<InvoicePage, AppError> {
    let offset = page * page_size;
    let mut where_sql = String::new();
    let mut values = Vec::new();
    if let Some(branch_id) = branch_id {
        where_sql.push_str(" WHERE v.sucursal_id = ?");
        values.push(branch_id.to_string());
    }
    let count_sql = format!(
        "SELECT COUNT(*) FROM facturas_emitidas fe INNER JOIN ventas v ON v.id = fe.venta_id {where_sql}"
    );
    let total = conn.query_row(&count_sql, params_from_iter(values.iter()), |row| {
        row.get(0)
    })?;

    let mut select_values = values;
    select_values.push(page_size.to_string());
    select_values.push(offset.to_string());
    let sql = format!(
        "{} {where_sql} ORDER BY fe.fecha_emision DESC LIMIT ? OFFSET ?",
        invoice_select()
    );
    Ok(InvoicePage {
        rows: query_invoices(conn, &sql, &select_values)?,
        total,
    })
}

pub fn list_invoices_by_sales(
    conn: &Connection,
    branch_id: Option<&str>,
    sale_ids: &[String],
) -> Result<Vec<Invoice>, AppError> {
    if sale_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = std::iter::repeat("?")
        .take(sale_ids.len())
        .collect::<Vec<_>>()
        .join(",");
    let mut sql = format!("{} WHERE fe.venta_id IN ({placeholders})", invoice_select());
    let mut values = sale_ids.to_vec();
    if let Some(branch_id) = branch_id {
        sql.push_str(" AND v.sucursal_id = ?");
        values.push(branch_id.to_string());
    }
    sql.push_str(" ORDER BY fe.fecha_emision DESC");
    query_invoices(conn, &sql, &values)
}

fn invoice_select() -> String {
    "
    SELECT fe.id, fe.venta_id, fe.uuid, fe.rfc_receptor, fe.monto_total, fe.estado,
           fe.fecha_emision, fe.pdf_path, fe.xml_path
    FROM facturas_emitidas fe
    INNER JOIN ventas v ON v.id = fe.venta_id
    "
    .to_string()
}

fn query_invoices(
    conn: &Connection,
    sql: &str,
    values: &[String],
) -> Result<Vec<Invoice>, AppError> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params_from_iter(values.iter()), map_invoice)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(AppError::from)
}

fn map_invoice(row: &Row<'_>) -> rusqlite::Result<Invoice> {
    Ok(Invoice {
        id: row.get(0)?,
        venta_id: row.get(1)?,
        uuid: row.get(2)?,
        rfc_receptor: row.get(3)?,
        monto_total: row.get(4)?,
        estado: row.get(5)?,
        fecha_emision: row.get(6)?,
        pdf_path: row.get(7)?,
        xml_path: row.get(8)?,
    })
}

fn map_company_config(row: &Row<'_>) -> rusqlite::Result<CompanyFiscalConfig> {
    Ok(CompanyFiscalConfig {
        rfc: row.get(0)?,
        razon_social: row.get(1)?,
        regimen_fiscal: row.get(2)?,
        registro_patronal: row.get(3)?,
        captura_costo_base: row.get(4)?,
        acredita_iva: row.get::<_, i64>(5)? != 0,
        password_min_admin: row.get(6)?,
        password_requiere_letra_numero_admin: row.get::<_, i64>(7)? != 0,
        password_min_usuario: row.get(8)?,
        color_acento: row.get(9)?,
        actualizado_at: row.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credit_uses_ppd_and_form_99() {
        assert_eq!(cfdi_payment_method("CREDITO"), "PPD");
        assert_eq!(cfdi_payment_form("CREDITO"), "99");
    }

    #[test]
    fn cash_and_card_use_pue_with_real_form() {
        assert_eq!(cfdi_payment_method("EFECTIVO"), "PUE");
        assert_eq!(cfdi_payment_form("EFECTIVO"), "01");
        assert_eq!(cfdi_payment_form("TARJETA"), "04");
        assert_eq!(cfdi_payment_form("TRANSFERENCIA"), "03");
    }

    #[test]
    fn sat_concept_keys_are_strict() {
        assert!(validate_concept_keys("27111700", "H87", "Martillo").is_ok());
        assert!(validate_concept_keys("2711170", "H87", "Martillo").is_err());
        assert!(validate_concept_keys("27111700", "PZA1", "Martillo").is_err());
    }

    #[test]
    fn branch_scope_rejects_cross_branch_operations() {
        assert!(ensure_branch_scope(None, "S2").is_ok());
        assert!(ensure_branch_scope(Some("S1"), "S1").is_ok());
        assert!(ensure_branch_scope(Some("S1"), "S2").is_err());
    }

    #[test]
    fn company_config_is_normalized_before_persistence() -> Result<(), AppError> {
        let normalized = normalize_company_config(CompanyFiscalConfig {
            rfc: "  abc010101abc  ".to_string(),
            razon_social: "  Ferretería Demo  ".to_string(),
            regimen_fiscal: " 601 ".to_string(),
            registro_patronal: Some("   ".to_string()),
            captura_costo_base: "CON_IVA".to_string(),
            acredita_iva: true,
            password_min_admin: 8,
            password_requiere_letra_numero_admin: true,
            password_min_usuario: 6,
            color_acento: " #0097b2 ".to_string(),
            actualizado_at: "fecha manipulada".to_string(),
        })?;

        assert_eq!(normalized.rfc, "ABC010101ABC");
        assert_eq!(normalized.razon_social, "Ferretería Demo");
        assert_eq!(normalized.regimen_fiscal, "601");
        assert_eq!(normalized.registro_patronal, None);
        assert_eq!(normalized.color_acento, "#0097B2");
        assert!(normalized.actualizado_at.is_empty());
        Ok(())
    }
}
