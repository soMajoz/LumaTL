use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use zeroize::Zeroizing;

const CONTROL_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const EVENT_REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Deserialize)]
pub struct ProviderArtifact {
    pub ciphertext_base64: String,
    pub key_base64: String,
    pub payload: ProviderPayload,
}

#[derive(Clone, Deserialize)]
pub struct ProviderPayload {
    pub algorithm: String,
    pub nonce: String,
    pub auth_tag: String,
    pub ciphertext_sha256: String,
    pub size: usize,
}

#[derive(Clone, Serialize)]
pub struct ProviderHandle {
    pub pipe_name: String,
    pub protocol: u8,
    #[serde(skip)]
    stop_signal: Arc<AtomicBool>,
}

impl ProviderHandle {
    pub fn stop(&self) {
        self.stop_signal.store(true, Ordering::Release);
        #[cfg(windows)]
        {
            // Connect once to wake a blocking ConnectNamedPipe call. Once
            // connected, the client loop observes stop_signal while polling
            // for input and then zeroizes secrets.
            if let Ok(pipe) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&self.pipe_name)
            {
                drop(pipe);
            }
        }
    }
}

#[derive(Deserialize)]
pub struct ProviderGrantResponse {
    pub provider_session_token: String,
    pub provider_artifact: ProviderArtifact,
}

#[derive(Deserialize)]
struct InstallationResponse {
    pub installation: InstallationRecord,
}

#[derive(Deserialize)]
pub struct InstallationRecord {
    pub id: String,
}

#[derive(Deserialize)]
pub struct GameIdentityResponse {
    pub game_id: String,
    pub identity_rules: GameIdentityRules,
}

#[derive(Clone, Default, Deserialize)]
pub struct GameIdentityRules {
    #[serde(default)]
    pub executable_names: Vec<String>,
    #[serde(default)]
    pub required_files: Vec<String>,
}

#[derive(Deserialize)]
pub struct LaunchIdentityResponse {
    pub game_id: String,
    pub game_version: String,
    pub identity_rules: GameIdentityRules,
}

pub(crate) fn is_allowed_api_url(url: &str) -> bool {
    let url = url.trim_end_matches('/');
    if url.is_empty() || url.contains(['\r', '\n']) {
        return false;
    }
    let (scheme, authority) = if let Some(value) = url.strip_prefix("https://") {
        ("https", value.split('/').next().unwrap_or_default())
    } else if let Some(value) = url.strip_prefix("http://") {
        ("http", value.split('/').next().unwrap_or_default())
    } else {
        return false;
    };
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    if scheme == "https" {
        return true;
    }
    if !cfg!(debug_assertions) {
        return false;
    }
    let host = authority
        .rsplit_once(':')
        .map(|(host, _port)| host)
        .unwrap_or(authority)
        .trim_matches(['[', ']']);
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

pub(crate) fn is_safe_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.len() <= 256
        && !value.chars().any(char::is_whitespace)
        && !value.contains(['/', '\\', '?', '#', '%', '\0', '\r', '\n'])
}

