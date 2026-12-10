use crate::errors::{AppError, AppResult, to_command_error};
use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Message, SmtpTransport, Transport};
use rusqlite::Connection;

fn leer_config_smtp(conn: &Connection) -> AppResult<(String, u16, String, String, String, String)> {
    let row: (String, String, String, String, String, String) = conn.query_row(
        "SELECT COALESCE(smtp_host, 'smtp.gmail.com'), COALESCE(smtp_port, '587'), COALESCE(smtp_usuario, ''), COALESCE(smtp_password, ''), COALESCE(email_origen, ''), COALESCE(email_nombre_remitente, '')
         FROM configuracion_general WHERE smtp_host != '' LIMIT 1",
        [],
        |row| Ok((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
            row.get(5)?,
        )),
    ).map_err(AppError::from).map_err(to_command_error)?;

    let host = row.0.trim().to_string();
    let usuario = row.2.trim().to_string();
    let password = row.3.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    let origen = row.4.trim().to_string();
    let nombre = row.5.trim().to_string();
    let port: u16 = row.1.trim().parse().unwrap_or(587);

    if host.is_empty() || usuario.is_empty() || password.is_empty() || origen.is_empty() {
        return Err("Configuración SMTP incompleta. Configura el correo en Ajustes.".to_string());
    }
    Ok((host, port, usuario, password, origen, nombre))
}

pub fn enviar_email(conn: &Connection, destino: &str, asunto: &str, cuerpo_html: &str) -> AppResult<()> {
    let (host, port, usuario, password, origen, nombre) = leer_config_smtp(conn)?;

    let from_addr = if nombre.is_empty() {
        origen.clone()
    } else {
        format!("{} <{}>", nombre, origen)
    };

    let email = Message::builder()
        .from(from_addr.parse().map_err(|e: lettre::address::AddressError| e.to_string())?)
        .to(destino.parse().map_err(|e: lettre::address::AddressError| e.to_string())?)
        .subject(asunto)
        .header(ContentType::TEXT_HTML)
        .body(cuerpo_html.to_string())
        .map_err(|e| format!("Error al construir email: {e}"))?;

    let creds = Credentials::new(usuario, password);

    let mailer: SmtpTransport = match port {
        465 => SmtpTransport::relay(&host)
            .map_err(|e| format!("Error SMTP: {e}"))?
            .port(465)
            .credentials(creds)
            .build(),
        587 => SmtpTransport::starttls_relay(&host)
            .map_err(|e| format!("Error SMTP: {e}"))?
            .port(587)
            .credentials(creds)
            .build(),
        _ => SmtpTransport::builder_dangerous(&host)
            .port(port)
            .credentials(creds)
            .build(),
    };

    mailer.send(&email).map_err(|e| format!("Error al enviar email: {e}"))?;
    Ok(())
}

pub fn build_email_html(titulo: &str, mensaje: &str, codigo: Option<&str>, nombre_remitente: &str) -> String {
    let app_name = if nombre_remitente.is_empty() { "Ferre-POS" } else { nombre_remitente };
    let codigo_html = if let Some(code) = codigo {
        format!(
            r#"<div style="margin:24px 0;padding:16px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;text-align:center">
                <p style="margin:0 0 8px;font-size:14px;color:#64748b">Tu código de verificación</p>
                <p style="margin:0;font-size:36px;letter-spacing:10px;font-weight:900;color:#1e293b;font-family:monospace">{}</p>
            </div>
            <p style="margin:0 0 16px;font-size:13px;color:#94a3b8;text-align:center">Este código expira en 15 minutos.</p>"#,
            code
        )
    } else {
        String::new()
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800;900&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px">
<tr><td align="center">
<table width="100%" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.06),0 1px 2px rgba(0,0,0,0.04)">
<tr><td style="padding:32px 32px 0;text-align:center">
<p style="margin:0;font-size:22px;font-weight:900;color:#1e293b;letter-spacing:-0.5px">{}</p>
</td></tr>
<tr><td style="height:1px;background:linear-gradient(to right,transparent,#e2e8f0,transparent);margin:16px 32px;display:block"></td></tr>
<tr><td style="padding:24px 32px">
<p style="margin:0 0 8px;font-size:20px;font-weight:800;color:#1e293b">{}</p>
<p style="margin:0;font-size:14px;line-height:1.6;color:#475569">{}</p>
{}
</td></tr>
<tr><td style="padding:16px 32px 24px;text-align:center">
<p style="margin:0;font-size:11px;color:#94a3b8">Este mensaje fue enviado automáticamente por {}</p>
<p style="margin:4px 0 0;font-size:11px;color:#94a3b8">Si no solicitaste este correo, ignóralo.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"#,
        app_name, titulo, mensaje, codigo_html, app_name
    )
}
