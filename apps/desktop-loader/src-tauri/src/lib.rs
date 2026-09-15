use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::env;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

mod provider;

#[derive(Serialize)]
struct RuntimeInfo {
    provider: &'static str,
    strategy: &'static str,
    translation_files_written: bool,
}

#[tauri::command]
fn runtime_info() -> RuntimeInfo {
    RuntimeInfo {
        provider: "LumaTL local provider",
        strategy: "renpy_memory_provider",
        translation_files_written: false,
    }
}

#[derive(Serialize, Clone)]
struct DiscoveryCandidate {
    path: String,
    source: String,
    label: String,
    confidence: String,
    detected_version: Option<String>,
    fingerprint: Option<String>,
}

#[derive(Serialize)]
struct VerificationResult {
    accepted: bool,
    path: String,
    reasons: Vec<String>,
    detected_version: Option<String>,
    fingerprint: Option<String>,
    executables: Vec<String>,
}

fn has_renpy_signal(path: &Path) -> bool {
    let game_dir = path.join("game");
    if !game_dir.is_dir() {
        return false;
    }
    let script_signal = fs::read_dir(&game_dir)
        .map(|entries| {
            entries.flatten().any(|entry| {
                entry
                    .file_type()
                    .map(|kind| kind.is_file())
                    .unwrap_or(false)
                    && entry
                        .path()
                        .extension()
                        .and_then(|value| value.to_str())
                        .map(|value| {
                            matches!(
                                value.to_ascii_lowercase().as_str(),
                                "rpa" | "rpy" | "rpyc" | "py"
                            )
                        })
                        .unwrap_or(false)
            })
        })
        .unwrap_or(false);
    let executable_signal = fs::read_dir(path)
        .map(|entries| {
            entries.flatten().any(|entry| {
                entry
                    .file_type()
                    .map(|kind| kind.is_file())
                    .unwrap_or(false)
                    && entry
                        .path()
                        .extension()
                        .and_then(|value| value.to_str())
                        .map(|value| matches!(value.to_ascii_lowercase().as_str(), "exe" | "sh"))
                        .unwrap_or(false)
            })
        })
        .unwrap_or(false);
    script_signal || executable_signal
}

fn detected_version(path: &Path) -> Option<String> {
    [
        path.join("version.txt"),
        path.join("game").join("version.txt"),
    ]
    .iter()
    .find_map(|candidate| fs::read_to_string(candidate).ok())
    .and_then(|content| {
        let mut current = String::new();
        for character in content.chars() {
            if character.is_ascii_digit() || character == '.' {
                current.push(character);
            } else if !current.is_empty() {
                break;
            }
        }
        let trimmed = current.trim_matches('.').to_string();
        (!trimmed.is_empty()).then_some(trimmed)
    })
}

fn fingerprint(path: &Path) -> Option<String> {
    let mut entries = Vec::new();
    let game_dir = path.join("game");
    for entry in fs::read_dir(&game_dir).ok()?.flatten() {
        let metadata = entry.metadata().ok()?;
        entries.push(format!(
            "{}:{}",
            entry.file_name().to_string_lossy(),
            metadata.len()
        ));
    }
    entries.sort();
    let mut hasher = DefaultHasher::new();
    entries.join("\n").hash(&mut hasher);
    Some(format!("{:016x}", hasher.finish()))
}

fn executables(path: &Path) -> Vec<String> {
    fs::read_dir(path)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| {
                    let is_file = entry
                        .file_type()
                        .map(|kind| kind.is_file())
                        .unwrap_or(false);
                    let is_executable = entry
                        .path()
                        .extension()
                        .and_then(|value| value.to_str())
                        .map(|value| matches!(value.to_ascii_lowercase().as_str(), "exe" | "sh"))
                        .unwrap_or(false);
                    (is_file && is_executable).then(|| entry.path().to_string_lossy().to_string())
                })
                .collect()
        })
        .unwrap_or_default()
}

