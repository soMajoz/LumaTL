use serde::Serialize;

#[derive(Serialize)]
pub struct ProviderHandle {
    pub pipe_name: String,
    pub protocol: u8,
}

#[cfg(windows)]
mod windows_provider {
    use super::ProviderHandle;
    use serde_json::{json, Value};
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;
    use std::thread;
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile, PIPE_ACCESS_DUPLEX};
    use windows_sys::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_MESSAGE,
        PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE, PIPE_WAIT,
    };

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value).encode_wide().chain(once(0)).collect()
    }

    fn read_frame(handle: HANDLE) -> Option<String> {
        let mut frame = Vec::new();
        loop {
            let mut byte = [0u8; 1];
            let mut read = 0u32;
            let ok = unsafe { ReadFile(handle, byte.as_mut_ptr(), 1, &mut read, null_mut()) };
            if ok == 0 || read == 0 {
                return None;
            }
            if byte[0] == b'\n' {
                return String::from_utf8(frame).ok();
            }
            frame.push(byte[0]);
            if frame.len() > 1024 * 1024 {
                return None;
            }
        }
    }

    fn write_frame(handle: HANDLE, value: Value) -> bool {
        let mut bytes = match serde_json::to_vec(&value) {
            Ok(value) => value,
            Err(_) => return false,
        };
        bytes.push(b'\n');
        let mut written = 0u32;
        unsafe {
            WriteFile(
                handle,
                bytes.as_ptr(),
                bytes.len() as u32,
                &mut written,
                null_mut(),
            ) != 0
                && written == bytes.len() as u32
        }
    }

    fn handle_client(handle: HANDLE, expected_token: &str) -> bool {
        while let Some(frame) = read_frame(handle) {
            let Ok(value) = serde_json::from_str::<Value>(&frame) else {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                );
                continue;
            };
            if value.get("protocol").and_then(Value::as_u64) != Some(1) {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "unsupported_protocol" }),
                );
                continue;
            }
            if value.get("session_token").and_then(Value::as_str) != Some(expected_token) {
                let _ = write_frame(
                    handle,
                    json!({ "protocol": 1, "type": "error", "code": "unauthorized" }),
                );
                return false;
            }
            match value.get("type").and_then(Value::as_str) {
                Some("hello") => {
                    if !write_frame(handle, json!({ "protocol": 1, "type": "hello_ack" })) {
                        return false;
                    }
                    if !write_frame(handle, json!({ "protocol": 1, "type": "ready" })) {
                        return false;
                    }
                }
                Some("health") => {
                    if !write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "health", "status": "ok" }),
                    ) {
                        return false;
                    }
                }
                Some("translate") => {
                    let Some(text) = value.get("text").and_then(Value::as_str) else {
                        let _ = write_frame(
                            handle,
                            json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                        );
                        continue;
                    };
                    let request_id = value
                        .get("request_id")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if !write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "translation", "request_id": request_id, "text": text }),
                    ) {
                        return false;
                    }
                }
                Some("shutdown") => {
                    let _ = write_frame(handle, json!({ "protocol": 1, "type": "shutdown_ack" }));
                    return true;
                }
                _ => {
                    let _ = write_frame(
                        handle,
                        json!({ "protocol": 1, "type": "error", "code": "invalid_frame" }),
                    );
                }
            }
        }
        false
    }

    pub fn start(session_token: String) -> Result<ProviderHandle, String> {
        if session_token.trim().is_empty() {
            return Err("session token is required".to_string());
        }
        let pipe_name = format!(r"\\.\pipe\lumatl-{}", uuid_seed(&session_token));
        let thread_pipe_name = pipe_name.clone();
        thread::spawn(move || loop {
            let name = wide(&thread_pipe_name);
            let handle = unsafe {
                CreateNamedPipeW(
                    name.as_ptr(),
                    PIPE_ACCESS_DUPLEX,
                    PIPE_TYPE_MESSAGE
                        | PIPE_READMODE_MESSAGE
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
                ConnectNamedPipe(handle, null_mut()) != 0 || GetLastError() == ERROR_PIPE_CONNECTED
            };
            if connected {
                let should_stop = handle_client(handle, &session_token);
                unsafe {
                    DisconnectNamedPipe(handle);
                    CloseHandle(handle);
                }
                if should_stop {
                    break;
                }
            } else {
                unsafe {
                    CloseHandle(handle);
                }
            }
        });
        Ok(ProviderHandle {
            pipe_name,
            protocol: 1,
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
}

#[cfg(not(windows))]
mod windows_provider {
    use super::ProviderHandle;

    pub fn start(_session_token: String) -> Result<ProviderHandle, String> {
        Err("named pipe provider is supported by the Windows desktop build".to_string())
    }
}

pub fn start(session_token: String) -> Result<ProviderHandle, String> {
    windows_provider::start(session_token)
}
