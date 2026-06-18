use crate::errors::AppError;

pub(crate) fn normalize_supabase_url(url: &str) -> String {
    url.trim()
        .trim_end_matches('/')
        .trim_end_matches("/rest/v1")
        .trim_end_matches('/')
        .to_string()
}

pub(crate) fn assert_supabase_config_values(
    url: &str,
    anon_key: &str,
) -> Result<(String, String), AppError> {
    let url = normalize_supabase_url(url);
    let anon_key = anon_key.trim().to_string();

    if url.is_empty() || anon_key.is_empty() {
        return Err(AppError::Validation(
            "Project URL y Anon Public Key son obligatorios.".to_string(),
        ));
    }
    if !url.starts_with("https://") {
        return Err(AppError::Validation(
            "La URL de Supabase debe iniciar con https://.".to_string(),
        ));
    }

    Ok((url, anon_key))
}

pub(crate) fn supabase_request_builder(
    client: &reqwest::blocking::Client,
    endpoint: &str,
    key: &str,
) -> reqwest::blocking::RequestBuilder {
    let builder = client.get(endpoint);
    supabase_auth_builder(builder, key)
}

pub(crate) fn supabase_auth_builder(
    builder: reqwest::blocking::RequestBuilder,
    key: &str,
) -> reqwest::blocking::RequestBuilder {
    let builder = builder.header("apikey", key);
    if key.starts_with("sb_publishable_") {
        builder
    } else {
        builder.header("Authorization", format!("Bearer {key}"))
    }
}

pub(crate) fn supabase_upsert_builder(
    client: &reqwest::blocking::Client,
    endpoint: &str,
    key: &str,
    return_representation: bool,
) -> reqwest::blocking::RequestBuilder {
    let prefer = if return_representation {
        "resolution=merge-duplicates,return=representation"
    } else {
        "resolution=merge-duplicates,return=minimal"
    };

    supabase_auth_builder(client.post(endpoint), key)
        .header("Content-Type", "application/json")
        .header("Prefer", prefer)
}
