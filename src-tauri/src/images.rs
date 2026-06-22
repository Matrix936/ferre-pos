
use crate::{SesionActual, current_session_user};
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub async fn obtener_foto_producto(
    state_sesion: State<'_, SesionActual>,
    app_handle: AppHandle,
    codigo: String,
) -> Result<String, String> {
    current_session_user(&state_sesion)?;
    println!("[Cache] Solicitando foto para código: {}", codigo);
    
    let cache_dir = app_handle
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?;
        
    let fotos_dir = cache_dir.join("fotos_truper");
    if !fotos_dir.exists() {
        std::fs::create_dir_all(&fotos_dir).map_err(|e| e.to_string())?;
    }
    
    let file_path = fotos_dir.join(format!("{}.jpg", codigo));
    println!("[Cache] Ruta local: {:?}", file_path);
    
    if file_path.exists() {
        println!("[Cache] Imagen ya existe en disco");
        return Ok(file_path.to_string_lossy().to_string());
    }
    
    let url_banco = format!("https://www.truper.com/admin/images/ch/{}.jpg", codigo);
    let url_simple = format!("https://www.truper.com/media/catalog/product/{}.jpg", codigo);
    let url_anidada = format!("https://www.truper.com/media/catalog/product/{}/{}/{}.jpg", codigo.chars().nth(0).unwrap_or('0'), codigo.chars().nth(1).unwrap_or('0'), codigo);
    
    // Configurar cliente con User-Agent
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let urls_to_try = vec![url_banco, url_simple, url_anidada];
    let mut response_bytes: Option<Vec<u8>> = None;

    for url in urls_to_try {
        println!("[Cache] Probando URL: {}", url);
        match client.get(&url).send().await {
            Ok(r) => {
                if r.status().is_success() {
                    match r.bytes().await {
                        Ok(b) => {
                            response_bytes = Some(b.to_vec());
                            break;
                        }
                        Err(e) => {
                            println!("[Cache] Error leyendo bytes de {}: {}", url, e);
                        }
                    }
                } else {
                    println!("[Cache] Falló con status {} en: {}", r.status(), url);
                }
            }
            Err(e) => {
                println!("[Cache] Error HTTP en {}: {}", url, e);
            }
        }
    }

    let bytes = match response_bytes {
        Some(b) => b,
        None => {
            println!("[Cache] No se pudo obtener la imagen en ninguna de las URLs probadas.");
            return Ok("".to_string());
        }
    };
    
    if let Err(e) = std::fs::write(&file_path, bytes) {
        println!("[Cache] Error guardando archivo: {}", e);
        return Ok("".to_string());
    }
    
    println!("[Cache] Imagen guardada exitosamente");
    Ok(file_path.to_string_lossy().to_string())
}
