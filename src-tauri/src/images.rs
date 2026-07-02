
use crate::{SesionActual, current_session_user};
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub async fn obtener_foto_producto(
    state_sesion: State<'_, SesionActual>,
    app_handle: AppHandle,
    codigo: String,
) -> Result<String, String> {
    current_session_user(&state_sesion)?;
    
    let cache_dir = app_handle
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?;
        
    let fotos_dir = cache_dir.join("fotos_truper");
    if !fotos_dir.exists() {
        std::fs::create_dir_all(&fotos_dir).map_err(|e| e.to_string())?;
    }
    
    let file_path = fotos_dir.join(format!("{}.jpg", codigo));
    
    if file_path.exists() {
        return Ok(file_path.to_string_lossy().to_string());
    }
    
    let url_banco = format!("https://www.truper.com/admin/images/ch/{}.jpg", codigo);
    let url_simple = format!("https://www.truper.com/media/catalog/product/{}.jpg", codigo);
    let url_anidada = format!("https://www.truper.com/media/catalog/product/{}/{}/{}.jpg", codigo.chars().nth(0).unwrap_or('0'), codigo.chars().nth(1).unwrap_or('0'), codigo);
    
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;

    let urls_to_try = vec![url_banco, url_simple, url_anidada];
    let mut response_bytes: Option<Vec<u8>> = None;

    for url in urls_to_try {
        match client.get(&url).send().await {
            Ok(r) => {
                if r.status().is_success() {
                    match r.bytes().await {
                        Ok(b) => {
                            response_bytes = Some(b.to_vec());
                            break;
                        }
                        Err(_) => {}
                    }
                }
            }
            Err(_) => {}
        }
    }

    let bytes = match response_bytes {
        Some(b) => b,
        None => return Ok("".to_string()),
    };
    
    if let Err(_) = std::fs::write(&file_path, bytes) {
        return Ok("".to_string());
    }
    
    Ok(file_path.to_string_lossy().to_string())
}
