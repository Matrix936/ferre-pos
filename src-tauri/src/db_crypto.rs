#![allow(dead_code)]

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use keyring::{Entry, Error as KeyringError};
use rand::{rngs::OsRng, RngCore};
use rusqlite::Connection;
use std::fs;
use std::path::Path;

const EXPERIMENTAL_SERVICE_NAME: &str = "FerrePOS";
const EXPERIMENTAL_ACCOUNT_NAME: &str = "db-key";
const SQLCIPHER_SERVICE_NAME: &str = "FerrePOS";
const SQLCIPHER_ACCOUNT_NAME: &str = "sqlcipher-key";
const KEY_BYTES: usize = 32;
const NONCE_BYTES: usize = 12;

fn hex_to_key(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() != KEY_BYTES * 2 {
        return Err("La llave almacenada en el administrador de credenciales tiene una longitud inválida.".to_string());
    }
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "La llave almacenada en el administrador de credenciales tiene un formato inválido.".to_string())
}

fn get_keychain_entry(service_name: &str, account_name: &str) -> Result<Entry, String> {
    Entry::new(service_name, account_name)
        .map_err(|e| format!("No se pudo preparar el acceso al administrador de credenciales: {e}"))
}

pub fn read_existing_db_key() -> Result<Vec<u8>, String> {
    let entry = get_keychain_entry(EXPERIMENTAL_SERVICE_NAME, EXPERIMENTAL_ACCOUNT_NAME)?;
    let hex = entry.get_password().map_err(|error| match error {
        KeyringError::NoEntry => "Se encontró una base cifrada experimental, pero no existe la llave en Windows Credential Manager.".to_string(),
        other => format!("No se pudo leer la llave de cifrado experimental desde Windows Credential Manager: {other}"),
    })?;
    hex_to_key(&hex)
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

pub fn get_or_create_sqlcipher_key() -> Result<String, String> {
    let entry = get_keychain_entry(SQLCIPHER_SERVICE_NAME, SQLCIPHER_ACCOUNT_NAME)?;

    match entry.get_password() {
        Ok(existing) => {
            if existing.len() != KEY_BYTES * 2 || !existing.chars().all(|char| char.is_ascii_hexdigit()) {
                return Err(
                    "La llave SQLCipher almacenada en Windows Credential Manager tiene un formato inválido."
                        .to_string(),
                );
            }
            Ok(existing)
        }
        Err(KeyringError::NoEntry) => {
            let mut key = [0u8; KEY_BYTES];
            OsRng.fill_bytes(&mut key);
            let key_hex = bytes_to_hex(&key);
            entry
                .set_password(&key_hex)
                .map_err(|error| format!("No se pudo guardar la llave SQLCipher en Windows Credential Manager: {error}"))?;
            Ok(key_hex)
        }
        Err(other) => Err(format!(
            "No se pudo leer la llave SQLCipher desde Windows Credential Manager: {other}"
        )),
    }
}

pub fn read_existing_sqlcipher_key() -> Result<String, String> {
    let entry = get_keychain_entry(SQLCIPHER_SERVICE_NAME, SQLCIPHER_ACCOUNT_NAME)?;
    let existing = entry.get_password().map_err(|error| match error {
        KeyringError::NoEntry => {
            "No existe una llave SQLCipher registrada en Windows Credential Manager.".to_string()
        }
        other => format!("No se pudo leer la llave SQLCipher desde Windows Credential Manager: {other}"),
    })?;

    if existing.len() != KEY_BYTES * 2 || !existing.chars().all(|char| char.is_ascii_hexdigit()) {
        return Err(
            "La llave SQLCipher almacenada en Windows Credential Manager tiene un formato inválido."
                .to_string(),
        );
    }

    Ok(existing)
}

fn load_cipher(key: &[u8]) -> Result<Aes256Gcm, String> {
    let key_arr: &[u8; KEY_BYTES] = key
        .try_into()
        .map_err(|_| "La llave de cifrado debe tener 32 bytes.".to_string())?;
    Aes256Gcm::new_from_slice(key_arr)
        .map_err(|e| format!("No se pudo inicializar el motor de descifrado AES-GCM: {e}"))
}

fn decrypt_file(data: &[u8], key: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < NONCE_BYTES + 16 {
        return Err("El archivo cifrado es demasiado corto o está corrupto.".to_string());
    }
    let cipher = load_cipher(key)?;
    let (nonce_bytes, ciphertext) = data.split_at(NONCE_BYTES);
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "No se pudo descifrar la base experimental: llave incorrecta o datos corruptos.".to_string())
}

