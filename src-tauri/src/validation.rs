use crate::errors::AppError;

pub(crate) fn normalize_upper_trim(value: &str) -> String {
    value.trim().to_uppercase()
}

pub(crate) fn normalize_title_trim(value: &str) -> String {
    normalize_spaces(value).to_uppercase()
}

pub(crate) fn normalize_spaces(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn normalize_email_trim(value: &str) -> String {
    value.trim().to_lowercase()
}

pub(crate) fn build_full_name(
    nombres: &str,
    apellido_paterno: &str,
    apellido_materno: &str,
) -> String {
    [
        nombres.trim(),
        apellido_paterno.trim(),
        apellido_materno.trim(),
    ]
    .into_iter()
    .filter(|value| !value.is_empty())
    .collect::<Vec<_>>()
    .join(" ")
}

pub(crate) fn is_valid_role(role: &str) -> bool {
    matches!(role, "SUPERADMIN" | "ADMIN" | "USUARIO")
}

pub(crate) fn is_bcrypt_hash(value: &str) -> bool {
    value.starts_with("$2a$") || value.starts_with("$2b$") || value.starts_with("$2y$")
}

pub(crate) fn normalize_plain_trim(value: &str) -> String {
    normalize_spaces(value)
}

pub(crate) fn validate_exact_len(
    value: &str,
    expected: usize,
    message: &str,
) -> Result<(), AppError> {
    if value.chars().count() != expected {
        return Err(AppError::Validation(message.to_string()));
    }
    Ok(())
}

pub(crate) fn validate_digits_exact(
    value: &str,
    expected: usize,
    message: &str,
) -> Result<(), AppError> {
    validate_exact_len(value, expected, message)?;
    if !value.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(AppError::Validation(message.to_string()));
    }
    Ok(())
}

pub(crate) fn validate_rfc_sat(rfc: &str) -> Result<(), AppError> {
    let len = rfc.chars().count();
    if !(12..=13).contains(&len) {
        return Err(AppError::Validation(
            "El RFC debe tener entre 12 y 13 caracteres.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_regimen_fiscal_sat(regimen_fiscal: &str) -> Result<(), AppError> {
    validate_digits_exact(
        regimen_fiscal,
        3,
        "El Régimen Fiscal debe tener exactamente 3 dígitos.",
    )
}

pub(crate) fn validate_codigo_postal_sat(codigo_postal: &str) -> Result<(), AppError> {
    validate_digits_exact(
        codigo_postal,
        5,
        "El Código Postal fiscal debe tener exactamente 5 dígitos.",
    )
}

pub(crate) fn validate_uuid_sat_like(uuid: &str) -> Result<(), AppError> {
    let uuid = uuid.trim();
    if uuid.len() < 10 || uuid.len() > 64 {
        return Err(AppError::Validation(
            "El UUID de la factura no tiene una longitud válida.".to_string(),
        ));
    }
    if !uuid
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
    {
        return Err(AppError::Validation(
            "El UUID de la factura contiene caracteres inválidos.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn normalize_money(
    value: f64,
    field_name: &str,
    allow_zero: bool,
) -> Result<f64, AppError> {
    if !value.is_finite() {
        return Err(AppError::Validation(format!(
            "{field_name} debe ser un número válido."
        )));
    }
    if value < 0.0 || (!allow_zero && value <= 0.0) {
        let message = if allow_zero {
            format!("{field_name} no puede ser negativo.")
        } else {
            format!("{field_name} debe ser mayor que cero.")
        };
        return Err(AppError::Validation(message));
    }
    Ok((value * 100.0).round() / 100.0)
}

pub(crate) fn round_money(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

pub(crate) fn round_quantity(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

pub(crate) fn money_to_cents(value: f64) -> i64 {
    (value * 100.0).round() as i64
}

pub(crate) fn cents_to_money(value: i64) -> f64 {
    value as f64 / 100.0
}

pub(crate) fn sum_money_cents<I>(values: I) -> f64
where
    I: IntoIterator<Item = f64>,
{
    cents_to_money(values.into_iter().map(money_to_cents).sum::<i64>())
}

pub(crate) fn normalize_page_args(page: i64, page_size: i64) -> (i64, i64) {
    let safe_page_size = page_size.clamp(10, 100);
    let safe_page = page.max(0);
    (safe_page, safe_page_size)
}

pub(crate) fn normalize_filter(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}
