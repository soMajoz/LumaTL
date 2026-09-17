use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::hash_map::DefaultHasher;
use std::env;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

mod provider;
mod update;

#[derive(Serialize)]
struct RuntimeInfo {
    launcher_version: &'static str,
    adapter_id: &'static str,
    adapter_version: &'static str,
    provider: &'static str,
    strategy: &'static str,
    translation_files_written: bool,
    injection: &'static str,
}

#[tauri::command]
fn runtime_info() -> RuntimeInfo {
    RuntimeInfo {
        launcher_version: env!("CARGO_PKG_VERSION"),
        adapter_id: "renpy-memory-provider",
        adapter_version: "1.0.0",
        provider: "LumaTL local provider",
        strategy: "renpy_memory_provider",
        translation_files_written: false,
        injection: "temporary_bootstrap_removed_after_exit",
    }
}

#[tauri::command]
fn check_loader_update(api_base_url: String) -> Result<update::LoaderUpdateCheck, String> {
    update::check(api_base_url)
}

#[tauri::command]
fn install_loader_update(api_base_url: String) -> Result<update::DownloadedLoaderUpdate, String> {
    update::install(api_base_url)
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

const LUMATL_BOOTSTRAP: &str =
    include_str!("../../../../packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy");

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
        let kind = if metadata.is_file() {
            metadata.len().to_string()
        } else {
            "dir".to_string()
        };
        entries.push(format!(
            "game/{}:{}",
            entry.file_name().to_string_lossy(),
            kind
        ));
    }
    for executable in executables(path) {
        let executable_path = PathBuf::from(&executable);
        let metadata = executable_path.metadata().ok()?;
        let relative = executable_path
            .strip_prefix(path)
            .ok()?
            .to_string_lossy()
            .replace('\\', "/");
        entries.push(format!("{}:{}", relative, metadata.len()));
    }
    entries.sort();
    Some(format!(
        "{:x}",
        Sha256::digest(entries.join("\n").as_bytes())
    ))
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