pub fn fetch_provider_grant(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
) -> Result<ProviderGrantResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
    {
        return Err("provider artifact request is invalid".to_string());
    }
    let url = format!(
        "{}/launch-sessions/{}/provider-grant",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    ureq::post(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not download translation artifact: {error}"))?
        .into_json::<ProviderGrantResponse>()
        .map_err(|error| format!("could not decode translation artifact: {error}"))
}

pub fn register_installation(
    api_base_url: &str,
    access_token: &str,
    game_id: &str,
    device_id: &str,
    path: &str,
    executable_path: &str,
    detected_version: &str,
    fingerprint: &str,
) -> Result<InstallationRecord, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(game_id)
        || !is_safe_path_segment(device_id)
        || path.trim().is_empty()
        || executable_path.trim().is_empty()
        || detected_version.trim().is_empty()
        || fingerprint.trim().is_empty()
        || path.contains('\0')
        || executable_path.contains('\0')
        || detected_version.contains(['\r', '\n'])
        || fingerprint.contains(['\r', '\n'])
    {
        return Err("installation registration request is invalid".to_string());
    }
    let url = format!(
        "{}/games/{}/installations",
        api_base_url.trim_end_matches('/'),
        game_id
    );
    ureq::post(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .send_json(serde_json::json!({
            "device_id": device_id,
            "path": path,
            "executable_path": executable_path,
            "detected_version": detected_version,
            "fingerprint": fingerprint,
        }))
        .map_err(|error| format!("could not register game installation: {error}"))?
        .into_json::<InstallationResponse>()
        .map(|response| response.installation)
        .map_err(|error| format!("could not decode installation registration: {error}"))
}

pub fn fetch_game_identity(
    api_base_url: &str,
    access_token: &str,
    game_id: &str,
) -> Result<GameIdentityResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(game_id)
    {
        return Err("game identity request is invalid".to_string());
    }
    let url = format!(
        "{}/games/{}/identity",
        api_base_url.trim_end_matches('/'),
        game_id
    );
    ureq::get(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not fetch game identity rules: {error}"))?
        .into_json::<GameIdentityResponse>()
        .map_err(|error| format!("could not decode game identity rules: {error}"))
}

pub fn fetch_launch_identity(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
) -> Result<LaunchIdentityResponse, String> {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
    {
        return Err("launch identity request is invalid".to_string());
    }
    let url = format!(
        "{}/launch-sessions/{}/identity",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    ureq::get(&url)
        .timeout(CONTROL_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("X-LumaTL-Native", "1")
        .call()
        .map_err(|error| format!("could not fetch launch identity rules: {error}"))?
        .into_json::<LaunchIdentityResponse>()
        .map_err(|error| format!("could not decode launch identity rules: {error}"))
}

pub fn post_launch_event(
    api_base_url: &str,
    access_token: &str,
    launch_session_id: &str,
    stage: &str,
    provider_session_token: Option<&str>,
) -> bool {
    if !is_allowed_api_url(api_base_url)
        || access_token.trim().is_empty()
        || access_token.contains(['\r', '\n'])
        || !is_safe_path_segment(launch_session_id)
        || stage.is_empty()
        || stage.len() > 64
        || stage.contains(['\r', '\n'])
        || provider_session_token
            .is_some_and(|token| token.trim().is_empty() || token.contains(['\r', '\n']))
    {
        return false;
    }
    let url = format!(
        "{}/launch-sessions/{}/events",
        api_base_url.trim_end_matches('/'),
        launch_session_id
    );
    let request = ureq::post(&url)
        .timeout(EVENT_REQUEST_TIMEOUT)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set(
            "X-LumaTL-Provider-Token",
            provider_session_token.unwrap_or_default(),
        );
    request
        .send_json(serde_json::json!({ "stage": stage }))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::{is_allowed_api_url, is_safe_path_segment};
    use zeroize::Zeroizing;

    #[test]
    fn accepts_https_and_debug_loopback_only() {
        assert!(is_allowed_api_url("https://api.example.com"));
        assert!(is_allowed_api_url("https://api.example.com/"));
        if cfg!(debug_assertions) {
            assert!(is_allowed_api_url("http://127.0.0.1:4317"));
            assert!(is_allowed_api_url("http://localhost:4317"));
        } else {
            assert!(!is_allowed_api_url("http://127.0.0.1:4317"));
        }
        assert!(!is_allowed_api_url("http://api.example.com"));
        assert!(!is_allowed_api_url("https://api.example.com\r\nx"));
    }

    #[test]
    fn rejects_session_path_injection() {
        assert!(is_safe_path_segment("launch-123"));
        assert!(!is_safe_path_segment(""));
        assert!(!is_safe_path_segment("launch/other"));
        assert!(!is_safe_path_segment("launch?query"));
        assert!(!is_safe_path_segment("launch%2Fother"));
        assert!(!is_safe_path_segment(".."));
        assert!(!is_safe_path_segment("launch id"));
    }

    #[cfg(windows)]
    #[test]
    fn keeps_the_provider_alive_across_client_reconnects() {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};
        use std::fs::OpenOptions;
        use std::io::{BufRead, BufReader, Write};
        use std::thread::sleep;
        use std::time::Duration;

        let key = [3u8; 32];
        let nonce = [4u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), br#"{"hello":"world"}"#.as_ref())
            .unwrap();
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        let artifact = super::ProviderArtifact {
            ciphertext_base64: URL_SAFE_NO_PAD.encode(ciphertext),
            key_base64: URL_SAFE_NO_PAD.encode(key),
            payload: super::ProviderPayload {
                algorithm: "aes-256-gcm".to_string(),
                nonce: URL_SAFE_NO_PAD.encode(nonce),
                auth_tag: URL_SAFE_NO_PAD.encode(&encrypted[ciphertext_len..]),
                ciphertext_sha256: format!("{:x}", Sha256::digest(ciphertext)),
                size: ciphertext.len(),
            },
        };
        let provider = super::start(
            Zeroizing::new("provider-reconnect-test".to_string()),
            artifact,
        )
        .unwrap();

        let connect = || {
            for _ in 0..50 {
                if let Ok(pipe) = OpenOptions::new()
                    .read(true)
                    .write(true)
                    .open(&provider.pipe_name)
                {
                    return pipe;
                }
                sleep(Duration::from_millis(20));
            }
            panic!("provider named pipe did not become available");
        };
        let handshake = |pipe: std::fs::File| {
            let mut pipe = BufReader::new(pipe);
            pipe.get_mut()
                .write_all(
                    br#"{"protocol":1,"type":"hello","session_token":"provider-reconnect-test"}
"#,
                )
                .unwrap();
            let mut line = String::new();
            pipe.read_line(&mut line).unwrap();
            assert!(line.contains(r#""type":"hello_ack""#));
            line.clear();
            pipe.read_line(&mut line).unwrap();
            assert!(line.contains(r#""type":"ready""#));
        };

        handshake(connect());
        handshake(connect());

        let mut shutdown = BufReader::new(connect());
        shutdown
            .get_mut()
            .write_all(
                br#"{"protocol":1,"type":"hello","session_token":"provider-reconnect-test"}
"#,
            )
            .unwrap();
        let mut line = String::new();
        shutdown.read_line(&mut line).unwrap();
        shutdown.read_line(&mut line).unwrap();
        shutdown
            .get_mut()
            .write_all(
                br#"{"protocol":1,"type":"shutdown","session_token":"provider-reconnect-test"}
"#,
            )
            .unwrap();
        line.clear();
        shutdown.read_line(&mut line).unwrap();
        assert!(line.contains(r#""type":"shutdown_ack""#));
        provider.stop();
    }

    #[cfg(windows)]
    #[test]
    fn stop_wakes_a_connected_idle_client() {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};
        use std::fs::OpenOptions;
        use std::io::{BufRead, BufReader, Write};
        use std::sync::mpsc::channel;
        use std::thread::sleep;
        use std::time::Duration;

        let key = [11u8; 32];
        let nonce = [12u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), br#"{"hello":"world"}"#.as_ref())
            .unwrap();
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        let artifact = super::ProviderArtifact {
            ciphertext_base64: URL_SAFE_NO_PAD.encode(ciphertext),
            key_base64: URL_SAFE_NO_PAD.encode(key),
            payload: super::ProviderPayload {
                algorithm: "aes-256-gcm".to_string(),
                nonce: URL_SAFE_NO_PAD.encode(nonce),
                auth_tag: URL_SAFE_NO_PAD.encode(&encrypted[ciphertext_len..]),
                ciphertext_sha256: format!("{:x}", Sha256::digest(ciphertext)),
                size: ciphertext.len(),
            },
        };
        let provider = super::start(
            Zeroizing::new("provider-idle-stop-test".to_string()),
            artifact,
        )
        .unwrap();

        let mut pipe = None;
        for _ in 0..50 {
            if let Ok(candidate) = OpenOptions::new()
                .read(true)
                .write(true)
                .open(&provider.pipe_name)
            {
                pipe = Some(candidate);
                break;
            }
            sleep(Duration::from_millis(20));
        }
        let pipe = pipe.expect("provider named pipe did not become available");
        let mut pipe = BufReader::new(pipe);
        pipe.get_mut()
            .write_all(
                br#"{"protocol":1,"type":"hello","session_token":"provider-idle-stop-test"}
"#,
            )
            .unwrap();
        let mut line = String::new();
        pipe.read_line(&mut line).unwrap();
        line.clear();
        pipe.read_line(&mut line).unwrap();

        let (sender, receiver) = channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            sender.send(pipe.read_line(&mut line)).unwrap();
        });

        provider.stop();
        assert!(
            receiver.recv_timeout(Duration::from_secs(2)).is_ok(),
            "provider stop did not wake the idle client"
        );
    }
}

#[cfg(windows)]
mod windows_provider {
    use super::{ProviderArtifact, ProviderHandle};
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};
    use std::collections::HashMap;
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::thread;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile, PIPE_ACCESS_DUPLEX};
    use windows_sys::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PeekNamedPipe, PIPE_READMODE_BYTE,
        PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
    };
    use zeroize::{Zeroize, Zeroizing};

    const MAX_TEXT_BYTES: usize = 64 * 1024;
    const MAX_REQUEST_ID_BYTES: usize = 256;
    const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
    const PARTIAL_FRAME_TIMEOUT: Duration = Duration::from_secs(5);
    const PIPE_POLL_INTERVAL: Duration = Duration::from_millis(20);

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value).encode_wide().chain(once(0)).collect()
    }

    fn read_frame(
        handle: HANDLE,
        stop_signal: &AtomicBool,
        handshake_deadline: Option<Instant>,
    ) -> Option<Zeroizing<String>> {
        let mut frame = Zeroizing::new(Vec::new());
        let mut partial_frame_deadline = None;
        loop {
            if stop_signal.load(Ordering::Acquire) {
                return None;
            }
            if frame.is_empty() {
                if handshake_deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                    return None;
                }
            } else if partial_frame_deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                return None;
            }

            let mut available = 0u32;
            let peek_ok = unsafe {
                PeekNamedPipe(
                    handle,
                    null_mut(),
                    0,
                    null_mut(),
                    &mut available,
                    null_mut(),
                )
            };
            if peek_ok == 0 {
                return None;
            }
            if available == 0 {
                thread::sleep(PIPE_POLL_INTERVAL);
                continue;
            }
            partial_frame_deadline.get_or_insert_with(|| Instant::now() + PARTIAL_FRAME_TIMEOUT);

            let mut byte = [0u8; 1];
            let mut read = 0u32;
            let ok = unsafe { ReadFile(handle, byte.as_mut_ptr(), 1, &mut read, null_mut()) };
            if ok == 0 || read == 0 {
                return None;
            }
            if byte[0] == b'\n' {
                return String::from_utf8(frame.to_vec()).ok().map(Zeroizing::new);
            }
            frame.push(byte[0]);
            if frame.len() > 1024 * 1024 {
                return None;
            }
        }
    }

    fn write_frame(handle: HANDLE, value: Value) -> bool {
        let mut value = value;
        let mut bytes = Zeroizing::new(match serde_json::to_vec(&value) {
            Ok(value) => value,
            Err(_) => {
                zeroize_json_value(&mut value);
                return false;
            }
        });
        zeroize_json_value(&mut value);
        bytes.push(b'\n');
        let mut offset = 0usize;
        while offset < bytes.len() {
            let remaining = (bytes.len() - offset).min(u32::MAX as usize);
            let mut written = 0u32;
            let ok = unsafe {
                WriteFile(
                    handle,
                    bytes[offset..].as_ptr(),
                    remaining as u32,
                    &mut written,
                    null_mut(),
                )
            };
            if ok == 0 || written == 0 || written as usize > remaining {
                return false;
            }
            offset += written as usize;
        }
        true
    }

    fn zeroize_json_value(value: &mut Value) {
        match value {
            Value::String(value) => value.zeroize(),
            Value::Array(values) => {
                for value in values {
                    zeroize_json_value(value);
                }
            }
            Value::Object(values) => {
                for value in values.values_mut() {
                    zeroize_json_value(value);
                }
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
        }
    }

    fn handle_client_value(
        handle: HANDLE,
        expected_token: &str,
        translations: &HashMap<String, String>,
        handshaken: &mut bool,
        value: &Value,
    ) -> Option<bool> {
        if value.get("protocol").and_then(Value::as_u64) != Some(1) {
            let _ = write_frame(
                handle,
                json!({ "protocol": 1, "type": "error", "code": "unsupported_protocol" }),
            );
            return None;
        }
        if value.get("session_token").and_then(Value::as_str) != Some(expected_token) {
            let _ = write_frame(
                handle,
                json!({ "protocol": 1, "type": "error", "code": "unauthorized" }),
            );
            return Some(false);
        }
        match value.get("type").and_then(Value::as_str) {
            Some("hello") => {
                if *handshaken {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "duplicate_hello" }),
                    );
                    return Some(false);
                }
                *handshaken = true;
                if !write_frame(handle, json!({ "protocol": 1, "type": "hello_ack" })) {
                    return Some(false);
                }
                if !write_frame(handle, json!({ "protocol": 1, "type": "ready" })) {
                    return Some(false);
                }
            }
            Some("health") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("translate") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("shutdown") if !*handshaken => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "handshake_required" }),
                );
                return Some(false);
            }
            Some("health") => {
                if !write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "health", "status": "ok" }),
                ) {
                    return Some(false);
                }
            }
            Some("translate") => {
                let Some(text) = value.get("text").and_then(Value::as_str) else {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                };
                if text.len() > MAX_TEXT_BYTES {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                }
                let request_id = value
                    .get("request_id")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if request_id.len() > MAX_REQUEST_ID_BYTES {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                    return None;
                }
                let translated = translations.get(text).map(String::as_str).unwrap_or(text);
                if !write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "translation", "request_id": request_id, "text": translated }),
                ) {
                    return Some(false);
                }
            }
            Some("shutdown") => {
                let _ = write_frame(handle, json!({ "protocol": 1, "type": "shutdown_ack" }));
                return Some(true);
            }
            _ => {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                );
            }
        }
        None
    }

    fn handle_client(
        handle: HANDLE,
        expected_token: &str,
        translations: &HashMap<String, String>,
        stop_signal: &AtomicBool,
    ) -> bool {
        let mut handshaken = false;
        let handshake_deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        loop {
            let deadline = (!handshaken).then_some(handshake_deadline);
            let Some(frame) = read_frame(handle, stop_signal, deadline) else {
                return stop_signal.load(Ordering::Acquire);
            };
            let Ok(mut value) = serde_json::from_str::<Value>(&frame) else {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                );
                continue;
            };
            let action = handle_client_value(
                handle,
                expected_token,
                translations,
                &mut handshaken,
                &value,
            );
            zeroize_json_value(&mut value);
            if let Some(should_stop) = action {
                return should_stop;
            }
        }
    }

    fn zeroize_translations(translations: &mut HashMap<String, String>) {
        for (mut key, mut value) in translations.drain() {
            key.zeroize();
            value.zeroize();
        }
    }

    fn decrypt_artifact(mut artifact: ProviderArtifact) -> Result<HashMap<String, String>, String> {
        let result = (|| {
            if artifact.payload.algorithm != "aes-256-gcm" {
                return Err("unsupported translation artifact algorithm".to_string());
            }
            let ciphertext = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.ciphertext_base64)
                    .map_err(|_| "invalid translation ciphertext".to_string())?,
            );
            let key = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.key_base64)
                    .map_err(|_| "invalid translation key".to_string())?,
            );
            let nonce = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.payload.nonce)
                    .map_err(|_| "invalid translation nonce".to_string())?,
            );
            let auth_tag = Zeroizing::new(
                URL_SAFE_NO_PAD
                    .decode(&artifact.payload.auth_tag)
                    .map_err(|_| "invalid translation auth tag".to_string())?,
            );
            if key.len() != 32
                || nonce.len() != 12
                || auth_tag.len() != 16
                || artifact.payload.size != ciphertext.len()
            {
                return Err("invalid translation artifact dimensions".to_string());
            }
            let hash = format!("{:x}", Sha256::digest(&ciphertext));
            if hash != artifact.payload.ciphertext_sha256 {
                return Err("translation artifact hash mismatch".to_string());
            }
            let cipher = Aes256Gcm::new_from_slice(&key)
                .map_err(|_| "invalid translation key".to_string())?;
            let authenticated_ciphertext =
                Zeroizing::new([ciphertext.as_slice(), auth_tag.as_slice()].concat());
            let plaintext = Zeroizing::new(
                cipher
                    .decrypt(Nonce::from_slice(&nonce), authenticated_ciphertext.as_ref())
                    .map_err(|_| "translation artifact authentication failed".to_string())?,
            );
            serde_json::from_slice(&plaintext)
                .map_err(|_| "translation artifact payload is invalid".to_string())
        })();
        artifact.ciphertext_base64.zeroize();
        artifact.key_base64.zeroize();
        artifact.payload.algorithm.zeroize();
        artifact.payload.nonce.zeroize();
        artifact.payload.auth_tag.zeroize();
        artifact.payload.ciphertext_sha256.zeroize();
        result
    }

    pub fn start(
        session_token: Zeroizing<String>,
        artifact: ProviderArtifact,
        stop_signal: Arc<AtomicBool>,
    ) -> Result<ProviderHandle, String> {
        if session_token.trim().is_empty() {
            return Err("session token is required".to_string());
        }
        let translations = decrypt_artifact(artifact)?;
        let pipe_name = format!(r"\\.\pipe\lumatl-{}", uuid_seed(&session_token));
        let thread_pipe_name = pipe_name.clone();
        let thread_stop_signal = stop_signal.clone();
        thread::spawn(move || {
            let mut session_token = session_token;
            let mut translations = translations;
            loop {
                if thread_stop_signal.load(Ordering::Acquire) {
                    break;
                }
                let name = wide(&thread_pipe_name);
                let handle = unsafe {
                    CreateNamedPipeW(
                        name.as_ptr(),
                        PIPE_ACCESS_DUPLEX,
                        PIPE_TYPE_BYTE
                            | PIPE_READMODE_BYTE
                            | PIPE_WAIT
                            | PIPE_REJECT_REMOTE_CLIENTS,
                        1,
                        64 * 1024,
                        64 * 1024,
                        1000,
                        null_mut(),
                    )
                };
                if handle == INVALID_HANDLE_VALUE {
                    break;
                }
                let connected = unsafe {
                    ConnectNamedPipe(handle, null_mut()) != 0
                        || GetLastError() == ERROR_PIPE_CONNECTED
                };
                if connected {
                    let should_stop =
                        handle_client(handle, &session_token, &translations, &thread_stop_signal);
                    unsafe {
                        DisconnectNamedPipe(handle);
                        CloseHandle(handle);
                    }
                    if should_stop || thread_stop_signal.load(Ordering::Acquire) {
                        break;
                    }
                } else {
                    unsafe {
                        CloseHandle(handle);
                    }
                }
            }
            zeroize_translations(&mut translations);
            session_token.zeroize();
        });
        Ok(ProviderHandle {
            pipe_name,
            protocol: 1,
            stop_signal,
        })
    }

    fn uuid_seed(token: &str) -> String {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};
        use std::time::{SystemTime, UNIX_EPOCH};
        let mut hasher = DefaultHasher::new();
        token.hash(&mut hasher);
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
            .hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }

    #[cfg(test)]
    mod zeroization_tests {
        use super::zeroize_json_value;
        use serde_json::json;

        #[test]
        fn wipes_nested_protocol_strings() {
            let mut frame = json!({
                "session_token": "provider-secret",
                "text": "private source",
                "nested": ["private translation"],
                "protocol": 1,
            });

            zeroize_json_value(&mut frame);

            assert_eq!(frame["session_token"], "");
            assert_eq!(frame["text"], "");
            assert_eq!(frame["nested"][0], "");
            assert_eq!(frame["protocol"], 1);
        }
    }
}

#[cfg(not(windows))]
mod windows_provider {
    use super::{ProviderArtifact, ProviderHandle};
    use std::sync::{atomic::AtomicBool, Arc};

    pub fn start(
        _session_token: Zeroizing<String>,
        _artifact: ProviderArtifact,
        _stop_signal: Arc<AtomicBool>,
    ) -> Result<ProviderHandle, String> {
        Err("named pipe provider is supported by the Windows desktop build".to_string())
    }
}

pub fn start(
    session_token: Zeroizing<String>,
    artifact: ProviderArtifact,
) -> Result<ProviderHandle, String> {
    let stop_signal = Arc::new(AtomicBool::new(false));
    windows_provider::start(session_token, artifact, stop_signal)
}