fn candidate(path: &Path, source: &str, label: &str) -> Option<DiscoveryCandidate> {
    if !path.is_dir() || !has_renpy_signal(path) {
        return None;
    }
    Some(DiscoveryCandidate {
        path: path.to_string_lossy().to_string(),
        source: source.to_string(),
        label: label.to_string(),
        confidence: if source == "default_location" {
            "medium"
        } else {
            "high"
        }
        .to_string(),
        detected_version: detected_version(path),
        fingerprint: fingerprint(path),
    })
}

fn discovery_roots() -> Vec<(PathBuf, &'static str, &'static str)> {
    let mut roots = Vec::new();
    for (variable, label) in [("PROGRAMFILES(X86)", "Steam"), ("PROGRAMFILES", "Steam")] {
        if let Ok(base) = env::var(variable) {
            roots.push((
                PathBuf::from(base).join("Steam/steamapps/common"),
                "platform_manifest",
                label,
            ));
        }
    }
    if let Ok(base) = env::var("PROGRAMFILES") {
        roots.push((
            PathBuf::from(base.clone()).join("GOG Galaxy/Games"),
            "platform_manifest",
            "GOG Galaxy",
        ));
        roots.push((
            PathBuf::from(base).join("Epic Games"),
            "platform_manifest",
            "Epic Games",
        ));
    }
    if let Ok(base) = env::var("LOCALAPPDATA") {
        roots.push((
            PathBuf::from(base).join("Programs"),
            "default_location",
            "Local programs",
        ));
    }
    if let Ok(base) = env::var("USERPROFILE") {
        roots.push((
            PathBuf::from(base).join("Games"),
            "default_location",
            "User Games",
        ));
    }
    roots
}

#[tauri::command]
fn discover_game_candidates() -> Vec<DiscoveryCandidate> {
    let mut results = Vec::new();
    for (root, source, label) in discovery_roots() {
        if let Some(found) = candidate(&root, source, label) {
            results.push(found);
            continue;
        }
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                if let Some(found) = candidate(&entry.path(), source, label) {
                    results.push(found);
                }
            }
        }
    }
    results.sort_by(|left, right| left.path.to_lowercase().cmp(&right.path.to_lowercase()));
    results.dedup_by(|left, right| left.path.eq_ignore_ascii_case(&right.path));
    results
}

#[tauri::command]
fn verify_game_folder(path: String, expected_version: Option<String>) -> VerificationResult {
    let root = PathBuf::from(&path);
    let mut reasons = Vec::new();
    if !root.is_dir() {
        reasons.push("game folder does not exist".to_string());
    }
    if !root.join("game").is_dir() {
        reasons.push("missing game directory".to_string());
    }
    if root.is_dir() && !has_renpy_signal(&root) {
        reasons.push("no Ren'Py archive, script or executable detected".to_string());
    }
    let version = detected_version(&root);
    if let Some(expected) = expected_version {
        if version.as_deref() != Some(expected.trim().trim_start_matches('v')) {
            reasons.push("game version does not match the selected title version".to_string());
        }
    }
    VerificationResult {
        accepted: reasons.is_empty(),
        path,
        reasons,
        detected_version: version,
        fingerprint: root.is_dir().then(|| fingerprint(&root)).flatten(),
        executables: executables(&root),
    }
}

#[tauri::command]
fn device_fingerprint() -> String {
    let mut hasher = DefaultHasher::new();
    env::var("COMPUTERNAME")
        .unwrap_or_default()
        .hash(&mut hasher);
    env::var("USERNAME").unwrap_or_default().hash(&mut hasher);
    "lumatl-device-".to_string() + &format!("{:016x}", hasher.finish())
}

#[tauri::command]
fn start_provider(session_token: String) -> Result<provider::ProviderHandle, String> {
    provider::start(session_token)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            runtime_info,
            discover_game_candidates,
            verify_game_folder,
            device_fingerprint,
            start_provider
        ])
        .run(tauri::generate_context!())
        .expect("error while running LumaTL");
}