fn verify_game_folder_internal(
    path: &Path,
    expected_version: Option<&str>,
    expected_fingerprint: Option<&str>,
    expected_executable_names: &[String],
    required_relative_paths: &[String],
) -> VerificationResult {
    let mut reasons = Vec::new();
    if !path.is_dir() {
        reasons.push("game folder does not exist".to_string());
    }
    if !path.join("game").is_dir() {
        reasons.push("missing game directory".to_string());
    }
    if path.is_dir() && !has_renpy_signal(path) {
        reasons.push("no Ren'Py archive, script or executable detected".to_string());
    }
    let version = detected_version(path);
    if let Some(expected) = expected_version {
        if version.as_deref() != Some(expected.trim().trim_start_matches('v')) {
            reasons.push("game version does not match the selected title version".to_string());
        }
    }
    if !expected_executable_names.is_empty() {
        let actual_names: Vec<String> = executables(path)
            .iter()
            .filter_map(|value| Path::new(value).file_name())
            .map(|value| value.to_string_lossy().to_ascii_lowercase())
            .collect();
        if !expected_executable_names.iter().any(|expected| {
            actual_names
                .iter()
                .any(|actual| actual == &expected.to_ascii_lowercase())
        }) {
            reasons.push("no expected game executable was found".to_string());
        }
    }
    for relative in required_relative_paths {
        let relative_path = Path::new(relative);
        if relative_path.is_absolute()
            || relative_path
                .components()
                .any(|component| matches!(component, std::path::Component::ParentDir))
        {
            reasons.push(format!("invalid identity rule path: {relative}"));
            continue;
        }
        if !path.join(relative_path).exists() {
            reasons.push(format!("missing required game file: {relative}"));
        }
    }
    let actual_fingerprint = path.is_dir().then(|| fingerprint(path)).flatten();
    if let Some(expected) = expected_fingerprint {
        if actual_fingerprint.as_deref() != Some(expected) {
            reasons.push("game fingerprint changed since verification".to_string());
        }
    }
    VerificationResult {
        accepted: reasons.is_empty(),
        path: path.to_string_lossy().to_string(),
        reasons,
        detected_version: version,
        fingerprint: actual_fingerprint,
        executables: executables(path),
    }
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

fn parse_steam_library_paths(contents: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for line in contents.lines() {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("\"path\"") else {
            continue;
        };
        let Some(raw_path) = rest.split('"').find(|piece| !piece.trim().is_empty()) else {
            continue;
        };
        let mut normalized = raw_path.replace('/', "\\");
        while normalized.contains("\\\\") {
            normalized = normalized.replace("\\\\", "\\");
        }
        if !normalized.trim().is_empty() {
            paths.push(PathBuf::from(normalized).join("steamapps").join("common"));
        }
    }
    paths
}

fn steam_library_roots() -> Vec<(PathBuf, &'static str, &'static str)> {
    let mut roots = Vec::new();
    let mut manifests = Vec::new();
    for variable in ["PROGRAMFILES(X86)", "PROGRAMFILES"] {
        if let Ok(base) = env::var(variable) {
            manifests.push(PathBuf::from(base).join("Steam/steamapps/libraryfolders.vdf"));
        }
    }
    if let Ok(steam_path) = env::var("STEAM_PATH") {
        manifests.push(PathBuf::from(steam_path).join("steamapps/libraryfolders.vdf"));
    }
    for manifest in manifests {
        if let Ok(contents) = fs::read_to_string(manifest) {
            roots.extend(
                parse_steam_library_paths(&contents)
                    .into_iter()
                    .map(|path| (path, "platform_manifest", "Steam library")),
            );
        }
    }
    roots
}

fn discovery_roots(known_paths: &[String]) -> Vec<(PathBuf, &'static str, &'static str)> {
    let mut roots: Vec<(PathBuf, &'static str, &'static str)> = known_paths
        .iter()
        .filter(|path| !path.trim().is_empty())
        .map(|path| {
            (
                PathBuf::from(path),
                "known_installation",
                "Previously confirmed installation",
            )
        })
        .collect();
    roots.extend(steam_library_roots());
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
fn discover_game_candidates(known_paths: Option<Vec<String>>) -> Vec<DiscoveryCandidate> {
    let mut results = Vec::new();
    let known_paths = known_paths.unwrap_or_default();
    for (root, source, label) in discovery_roots(&known_paths) {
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
fn verify_game_folder(
    path: String,
    expected_version: Option<String>,
    expected_executable_names: Option<Vec<String>>,
    required_relative_paths: Option<Vec<String>>,
) -> VerificationResult {
    let root = PathBuf::from(&path);
    verify_game_folder_internal(
        &root,
        expected_version.as_deref(),
        None,
        expected_executable_names.as_deref().unwrap_or_default(),
        required_relative_paths.as_deref().unwrap_or_default(),
    )
}

#[derive(Serialize)]
struct InstallationHandle {
    id: String,
}

#[tauri::command]
fn register_game_installation(
    api_base_url: String,
    access_token: String,
    device_id: String,
    game_id: String,
    game_path: String,
    executable: String,
    expected_version: String,
    expected_fingerprint: String,
    _expected_executable_names: Option<Vec<String>>,
    _required_relative_paths: Option<Vec<String>>,
) -> Result<InstallationHandle, String> {
    let identity = provider::fetch_game_identity(&api_base_url, &access_token, &game_id)?;
    if identity.game_id != game_id {
        return Err("game identity response does not match the selected title".to_string());
    }
    let executable_names = identity.identity_rules.executable_names;
    let required_paths = identity.identity_rules.required_files;
    let (root, executable_path) =
        canonicalize_launch_target(Path::new(&game_path), Path::new(&executable))?;
    let verification = verify_game_folder_internal(
        &root,
        Some(&expected_version),
        Some(&expected_fingerprint),
        &executable_names,
        &required_paths,
    );
    if !verification.accepted {
        return Err(verification.reasons.join("; "));
    }
    let installation = provider::register_installation(
        &api_base_url,
        &access_token,
        &game_id,
        &device_id,
        &root.to_string_lossy(),
        &executable_path.to_string_lossy(),
        verification
            .detected_version
            .as_deref()
            .ok_or_else(|| "verified game version is missing".to_string())?,
        verification
            .fingerprint
            .as_deref()
            .ok_or_else(|| "verified game fingerprint is missing".to_string())?,
    )?;
    Ok(InstallationHandle {
        id: installation.id,
    })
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

#[derive(Serialize)]
struct GameLaunchHandle {
    process_id: u32,
    bootstrap_path: String,
}

fn canonicalize_launch_target(
    root: &Path,
    executable: &Path,
) -> Result<(PathBuf, PathBuf), String> {
    let canonical_root =
        fs::canonicalize(root).map_err(|_| "game folder does not exist".to_string())?;
    let canonical_executable =
        fs::canonicalize(executable).map_err(|_| "game executable does not exist".to_string())?;
    if !canonical_executable.starts_with(&canonical_root) {
        return Err("game executable must be inside the verified game folder".to_string());
    }
    if canonical_executable
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case("exe"))
        != Some(true)
    {
        return Err("only Windows executables can be launched".to_string());
    }
    Ok((canonical_root, canonical_executable))
}

fn prepare_bootstrap(root: &Path) -> Result<PathBuf, String> {
    let bootstrap = root.join("game").join("zz_lumatl_bootstrap.rpy");
    let bootstrap_cache = root.join("game").join("zz_lumatl_bootstrap.rpyc");
    if bootstrap.exists() {
        let existing = fs::read_to_string(&bootstrap)
            .map_err(|_| "could not inspect an existing LumaTL bootstrap file".to_string())?;
        if existing != LUMATL_BOOTSTRAP {
            return Err("a non-LumaTL bootstrap file already exists in this game".to_string());
        }
        fs::remove_file(&bootstrap)
            .map_err(|_| "could not remove a stale LumaTL bootstrap file".to_string())?;
        let _ = fs::remove_file(&bootstrap_cache);
    } else if bootstrap_cache.exists() {
        return Err("a stale compiled LumaTL bootstrap cannot be verified safely".to_string());
    }
    fs::write(&bootstrap, LUMATL_BOOTSTRAP)
        .map_err(|_| "could not prepare the temporary Ren'Py bootstrap".to_string())?;
    Ok(bootstrap)
}

fn launch_game_internal(
    game_path: String,
    executable: String,
    provider: provider::ProviderHandle,
    pipe_name: String,
    session_token: String,
    expected_version: String,
    expected_fingerprint: Option<String>,
    expected_executable_names: Vec<String>,
    required_relative_paths: Vec<String>,
    api_base_url: String,
    access_token: String,
    launch_session_id: String,
) -> Result<GameLaunchHandle, String> {
    if !pipe_name.starts_with(r"\\.\pipe\") || session_token.trim().is_empty() {
        return Err("provider launch grant is invalid".to_string());
    }
    let (root, executable) =
        canonicalize_launch_target(Path::new(&game_path), Path::new(&executable))?;
    let verification = verify_game_folder_internal(
        &root,
        Some(&expected_version),
        expected_fingerprint.as_deref(),
        &expected_executable_names,
        &required_relative_paths,
    );
    if !verification.accepted {
        return Err(verification.reasons.join("; "));
    }

    let bootstrap = prepare_bootstrap(&root)?;
    let bootstrap_cache = root.join("game").join("zz_lumatl_bootstrap.rpyc");

    let mut child = match Command::new(&executable)
        .current_dir(&root)
        .env("LUMATL_PIPE_NAME", &pipe_name)
        .env("LUMATL_SESSION_TOKEN", &session_token)
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            let _ = fs::remove_file(&bootstrap);
            return Err(format!("could not start the game: {error}"));
        }
    };
    let process_id = child.id();
    let cleanup_bootstrap = bootstrap.clone();
    let cleanup_cache = bootstrap_cache.clone();
    let cleanup_provider = provider.clone();
    let provider_session_token = session_token.clone();
    thread::spawn(move || {
        provider::post_launch_event(
            &api_base_url,
            &access_token,
            &launch_session_id,
            "game_started",
            Some(&provider_session_token),
        );
        let mut missed_heartbeats = 0u8;
        let mut failed_lease = false;
        loop {
            match child.try_wait() {
                Ok(Some(_status)) => break,
                Ok(None) => {
                    thread::sleep(Duration::from_secs(30));
                    if provider::post_launch_event(
                        &api_base_url,
                        &access_token,
                        &launch_session_id,
                        "heartbeat",
                        Some(&provider_session_token),
                    ) {
                        missed_heartbeats = 0;
                    } else {
                        missed_heartbeats = missed_heartbeats.saturating_add(1);
                        if missed_heartbeats >= 3 {
                            let _ = child.kill();
                            provider::post_launch_event(
                                &api_base_url,
                                &access_token,
                                &launch_session_id,
                                "failed",
                                Some(&provider_session_token),
                            );
                            failed_lease = true;
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = fs::remove_file(cleanup_bootstrap);
        let _ = fs::remove_file(cleanup_cache);
        cleanup_provider.stop();
        if !failed_lease {
            provider::post_launch_event(
                &api_base_url,
                &access_token,
                &launch_session_id,
                "game_exited",
                Some(&provider_session_token),
            );
        }
    });

    Ok(GameLaunchHandle {
        process_id,
        bootstrap_path: bootstrap.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn launch_translated_game(
    api_base_url: String,
    access_token: String,
    launch_session_id: String,
    game_id: String,
    game_path: String,
    executable: String,
    game_version: String,
    fingerprint: Option<String>,
    _expected_executable_names: Option<Vec<String>>,
    _required_relative_paths: Option<Vec<String>>,
) -> Result<GameLaunchHandle, String> {
    let launch_identity =
        provider::fetch_launch_identity(&api_base_url, &access_token, &launch_session_id)?;
    if launch_identity.game_id != game_id {
        return Err("launch game identity does not match the selected title".to_string());
    }
    if launch_identity.game_version.trim().trim_start_matches('v')
        != game_version.trim().trim_start_matches('v')
    {
        return Err("launch game version does not match the server session".to_string());
    }
    let expected_executable_names = launch_identity.identity_rules.executable_names;
    let required_relative_paths = launch_identity.identity_rules.required_files;
    let (verified_root, _) =
        canonicalize_launch_target(Path::new(&game_path), Path::new(&executable))?;
    let verification = verify_game_folder_internal(
        &verified_root,
        Some(&game_version),
        fingerprint.as_deref(),
        &expected_executable_names,
        &required_relative_paths,
    );
    if !verification.accepted {
        return Err(verification.reasons.join("; "));
    }
    let grant = provider::fetch_provider_grant(&api_base_url, &access_token, &launch_session_id)?;
    let provider = match provider::start(
        grant.provider_session_token.clone(),
        grant.provider_artifact,
    ) {
        Ok(provider) => provider,
        Err(error) => {
            provider::post_launch_event(
                &api_base_url,
                &access_token,
                &launch_session_id,
                "failed",
                None,
            );
            return Err(error);
        }
    };
    provider::post_launch_event(
        &api_base_url,
        &access_token,
        &launch_session_id,
        "provider_started",
        Some(&grant.provider_session_token),
    );
    let provider_pipe_name = provider.pipe_name.clone();
    let provider_for_launch = provider.clone();
    match launch_game_internal(
        game_path,
        executable,
        provider_for_launch,
        provider_pipe_name,
        grant.provider_session_token,
        game_version,
        fingerprint,
        expected_executable_names,
        required_relative_paths,
        api_base_url.clone(),
        access_token.clone(),
        launch_session_id.clone(),
    ) {
        Ok(handle) => Ok(handle),
        Err(error) => {
            // The game never started, so the watcher cannot perform cleanup.
            // Stop the provider here to release the decrypted translation map.
            provider.stop();
            provider::post_launch_event(
                &api_base_url,
                &access_token,
                &launch_session_id,
                "failed",
                None,
            );
            Err(error)
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            runtime_info,
            check_loader_update,
            install_loader_update,
            discover_game_candidates,
            verify_game_folder,
            register_game_installation,
            device_fingerprint,
            launch_translated_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running LumaTL");
}

#[cfg(test)]
mod tests {
    use super::{parse_steam_library_paths, prepare_bootstrap, LUMATL_BOOTSTRAP};
    use std::fs::{create_dir_all, read_to_string, remove_dir_all, write};
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parses_user_steam_library_paths_without_scanning_other_roots() {
        let paths = parse_steam_library_paths(
            "\"libraryfolders\"\n\
            {\n\
                \"0\"\n\
                {\n\
                    \"path\" \"C:\\\\\\\\Program Files (x86)\\\\\\\\Steam\"\n\
                }\n\
                \"1\"\n\
                {\n\
                    \"path\" \"D:\\\\\\\\SteamLibrary\"\n\
                }\n\
            }",
        );
        assert_eq!(paths.len(), 2);
        assert_eq!(
            paths[1].to_string_lossy(),
            r"D:\SteamLibrary\steamapps\common"
        );
    }

    #[test]
    fn keeps_known_installations_as_bounded_direct_candidates() {
        let roots = super::discovery_roots(&[r"D:\Games\Aurora".to_string()]);
        assert_eq!(roots[0].0, PathBuf::from(r"D:\Games\Aurora"));
        assert_eq!(roots[0].1, "known_installation");
    }

    #[test]
    fn recovers_only_a_verified_stale_lumatl_bootstrap() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-bootstrap-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game")).unwrap();
        let bootstrap = root.join("game").join("zz_lumatl_bootstrap.rpy");
        let cache = root.join("game").join("zz_lumatl_bootstrap.rpyc");
        write(&bootstrap, LUMATL_BOOTSTRAP).unwrap();
        write(&cache, b"stale-cache").unwrap();
        let prepared = prepare_bootstrap(&root).unwrap();
        assert_eq!(read_to_string(prepared).unwrap(), LUMATL_BOOTSTRAP);
        assert!(!cache.exists());
        remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_to_remove_a_foreign_bootstrap_file() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-foreign-bootstrap-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game")).unwrap();
        let bootstrap = root.join("game").join("zz_lumatl_bootstrap.rpy");
        write(&bootstrap, b"foreign bootstrap").unwrap();
        assert!(prepare_bootstrap(&root).unwrap_err().contains("non-LumaTL"));
        assert_eq!(read_to_string(bootstrap).unwrap(), "foreign bootstrap");
        remove_dir_all(root).unwrap();
    }
}
