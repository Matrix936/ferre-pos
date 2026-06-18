use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

pub(crate) fn escape_powershell_single(value: &str) -> String {
    value.replace('\'', "''")
}

pub(crate) fn run_command_with_timeout(
    command: &mut Command,
    timeout: Duration,
    operation: &str,
) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("No se pudo iniciar {operation}: {error}"))?;
    let started_at = Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return child.wait_with_output().map_err(|error| {
                    format!("No se pudo leer la respuesta de {operation}: {error}")
                });
            }
            Ok(None) if started_at.elapsed() >= timeout => {
                if let Err(error) = child.kill() {
                    eprintln!("No se pudo detener {operation} tras timeout: {error}");
                }
                if let Err(error) = child.wait() {
                    eprintln!("No se pudo esperar el cierre de {operation} tras timeout: {error}");
                }
                return Err(format!(
                    "{operation} tardo mas de {} segundos. Verifica que la impresora o el spooler de Windows esten disponibles.",
                    timeout.as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                return Err(format!(
                    "No se pudo consultar el estado de {operation}: {error}"
                ))
            }
        }
    }
}

pub(crate) fn run_command_output(
    command: &mut Command,
    timeout: Duration,
) -> Result<String, String> {
    let output = run_command_with_timeout(command, timeout, "la consulta de impresoras")?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "El sistema rechazo la consulta de impresoras.".to_string()
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}