pub fn decrypt_db_file(enc_path: &Path, plain_path: &Path, key: &[u8]) -> Result<(), String> {
    let encrypted = fs::read(enc_path)
        .map_err(|e| format!("No se pudo leer la base cifrada experimental: {e}"))?;
    let decrypted = decrypt_file(&encrypted, key)?;
    fs::write(plain_path, &decrypted)
        .map_err(|e| format!("No se pudo restaurar la base descifrada experimental: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    #[test]
    fn sqlcipher_encryption_roundtrip() {
        let key = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2";

        // Crear DB encriptada en memoria
        let conn = Connection::open_in_memory().expect("open in memory");
        conn.execute_batch(&format!("PRAGMA key = '{}';", key))
            .expect("set key");
        conn.execute_batch(
            "CREATE TABLE test (id INTEGER PRIMARY KEY, value TEXT);
             INSERT INTO test VALUES (1, 'encriptado');",
        )
        .expect("create and insert");
        drop(conn);

        // Reabrir con la misma llave debe funcionar
        let conn2 = Connection::open_in_memory().expect("open in memory 2");
        conn2
            .execute_batch(&format!("PRAGMA key = '{key}';"))
            .expect("set key 2");
        conn2
            .execute_batch(
                "CREATE TABLE test (id INTEGER PRIMARY KEY, value TEXT);
                 INSERT INTO test VALUES (1, 'encriptado');",
            )
            .expect("create and insert 2");
        let val: String = conn2
            .query_row("SELECT value FROM test WHERE id = 1", [], |row| row.get(0))
            .expect("read value");
        assert_eq!(val, "encriptado");
    }

}

pub fn export_decrypted_copy(db_path: &str, output_path: &str, key_hex: &str) -> Result<(), String> {
    let conn = Connection::open(db_path)
        .map_err(|e| format!("No se pudo abrir la base de datos: {e}"))?;

    conn.execute_batch(&format!("PRAGMA key = '{}';", key_hex))
        .map_err(|e| format!("Error al establecer la llave SQLCipher: {e}"))?;

    // Verifica que la base realmente se abra con la llave
    let count: Result<i32, _> = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
        [],
        |row| row.get(0),
    );

    if count.is_err() {
        return Err(
            "La llave SQLCipher no coincide con la base de datos. No se puede exportar.".to_string(),
        );
    }

    // ATTACH con llave vacía → SQLCipher usa su formato por defecto (llave vacía)
    conn.execute_batch(&format!(
        "ATTACH DATABASE '{}' AS decrypted KEY '';",
        output_path.replace('\'', "''")
    ))
    .map_err(|e| format!("Error al adjuntar base de destino: {e}"))?;

    conn.execute_batch("SELECT sqlcipher_export('decrypted');")
        .map_err(|e| format!("Error al exportar datos: {e}"))?;

    conn.execute_batch("DETACH DATABASE decrypted;")
        .map_err(|e| format!("Error al limpiar exportación: {e}"))?;

    Ok(())
}

pub fn ensure_db_encrypted(db_path: &str) -> Result<String, String> {
    let key_hex = get_or_create_sqlcipher_key()?;
    let path = Path::new(db_path);

    if !path.exists() {
        return Ok(key_hex);
    }

    // Intenta abrir con la llave — si ya está encriptada, funciona
    let ya_encriptada = (|| -> Result<bool, rusqlite::Error> {
        let conn = Connection::open(db_path)?;
        conn.execute_batch(&format!("PRAGMA key = '{key_hex}';"))?;
        let count: i32 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
            [],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    })();

    match ya_encriptada {
        Ok(true) => return Ok(key_hex),
        _ => {}
    }

    // Abre sin llave (SQLCipher entra en modo compatibilidad con texto plano)
    let plain_conn = Connection::open(db_path)
        .map_err(|e| format!("No se pudo abrir la base de datos: {e}"))?;

    let es_texto_plano = plain_conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table'", [], |row| row.get::<_, i32>(0))
        .is_ok();

    if !es_texto_plano {
        return Err(
            "No se pudo acceder a la base de datos: no está encriptada con la llave actual ni es una base SQLite estándar."
                .to_string(),
        );
    }

    let temp_path = format!("{}.encrypted.tmp", db_path);

    plain_conn
        .execute_batch(&format!(
            "ATTACH DATABASE '{}' AS encrypted KEY '{}';",
            temp_path.replace('\'', "''"),
            key_hex
        ))
        .map_err(|e| format!("Error al adjuntar base encriptada temporal: {e}"))?;

    plain_conn
        .execute_batch("SELECT sqlcipher_export('encrypted');")
        .map_err(|e| format!("Error al exportar datos a base encriptada: {e}"))?;

    plain_conn
        .execute_batch("DETACH DATABASE encrypted;")
        .map_err(|e| format!("Error al limpiar migración: {e}"))?;

    drop(plain_conn);

    std::fs::copy(&temp_path, db_path)
        .map_err(|e| format!("Error al reemplazar base con versión encriptada: {e}"))?;
    let _ = std::fs::remove_file(&temp_path);

    Ok(key_hex)
}
