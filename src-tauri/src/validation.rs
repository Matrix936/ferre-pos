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

pub(crate) fn normalize_business_datetime_input(
    value: &str,
    field_name: &str,
) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(AppError::Validation(format!("La {} es obligatoria.", field_name)));
    }
    if value.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(AppError::Validation(format!(
            "La {} debe enviarse en formato ISO 8601, no como número suelto.",
            field_name
        )));
    }
    if value.len() < 10
        || value.as_bytes().get(4) != Some(&b'-')
        || value.as_bytes().get(7) != Some(&b'-')
    {
        return Err(AppError::Validation(format!(
            "La {} debe tener formato ISO 8601 válido.",
            field_name
        )));
    }

    let year = value
        .get(0..4)
        .and_then(|text| text.parse::<i32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe iniciar con un año válido.", field_name))
        })?;
    let month = value
        .get(5..7)
        .and_then(|text| text.parse::<u32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe incluir un mes válido.", field_name))
        })?;
    let day = value
        .get(8..10)
        .and_then(|text| text.parse::<u32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe incluir un día válido.", field_name))
        })?;

    if !(2000..=2200).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return Err(AppError::Validation(format!(
            "La {} está fuera del rango válido para el sistema.",
            field_name
        )));
    }

    Ok(value.to_string())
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

pub(crate) fn round_quantity(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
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


pub(crate) fn validate_password_policy(role: &str, password: &str) -> Result<(), AppError> {
    let trimmed = password.trim();
    let role_upper = role.trim().to_uppercase();
    if matches!(role_upper.as_str(), "ADMIN" | "SUPERADMIN") {
        let len = trimmed.chars().count();
        let has_letter = trimmed.chars().any(|ch| ch.is_alphabetic());
        let has_digit = trimmed.chars().any(|ch| ch.is_ascii_digit());
        if len < 8 || !has_letter || !has_digit {
            return Err(AppError::Validation(
                "La contraseña de un administrador debe tener al menos 8 caracteres, con letras y números."
                    .to_string(),
            ));
        }
        return Ok(());
    }

    if trimmed.chars().count() < 6 {
        return Err(AppError::Validation(
            "La contraseña debe tener al menos 6 caracteres.".to_string(),
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_policy_enforces_admin_and_superadmin_rules() {
        for role in ["ADMIN", "SUPERADMIN", "admin", "superadmin"] {
            assert!(validate_password_policy(role, "123").is_err());
            assert!(validate_password_policy(role, "abcdefgh").is_err());
            assert!(validate_password_policy(role, "12345678").is_err());
            assert!(validate_password_policy(role, "   1234567a   ").is_ok());
            assert!(validate_password_policy(role, "abc12345").is_ok());
        }
    }

    #[test]
    fn password_policy_enforces_usuario_rules() {
        assert!(validate_password_policy("USUARIO", "12345").is_err());
        assert!(validate_password_policy("USUARIO", "     ").is_err());
        assert!(validate_password_policy("USUARIO", "123456").is_ok());
    }
}
