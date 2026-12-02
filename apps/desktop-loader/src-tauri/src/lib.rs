use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::hash_map::DefaultHasher;
use std::env;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{TrayIconBuilder, TrayIconEvent},
    Manager,
};
use zeroize::Zeroizing;

mod provider;
mod update;

const ADAPTER_RELEASE_SHA256: &str = match option_env!("LUMATL_RENPY_ADAPTER_RELEASE_SHA256") {
    Some(value) => value,
    None => "development-renpy-adapter-signature",
};

const GAME_PROCESS_POLL_INTERVAL: Duration = Duration::from_millis(100);
const HIDDEN_GAME_PROCESS_POLL_INTERVAL: Duration = Duration::from_millis(10);
const GAME_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
const GAME_STARTUP_GRACE_PERIOD: Duration = Duration::from_secs(2);

#[derive(Serialize)]
struct RuntimeInfo {
    launcher_version: &'static str,
    adapter_id: &'static str,
    adapter_version: &'static str,
    adapter_release_sha256: &'static str,
    provider_protocol: u8,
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
        adapter_release_sha256: ADAPTER_RELEASE_SHA256,
        provider_protocol: 1,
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
fn install_loader_update(
    app: tauri::AppHandle,
    api_base_url: String,
) -> Result<update::DownloadedLoaderUpdate, String> {
    let downloaded = update::download(api_base_url)?;
    let executable = std::env::current_exe()
        .map_err(|error| format!("could not locate the launcher: {error}"))?;
    update::schedule_install_and_relaunch(&downloaded, &executable)?;
    app.exit(0);
    Ok(downloaded)
}

#[tauri::command]
fn minimize_to_tray(window: tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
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
const THE_FIXER_UI_OVERLAY: &str = r##"image map_travel_frame = "lumatl_runtime_assets/map_travel_frame.webp"

style game_menu_label_text:
    size 60

style lumatl_navigation_button is navigation_button
style lumatl_navigation_button_text is navigation_button_text

style lumatl_navigation_button:
    background None
    hover_background "menuselect_hover"
    xsize 360
    ysize 67

style lumatl_navigation_button_text:
    font "BRLNSDB.TTF"
    size 46
    color "#fffaf5"
    hover_color "#fffaf5"
    selected_color "#fffaf5"
    outlines [(2, "#16070a99", 0, 1)]
    text_align 0.0
    xalign 0.0

screen navigation():
    vbox:
        style_prefix "navigation"
        xpos gui.navigation_xpos
        yalign 0.5
        spacing gui.navigation_spacing

        if main_menu:
            textbutton _("NEW GAME") style "lumatl_navigation_button" action Start()
        else:
            textbutton _("HISTORY") style "lumatl_navigation_button" action ShowMenu("history")
            textbutton _("SAVE GAME") style "lumatl_navigation_button" action ShowMenu("save")

        textbutton _("LOAD GAME") style "lumatl_navigation_button" action ShowMenu("load")
        textbutton _("OPTIONS") style "lumatl_navigation_button" action ShowMenu("preferences")

        if _in_replay:
            textbutton _("END REPLAY") style "lumatl_navigation_button" action EndReplay(confirm=True)
        elif not main_menu:
            textbutton _("MAIN MENU") style "lumatl_navigation_button" action MainMenu()

        if renpy.variant("pc") or (renpy.variant("web") and not renpy.variant("mobile")):
            textbutton _("CONTROLS") style "lumatl_navigation_button" action ShowMenu("help")

        # Keep the developer's Patreon button and artwork unchanged.
        imagebutton auto "patreon_%s" action OpenURL("https://www.patreon.com/SamTail")

        if renpy.variant("pc"):
            textbutton _("QUIT GAME") style "lumatl_navigation_button" action Quit(confirm=not main_menu)
"##;
const THE_FIXER_MAP_TRAVEL_FRAME: &[u8] =
    include_bytes!("../../../../packages/renpy-adapter/assets/the-fixer/map_travel_frame.webp");
const THE_FIXER_EMPTY_SLOT_BACKGROUND: &[u8] =
    include_bytes!("../../../../packages/renpy-adapter/assets/the-fixer/slot_idle_background.png");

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

fn parse_version_text(content: &str) -> Option<String> {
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
}

fn parse_script_version_text(content: &str) -> Option<String> {
    let trimmed = content.trim();
    let tuple = trimmed
        .strip_prefix('(')
        .and_then(|value| value.strip_suffix(')'))
        .unwrap_or(trimmed);
    let parts: Vec<&str> = tuple.split(',').map(str::trim).collect();
    if (2..=4).contains(&parts.len())
        && parts.iter().all(|part| {
            !part.is_empty() && part.chars().all(|character| character.is_ascii_digit())
        })
    {
        return Some(parts.join("."));
    }
    parse_version_text(content)
}

fn parse_renpy_options_version(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let lower = line.to_ascii_lowercase();
        if !lower.contains("define config.version") {
            return None;
        }
        let (_, value) = line.split_once('=')?;
        let value = value.trim();
        let quote = value.chars().next()?;
        if quote != '"' && quote != '\'' {
            return None;
        }
        let end = value[1..].find(quote)?;
        parse_version_text(&value[1..=end])
    })
}

fn detected_version(path: &Path) -> Option<String> {
    [
        path.join("version.txt"),
        path.join("game").join("version.txt"),
    ]
    .iter()
    .find_map(|candidate| fs::read_to_string(candidate).ok())
    .and_then(|content| parse_version_text(&content))
    .or_else(|| {
        fs::read_to_string(path.join("game").join("script_version.txt"))
            .ok()
            .and_then(|content| parse_script_version_text(&content))
    })
    .or_else(|| {
        [
            path.join("game").join("options.rpy"),
            path.join("game").join("script").join("options.rpy"),
        ]
        .iter()
        .find_map(|candidate| {
            fs::read_to_string(candidate)
                .ok()
                .and_then(|content| parse_renpy_options_version(&content))
        })
    })
}

#[cfg(windows)]
fn hide_process_windows(process_id: u32) {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, TRUE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, ShowWindow, SW_HIDE,
    };

    unsafe extern "system" fn hide_window_callback(window: HWND, process: LPARAM) -> i32 {
        let mut owner = 0u32;
        GetWindowThreadProcessId(window, &mut owner);
        if owner == process as u32 {
            ShowWindow(window, SW_HIDE);
        }
        TRUE
    }

    unsafe {
        EnumWindows(Some(hide_window_callback), process_id as LPARAM);
    }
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
        if !path.join(relative_path).is_file() {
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

const MAX_DISCOVERY_DEPTH: usize = 2;

fn scan_discovery_root(
    root: &Path,
    source: &str,
    label: &str,
    max_depth: usize,
) -> Vec<DiscoveryCandidate> {
    let mut results = Vec::new();
    let mut pending = vec![(root.to_path_buf(), 0usize)];
    while let Some((path, depth)) = pending.pop() {
        if let Some(found) = candidate(&path, source, label) {
            results.push(found);
            continue;
        }
        if depth >= max_depth {
            continue;
        }
        let Ok(entries) = fs::read_dir(path) else {
            continue;
        };
        for entry in entries.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                pending.push((entry.path(), depth + 1));
            }
        }
    }
    results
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
        results.extend(scan_discovery_root(
            &root,
            source,
            label,
            MAX_DISCOVERY_DEPTH,
        ));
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
    let access_token = Zeroizing::new(access_token);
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

#[tauri::command]
fn device_name() -> String {
    let computer_name = env::var("COMPUTERNAME").unwrap_or_default();
    let safe_name: String = computer_name
        .chars()
        .filter(|character| {
            character.is_ascii_alphanumeric() || matches!(*character, '-' | '_' | '.')
        })
        .take(48)
        .collect();
    if safe_name.is_empty() {
        "Windows desktop".to_string()
    } else {
        format!("Windows · {}", safe_name)
    }
}

#[derive(Serialize)]
struct GameLaunchHandle {
    process_id: u32,
    bootstrap_path: String,
}

fn normalize_windows_launch_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let value = path.to_string_lossy();
        if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = value.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

fn canonicalize_launch_target(
    root: &Path,
    executable: &Path,
) -> Result<(PathBuf, PathBuf), String> {
    let canonical_root = normalize_windows_launch_path(
        fs::canonicalize(root).map_err(|_| "game folder does not exist".to_string())?,
    );
    let canonical_executable = normalize_windows_launch_path(
        fs::canonicalize(executable).map_err(|_| "game executable does not exist".to_string())?,
    );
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

struct TheFixerUiOverlay {
    script_path: PathBuf,
    cache_path: PathBuf,
    asset_path: PathBuf,
    asset_directory: PathBuf,
    asset_created: bool,
    asset_directory_created: bool,
    slot_asset_path: PathBuf,
    slot_asset_created: bool,
    gui_directory: PathBuf,
    gui_directory_created: bool,
    slot_button_directory: PathBuf,
    slot_button_directory_created: bool,
}

impl TheFixerUiOverlay {
    fn cleanup(&self) {
        let _ = fs::remove_file(&self.script_path);
        let _ = fs::remove_file(&self.cache_path);
        if self.asset_created {
            let _ = fs::remove_file(&self.asset_path);
        }
        if self.asset_directory_created {
            let _ = fs::remove_dir(&self.asset_directory);
        }
        if self.slot_asset_created
            && fs::read(&self.slot_asset_path).ok().as_deref()
                == Some(THE_FIXER_EMPTY_SLOT_BACKGROUND)
        {
            let _ = fs::remove_file(&self.slot_asset_path);
        }
        if self.slot_button_directory_created {
            let _ = fs::remove_dir(&self.slot_button_directory);
        }
        if self.gui_directory_created {
            let _ = fs::remove_dir(&self.gui_directory);
        }
    }
}

fn prepare_the_fixer_ui_overlay(root: &Path) -> Result<TheFixerUiOverlay, String> {
    let game = root.join("game");
    let script_path = game.join("zz_lumatl_thefixer_ui.rpy");
    let cache_path = game.join("zz_lumatl_thefixer_ui.rpyc");
    let asset_directory = game.join("lumatl_runtime_assets");
    let asset_path = asset_directory.join("map_travel_frame.webp");
    let gui_directory = game.join("gui");
    let slot_button_directory = gui_directory.join("button");
    let slot_asset_path = slot_button_directory.join("slot_idle_background.png");
    let recovered_stale_overlay = if script_path.exists() {
        let existing = fs::read_to_string(&script_path)
            .map_err(|_| "could not inspect an existing The Fixer UI overlay".to_string())?;
        if existing != THE_FIXER_UI_OVERLAY {
            return Err(
                "a non-LumaTL The Fixer UI overlay already exists in this game".to_string(),
            );
        }
        fs::remove_file(&script_path)
            .map_err(|_| "could not remove a stale The Fixer UI overlay".to_string())?;
        let _ = fs::remove_file(&cache_path);
        true
    } else if cache_path.exists() {
        return Err("a stale compiled The Fixer UI overlay cannot be verified safely".to_string());
    } else {
        false
    };

    let asset_directory_created = !asset_directory.exists();
    let asset_created = if asset_path.exists() {
        let existing = fs::read(&asset_path)
            .map_err(|_| "could not inspect an existing The Fixer UI asset".to_string())?;
        if existing != THE_FIXER_MAP_TRAVEL_FRAME {
            return Err(
                "a different map travel frame already exists in the LumaTL asset folder"
                    .to_string(),
            );
        }
        if recovered_stale_overlay {
            true
        } else {
            false
        }
    } else {
        true
    };
    let slot_asset_created = if slot_asset_path.exists() {
        let existing = fs::read(&slot_asset_path)
            .map_err(|_| "could not inspect the save-slot background asset".to_string())?;
        if existing != THE_FIXER_EMPTY_SLOT_BACKGROUND {
            return Err("a different save-slot background already exists in this game".to_string());
        }
        recovered_stale_overlay
    } else {
        true
    };
    let gui_directory_created = !gui_directory.exists();
    let slot_button_directory_created = !slot_button_directory.exists();

    let overlay = TheFixerUiOverlay {
        script_path,
        cache_path,
        asset_path,
        asset_directory,
        asset_created,
        asset_directory_created,
        slot_asset_path,
        slot_asset_created,
        gui_directory,
        gui_directory_created,
        slot_button_directory,
        slot_button_directory_created,
    };

    if asset_created {
        if let Err(error) = fs::create_dir_all(&overlay.asset_directory)
            .and_then(|()| fs::write(&overlay.asset_path, THE_FIXER_MAP_TRAVEL_FRAME))
        {
            overlay.cleanup();
            return Err(format!("could not prepare The Fixer UI asset: {error}"));
        }
    }

    if slot_asset_created {
        if let Err(error) = fs::create_dir_all(&overlay.slot_button_directory)
            .and_then(|()| fs::write(&overlay.slot_asset_path, THE_FIXER_EMPTY_SLOT_BACKGROUND))
        {
            overlay.cleanup();
            return Err(format!(
                "could not prepare the translated save-slot background: {error}"
            ));
        }
    }

    if let Err(error) = fs::write(&overlay.script_path, THE_FIXER_UI_OVERLAY) {
        overlay.cleanup();
        return Err(format!("could not prepare The Fixer UI overlay: {error}"));
    }

    Ok(overlay)
}

fn is_the_fixer_executable_set(expected_executable_names: &[String]) -> bool {
    expected_executable_names.iter().any(|name| {
        name.eq_ignore_ascii_case("TheFixer.exe") || name.eq_ignore_ascii_case("TheFixer-32.exe")
    })
}

fn wait_for_game_exit(
    child: &mut Child,
    mut heartbeat: impl FnMut() -> bool,
    mut on_lease_failure: impl FnMut(&mut Child),
    mut keep_window_hidden: impl FnMut(),
    process_poll_interval: Duration,
    heartbeat_interval: Duration,
) -> (&'static str, bool) {
    let mut missed_heartbeats = 0u8;
    let mut failed_lease = false;
    let mut terminal_stage = "game_exited";
    let mut next_heartbeat = Instant::now() + heartbeat_interval;

    loop {
        keep_window_hidden();
        match child.try_wait() {
            Ok(Some(_status)) => break,
            Ok(None) => {
                if Instant::now() >= next_heartbeat {
                    next_heartbeat = Instant::now() + heartbeat_interval;
                    if heartbeat() {
                        missed_heartbeats = 0;
                    } else {
                        missed_heartbeats = missed_heartbeats.saturating_add(1);
                        if missed_heartbeats >= 3 {
                            on_lease_failure(child);
                            let _ = child.kill();
                            let _ = child.wait();
                            failed_lease = true;
                            break;
                        }
                    }
                }
                thread::sleep(process_poll_interval);
            }
            Err(_) => {
                // A failed wait is not evidence that the game exited. Kill
                // the child defensively and close the launch as failed so
                // the server does not record a false clean exit.
                let _ = child.kill();
                let _ = child.wait();
                terminal_stage = "failed";
                break;
            }
        }
    }

    (terminal_stage, failed_lease)
}

fn wait_for_game_startup(child: &mut Child, grace_period: Duration) -> Result<(), String> {
    let deadline = Instant::now() + grace_period;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let code = status
                    .code()
                    .map(|value| value.to_string())
                    .unwrap_or_else(|| "unknown".to_string());
                return Err(format!("game process exited during startup (code {code})"));
            }
            Ok(None) if Instant::now() >= deadline => return Ok(()),
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(error) => return Err(format!("could not inspect game startup: {error}")),
        }
    }
}

fn launch_game_internal(
    game_path: String,
    executable: String,
    provider: provider::ProviderHandle,
    pipe_name: String,
    session_token: Zeroizing<String>,
    expected_version: String,
    expected_fingerprint: Option<String>,
    expected_executable_names: Vec<String>,
    required_relative_paths: Vec<String>,
    api_base_url: String,
    access_token: Zeroizing<String>,
    launch_session_id: String,
    hide_window: bool,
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
    let the_fixer_ui_overlay = if is_the_fixer_executable_set(&expected_executable_names) {
        match prepare_the_fixer_ui_overlay(&root) {
            Ok(overlay) => Some(overlay),
            Err(error) => {
                let _ = fs::remove_file(&bootstrap);
                let _ = fs::remove_file(&bootstrap_cache);
                return Err(error);
            }
        }
    } else {
        None
    };

    let mut command = Command::new(&executable);
    command
        .current_dir(&root)
        .env("LUMATL_PIPE_NAME", &pipe_name)
        .env("LUMATL_SESSION_TOKEN", session_token.as_str());
    #[cfg(windows)]
    if hide_window {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let _ = fs::remove_file(&bootstrap);
            if let Some(overlay) = &the_fixer_ui_overlay {
                overlay.cleanup();
            }
            return Err(format!("could not start the game: {error}"));
        }
    };
    if let Err(error) = wait_for_game_startup(&mut child, GAME_STARTUP_GRACE_PERIOD) {
        let _ = fs::remove_file(&bootstrap);
        if let Some(overlay) = &the_fixer_ui_overlay {
            overlay.cleanup();
        }
        return Err(error);
    }
    let process_id = child.id();
    #[cfg(windows)]
    if hide_window {
        hide_process_windows(process_id);
    }
    let cleanup_bootstrap = bootstrap.clone();
    let cleanup_cache = bootstrap_cache.clone();
    let cleanup_the_fixer_ui_overlay = the_fixer_ui_overlay;
    let cleanup_provider = provider.clone();
    let provider_session_token = session_token.clone();
    thread::spawn(move || {
        provider::post_launch_event(
            &api_base_url,
            &access_token,
            &launch_session_id,
            "game_started",
            Some(provider_session_token.as_str()),
        );
        let (terminal_stage, failed_lease) = wait_for_game_exit(
            &mut child,
            || {
                provider::post_launch_event(
                    &api_base_url,
                    &access_token,
                    &launch_session_id,
                    "heartbeat",
                    Some(provider_session_token.as_str()),
                )
            },
            |child| {
                let _ = child.kill();
                provider::post_launch_event(
                    &api_base_url,
                    &access_token,
                    &launch_session_id,
                    "failed",
                    Some(provider_session_token.as_str()),
                );
            },
            || {
                #[cfg(windows)]
                if hide_window {
                    hide_process_windows(process_id);
                }
            },
            if hide_window {
                HIDDEN_GAME_PROCESS_POLL_INTERVAL
            } else {
                GAME_PROCESS_POLL_INTERVAL
            },
            GAME_HEARTBEAT_INTERVAL,
        );
        let _ = fs::remove_file(cleanup_bootstrap);
        let _ = fs::remove_file(cleanup_cache);
        if let Some(overlay) = cleanup_the_fixer_ui_overlay {
            overlay.cleanup();
        }
        cleanup_provider.stop();
        if !failed_lease {
            provider::post_launch_event(
                &api_base_url,
                &access_token,
                &launch_session_id,
                terminal_stage,
                Some(provider_session_token.as_str()),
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
    hide_window: Option<bool>,
) -> Result<GameLaunchHandle, String> {
    let hide_window = hide_window.unwrap_or(false);
    let access_token = Zeroizing::new(access_token);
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
    let provider_session_token = Zeroizing::new(grant.provider_session_token);
    let provider = match provider::start(provider_session_token.clone(), grant.provider_artifact) {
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
        Some(provider_session_token.as_str()),
    );
    let provider_pipe_name = provider.pipe_name.clone();
    let provider_for_launch = provider.clone();
    match launch_game_internal(
        game_path,
        executable,
        provider_for_launch,
        provider_pipe_name,
        provider_session_token,
        game_version,
        fingerprint,
        expected_executable_names,
        required_relative_paths,
        api_base_url.clone(),
        access_token.clone(),
        launch_session_id.clone(),
        hide_window,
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
    #[cfg(windows)]
    if let Some(preferred_launcher) = update::preferred_user_launcher_for_current_process() {
        if Command::new(preferred_launcher).spawn().is_ok() {
            return;
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let show_launcher =
                MenuItemBuilder::with_id("show-launcher", "Открыть Лаунчер").build(app)?;
            let quit_launcher = MenuItemBuilder::with_id("quit-launcher", "Выйти").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&show_launcher, &quit_launcher])
                .build()?;

            TrayIconBuilder::new()
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .expect("launcher icon is configured"),
                )
                .menu(&menu)
                .tooltip("LumaTL · Лаунчер")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show-launcher" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit-launcher" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::DoubleClick { .. } = event {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            runtime_info,
            check_loader_update,
            install_loader_update,
            minimize_to_tray,
            discover_game_candidates,
            verify_game_folder,
            register_game_installation,
            device_fingerprint,
            device_name,
            launch_translated_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running LumaTL");
}

#[cfg(test)]
mod tests {
    use super::{
        is_the_fixer_executable_set, launch_game_internal, launch_translated_game,
        parse_steam_library_paths, prepare_bootstrap, prepare_the_fixer_ui_overlay,
        verify_game_folder_internal, LUMATL_BOOTSTRAP, THE_FIXER_EMPTY_SLOT_BACKGROUND,
        THE_FIXER_MAP_TRAVEL_FRAME, THE_FIXER_UI_OVERLAY,
    };
    use std::fs::{copy, create_dir_all, read_to_string, remove_dir_all, write};
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::{Path, PathBuf};
    use std::process::Stdio;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
    use zeroize::Zeroizing;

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
    fn discovers_games_two_levels_below_a_bounded_root() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-discovery-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let game = root.join("publisher").join("aurora");
        create_dir_all(game.join("game")).unwrap();
        write(
            game.join("game").join("script.rpy"),
            b"label start:\n    pass\n",
        )
        .unwrap();

        let candidates = super::scan_discovery_root(&root, "default_location", "User Games", 2);
        assert_eq!(candidates.len(), 1);
        assert_eq!(PathBuf::from(&candidates[0].path), game);

        remove_dir_all(root).unwrap();
    }

    #[test]
    fn discovery_does_not_scan_beyond_its_configured_depth() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-discovery-depth-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let game = root.join("publisher").join("collection").join("aurora");
        create_dir_all(game.join("game")).unwrap();
        write(
            game.join("game").join("script.rpy"),
            b"label start:\n    pass\n",
        )
        .unwrap();

        let candidates = super::scan_discovery_root(&root, "default_location", "User Games", 2);
        assert!(candidates.is_empty());

        remove_dir_all(root).unwrap();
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

    #[test]
    fn prepares_and_cleans_the_fixer_ui_asset_overlay() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-thefixer-ui-overlay-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game")).unwrap();

        let overlay = prepare_the_fixer_ui_overlay(&root).unwrap();
        assert_eq!(
            read_to_string(&overlay.script_path).unwrap(),
            THE_FIXER_UI_OVERLAY
        );
        assert!(THE_FIXER_UI_OVERLAY.contains("screen navigation():"));
        assert!(THE_FIXER_UI_OVERLAY.contains("textbutton _(\"NEW GAME\")"));
        assert!(THE_FIXER_UI_OVERLAY.contains("imagebutton auto \"patreon_%s\""));
        assert_eq!(
            std::fs::read(&overlay.asset_path).unwrap(),
            THE_FIXER_MAP_TRAVEL_FRAME
        );
        assert_eq!(
            std::fs::read(&overlay.slot_asset_path).unwrap(),
            THE_FIXER_EMPTY_SLOT_BACKGROUND
        );
        overlay.cleanup();
        assert!(!root.join("game/zz_lumatl_thefixer_ui.rpy").exists());
        assert!(!root.join("game/zz_lumatl_thefixer_ui.rpyc").exists());
        assert!(!root
            .join("game/lumatl_runtime_assets/map_travel_frame.webp")
            .exists());
        assert!(!root.join("game/lumatl_runtime_assets").exists());
        assert!(!root
            .join("game/gui/button/slot_idle_background.png")
            .exists());
        assert!(!root.join("game/gui/button").exists());
        assert!(!root.join("game/gui").exists());

        remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_to_replace_a_user_save_slot_background() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-foreign-save-slot-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let slot_asset = root.join("game/gui/button/slot_idle_background.png");
        create_dir_all(slot_asset.parent().unwrap()).unwrap();
        write(&slot_asset, b"user asset").unwrap();

        let error = prepare_the_fixer_ui_overlay(&root)
            .err()
            .expect("a user-owned save-slot asset must not be overwritten");
        assert!(error.contains("different save-slot background"));
        assert_eq!(std::fs::read(&slot_asset).unwrap(), b"user asset");

        remove_dir_all(root).unwrap();
    }

    #[test]
    fn enables_thefixer_asset_overlay_only_for_its_executable_names() {
        assert!(is_the_fixer_executable_set(&[
            "TheFixer.exe".to_string(),
            "TheFixer-32.exe".to_string(),
        ]));
        assert!(is_the_fixer_executable_set(
            &["thefixer-32.EXE".to_string()]
        ));
        assert!(!is_the_fixer_executable_set(&[
            "OtherRenpyGame.exe".to_string()
        ]));
    }

    #[test]
    fn detects_exact_config_version_from_renpy_options() {
        assert_eq!(
            super::parse_renpy_options_version(
                "define config.name = \"Sample\"\ndefine config.version = \"0.3.6.34\"\n"
            ),
            Some("0.3.6.34".to_string())
        );
        assert_eq!(
            super::parse_renpy_options_version("define config.version = \"v0.22.1\" # exact\n"),
            Some("0.22.1".to_string())
        );
    }

    #[test]
    fn detects_tuple_version_from_script_version_marker() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-script-version-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game")).unwrap();
        write(root.join("game").join("script_version.txt"), "(7, 5, 3)\n").unwrap();

        assert_eq!(super::detected_version(&root), Some("7.5.3".to_string()));

        remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "manual QA only; set LUMATL_REAL_GAME_FIXTURES_DIR to authorized local copies"]
    fn verifies_authorized_real_renpy_fixture_copies() {
        let root = std::env::var("LUMATL_REAL_GAME_FIXTURES_DIR")
            .expect("set LUMATL_REAL_GAME_FIXTURES_DIR to the copied fixture root");
        let fixtures = [
            (
                "TheFixer-0.3.6.34-pc",
                "0.3.6.34",
                "TheFixer.exe",
                "game/options.rpy",
            ),
            (
                "CorruptedKingdoms-0.22.1-pc_Rus",
                "0.22.1",
                "CorruptedKingdoms.exe",
                "game/script/options.rpy",
            ),
        ];

        for (directory, version, executable, marker) in fixtures {
            let game_root = Path::new(&root).join(directory);
            let result = super::verify_game_folder_internal(
                &game_root,
                Some(version),
                None,
                &[executable.to_string()],
                &[marker.to_string()],
            );
            assert!(
                result.accepted,
                "fixture {directory} failed verification: {:?}",
                result.reasons
            );
            assert_eq!(result.detected_version.as_deref(), Some(version));
        }
    }

    #[cfg(windows)]
    struct LocalLaunchApi {
        address: String,
        events: Arc<Mutex<Vec<String>>>,
        stop: Arc<AtomicBool>,
        worker: Option<JoinHandle<()>>,
    }

    #[cfg(windows)]
    impl LocalLaunchApi {
        fn start(
            game_id: &str,
            provider_artifact: serde_json::Value,
            provider_token: &str,
        ) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("local QA API should bind");
            listener
                .set_nonblocking(true)
                .expect("local QA API should be nonblocking");
            let address = listener
                .local_addr()
                .expect("local QA API address")
                .to_string();
            let events = Arc::new(Mutex::new(Vec::new()));
            let worker_events = events.clone();
            let stop = Arc::new(AtomicBool::new(false));
            let worker_stop = stop.clone();
            let game_id = game_id.to_string();
            let provider_token = provider_token.to_string();
            let worker = std::thread::spawn(move || {
                while !worker_stop.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let Some((path, body)) = read_local_http_request(&mut stream) else {
                                continue;
                            };
                            let response = if path.ends_with("/identity") {
                                serde_json::json!({
                                    "game_id": game_id,
                                    "game_version": "7.5.3",
                                    "identity_rules": {
                                        "executable_names": ["TheFixer.exe", "TheFixer-32.exe"],
                                        "required_files": ["game/script_version.txt"]
                                    }
                                })
                            } else if path.ends_with("/provider-grant") {
                                serde_json::json!({
                                    "provider_session_token": provider_token,
                                    "provider_artifact": provider_artifact
                                })
                            } else if path.ends_with("/events") {
                                if let Ok(value) =
                                    serde_json::from_slice::<serde_json::Value>(&body)
                                {
                                    if let Some(stage) =
                                        value.get("stage").and_then(|value| value.as_str())
                                    {
                                        worker_events
                                            .lock()
                                            .expect("event lock")
                                            .push(stage.to_string());
                                    }
                                }
                                serde_json::Value::Null
                            } else {
                                serde_json::Value::Null
                            };
                            let status = if path.ends_with("/identity")
                                || path.ends_with("/provider-grant")
                                || path.ends_with("/events")
                            {
                                200
                            } else {
                                404
                            };
                            write_local_http_response(&mut stream, status, &response);
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                address,
                events,
                stop,
                worker: Some(worker),
            }
        }

        fn has_event(&self, stage: &str) -> bool {
            self.events
                .lock()
                .expect("event lock")
                .iter()
                .any(|event| event == stage)
        }
    }

    #[cfg(windows)]
    impl Drop for LocalLaunchApi {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Release);
            let _ = TcpStream::connect(&self.address);
            if let Some(worker) = self.worker.take() {
                let _ = worker.join();
            }
        }
    }

    #[cfg(windows)]
    fn read_local_http_request(stream: &mut TcpStream) -> Option<(String, Vec<u8>)> {
        stream
            .set_read_timeout(Some(Duration::from_millis(100)))
            .ok()?;
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut request = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            match stream.read(&mut chunk) {
                Ok(0) => return None,
                Ok(size) => request.extend_from_slice(&chunk[..size]),
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    if Instant::now() >= deadline {
                        return None;
                    }
                    continue;
                }
                Err(_) => return None,
            }
            let Some(header_end) = request.windows(4).position(|window| window == b"\r\n\r\n")
            else {
                if Instant::now() >= deadline {
                    return None;
                }
                continue;
            };
            let headers = String::from_utf8_lossy(&request[..header_end]);
            let content_length = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().ok())
                        .flatten()
                })
                .unwrap_or(0);
            if request.len() >= header_end + 4 + content_length {
                let path = headers
                    .lines()
                    .next()?
                    .split_whitespace()
                    .nth(1)?
                    .to_string();
                return Some((
                    path,
                    request[header_end + 4..header_end + 4 + content_length].to_vec(),
                ));
            }
            if Instant::now() >= deadline {
                return None;
            }
        }
    }

    #[cfg(windows)]
    fn write_local_http_response(stream: &mut TcpStream, status: u16, value: &serde_json::Value) {
        let body = if value.is_null() {
            Vec::new()
        } else {
            serde_json::to_vec(value).expect("QA API response JSON")
        };
        let reason = if status == 200 { "OK" } else { "Not Found" };
        let headers = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(headers.as_bytes());
        let _ = stream.write_all(&body);
    }

    #[cfg(windows)]
    fn encrypted_qa_translation_artifact(translations: &serde_json::Value) -> serde_json::Value {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};

        let plaintext = serde_json::to_vec(translations).expect("QA translation JSON");
        let key = [17u8; 32];
        let nonce = [19u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).expect("QA artifact key");
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), plaintext.as_ref())
            .expect("QA artifact encryption");
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        serde_json::json!({
            "ciphertext_base64": URL_SAFE_NO_PAD.encode(ciphertext),
            "key_base64": URL_SAFE_NO_PAD.encode(key),
            "payload": {
                "algorithm": "aes-256-gcm",
                "nonce": URL_SAFE_NO_PAD.encode(nonce),
                "auth_tag": URL_SAFE_NO_PAD.encode(&encrypted[ciphertext_len..]),
                "ciphertext_sha256": format!("{:x}", Sha256::digest(ciphertext)),
                "size": ciphertext.len()
            }
        })
    }

    #[cfg(windows)]
    struct RealGameCleanup {
        root: PathBuf,
        process_id: Option<u32>,
    }

    #[cfg(windows)]
    impl RealGameCleanup {
        fn stop_game(&mut self) {
            if let Some(process_id) = self.process_id.take() {
                let _ = std::process::Command::new("taskkill")
                    .args(["/PID", &process_id.to_string(), "/T", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }

        fn remove_probe(&self) {
            let game = self.root.join("game");
            for name in ["zz_lumatl_qa_probe.rpy", "zz_lumatl_qa_probe.rpyc"] {
                let _ = std::fs::remove_file(game.join(name));
            }
        }

        fn remove_the_fixer_ui_overlay(&self) {
            let game = self.root.join("game");
            let script = game.join("zz_lumatl_thefixer_ui.rpy");
            if std::fs::read_to_string(&script).ok().as_deref() == Some(THE_FIXER_UI_OVERLAY) {
                let _ = std::fs::remove_file(&script);
                let _ = std::fs::remove_file(game.join("zz_lumatl_thefixer_ui.rpyc"));
                let asset_directory = game.join("lumatl_runtime_assets");
                let asset = asset_directory.join("map_travel_frame.webp");
                if std::fs::read(&asset).ok().as_deref() == Some(THE_FIXER_MAP_TRAVEL_FRAME) {
                    let _ = std::fs::remove_file(asset);
                    let _ = std::fs::remove_dir(asset_directory);
                }
                let gui_directory = game.join("gui");
                let slot_button_directory = gui_directory.join("button");
                let slot_asset = slot_button_directory.join("slot_idle_background.png");
                if std::fs::read(&slot_asset).ok().as_deref()
                    == Some(THE_FIXER_EMPTY_SLOT_BACKGROUND)
                {
                    let _ = std::fs::remove_file(slot_asset);
                    let _ = std::fs::remove_dir(&slot_button_directory);
                    let _ = std::fs::remove_dir(gui_directory);
                }
            }
        }
    }

    #[cfg(windows)]
    impl Drop for RealGameCleanup {
        fn drop(&mut self) {
            self.stop_game();
            self.remove_probe();
            self.remove_the_fixer_ui_overlay();
            let game = self.root.join("game");
            for name in ["zz_lumatl_bootstrap.rpy", "zz_lumatl_bootstrap.rpyc"] {
                let path = game.join(name);
                if name.ends_with(".rpyc")
                    || read_to_string(&path).ok().as_deref() == Some(LUMATL_BOOTSTRAP)
                {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "manual QA; set LUMATL_REAL_GAME_PATH to the user-authorized clean The Fixer copy"]
    fn launches_real_renpy_and_translates_a_qa_line_through_the_native_provider() {
        let root = PathBuf::from(
            std::env::var("LUMATL_REAL_GAME_PATH").expect("set authorized fixture path"),
        );
        let game = root.join("game");
        let probe = game.join("zz_lumatl_qa_probe.rpy");
        let bootstrap = game.join("zz_lumatl_bootstrap.rpy");
        let fixer_overlay = game.join("zz_lumatl_thefixer_ui.rpy");
        let fixer_asset = game
            .join("lumatl_runtime_assets")
            .join("map_travel_frame.webp");
        let fixer_slot_asset = game
            .join("gui")
            .join("button")
            .join("slot_idle_background.png");
        assert!(
            [
                probe.clone(),
                probe.with_extension("rpyc"),
                bootstrap.clone(),
                bootstrap.with_extension("rpyc"),
                fixer_overlay.clone(),
                fixer_overlay.with_extension("rpyc"),
                fixer_asset.clone(),
                fixer_slot_asset.clone(),
            ]
            .iter()
            .all(|path| !path.exists()),
            "authorized clean fixture already contains QA overlays"
        );
        let text_menu_overlay = std::env::var("LUMATL_QA_TEXT_MENU").ok().as_deref() == Some("1");
        let mut probe_source =
            String::from("label before_main_menu:\n    \"LumaTL QA marker\"\n    return\n");
        if text_menu_overlay {
            probe_source.push_str(
                r##"

style navigation_button:
    background None
    hover_background "images/ui/menu_buttons/menuselect_hover.webp"
    xsize 345
    ysize 67
    padding (22, 6, 0, 6)

style navigation_button_text:
    font "C:/Windows/Fonts/trebucbd.ttf"
    size 47
    color "#FFFFFF"
    hover_color "#FFFFFF"
    xalign 0.0

screen navigation():
    vbox:
        style_prefix "navigation"
        xpos gui.navigation_xpos
        yalign 0.5
        spacing gui.navigation_spacing

        if main_menu:
            textbutton _("NEW GAME") action Start()
        else:
            textbutton _("HISTORY") action ShowMenu("history")
            textbutton _("SAVE GAME") action ShowMenu("save")

        textbutton _("LOAD GAME") action ShowMenu("load")
        textbutton _("OPTIONS") action ShowMenu("preferences")

        if _in_replay:
            textbutton _("END REPLAY") action EndReplay(confirm=True)
        elif not main_menu:
            textbutton _("MAIN MENU") action MainMenu()

        if renpy.variant("pc") or (renpy.variant("web") and not renpy.variant("mobile")):
            textbutton _("CONTROLS") action ShowMenu("help")

        textbutton _("PATREON") action OpenURL("https://www.patreon.com/SamTail")

        if renpy.variant("pc"):
            textbutton _("QUIT GAME") action Quit(confirm=not main_menu)
"##,
            );
        }
        write(&probe, probe_source).expect("write temporary QA probe");
        let mut cleanup = RealGameCleanup {
            root: root.clone(),
            process_id: None,
        };

        let identity = verify_game_folder_internal(
            &root,
            Some("7.5.3"),
            None,
            &["TheFixer.exe".to_string(), "TheFixer-32.exe".to_string()],
            &["game/script_version.txt".to_string()],
        );
        assert!(
            identity.accepted,
            "authorized Ren'Py fixture failed identity verification"
        );

        let game_id = "game-the-fixer-local-qa";
        let session_suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let session_id = format!("launch-qa-{session_suffix}");
        let access_token = format!("qa-access-{session_suffix}");
        let provider_token = format!("qa-provider-{session_suffix}");
        let mut translations = if let Ok(path) = std::env::var("LUMATL_TEST_TRANSLATIONS_JSON") {
            let content = read_to_string(&path).expect("read temporary QA translation table");
            let result = serde_json::from_str::<serde_json::Value>(&content)
                .expect("decode QA translation table");
            let _ = std::fs::remove_file(path);
            result
        } else {
            serde_json::json!({})
        };
        let translation_map = translations
            .as_object_mut()
            .expect("QA translations must be a JSON object");
        translation_map.insert(
            "LumaTL QA marker".to_string(),
            serde_json::Value::String("LumaTL: перевод работает".to_string()),
        );
        translation_map.insert(
            "Page {}".to_string(),
            serde_json::Value::String("Страница {}".to_string()),
        );
        let api = LocalLaunchApi::start(
            game_id,
            encrypted_qa_translation_artifact(&translations),
            &provider_token,
        );
        crate::provider::TRANSLATION_MATCH_COUNT.store(0, Ordering::Relaxed);
        crate::provider::MENU_LABEL_REQUEST_MASK.store(0, Ordering::Relaxed);
        crate::provider::MENU_LABEL_EXACT_REQUEST_MASK.store(0, Ordering::Relaxed);
        crate::provider::MENU_LABEL_MATCH_MASK.store(0, Ordering::Relaxed);
        crate::provider::QA_VISIBLE_UI_REQUEST_MASK.store(0, Ordering::Relaxed);
        crate::provider::QA_VISIBLE_UI_MATCH_MASK.store(0, Ordering::Relaxed);
        crate::provider::QA_VISIBLE_CATEGORY_REQUEST_MASK.store(0, Ordering::Relaxed);
        crate::provider::QA_VISIBLE_CATEGORY_MATCH_MASK.store(0, Ordering::Relaxed);
        crate::provider::QA_OBJECTIVE_UPDATE_REQUESTED.store(false, Ordering::Relaxed);
        crate::provider::QA_OBJECTIVE_UPDATE_TRANSLATED.store(false, Ordering::Relaxed);
        crate::provider::QA_GAME_CALENDAR_OBSERVATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clear();
        crate::provider::QA_FILE_TIME_OBSERVATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clear();

        let launch = launch_translated_game(
            format!("http://{}", api.address),
            access_token,
            session_id,
            game_id.to_string(),
            root.to_string_lossy().to_string(),
            root.join("TheFixer.exe").to_string_lossy().to_string(),
            "7.5.3".to_string(),
            identity.fingerprint,
            None,
            None,
            Some(false),
        )
        .expect("native loader should launch the authorized game");
        cleanup.process_id = Some(launch.process_id);

        let translation_deadline = Instant::now() + Duration::from_secs(40);
        while crate::provider::TRANSLATION_MATCH_COUNT.load(Ordering::Relaxed) == 0
            && Instant::now() < translation_deadline
        {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(
            crate::provider::TRANSLATION_MATCH_COUNT.load(Ordering::Relaxed) > 0,
            "Ren'Py did not request the QA marker translation"
        );
        assert!(
            api.has_event("provider_started"),
            "native provider start event was not observed"
        );
        assert!(
            api.has_event("game_started"),
            "native game start event was not observed"
        );

        let heartbeat_deadline = Instant::now() + Duration::from_secs(35);
        while !api.has_event("heartbeat") && Instant::now() < heartbeat_deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(
            api.has_event("heartbeat"),
            "native game heartbeat was not observed"
        );

        let menu_request_mask = crate::provider::MENU_LABEL_REQUEST_MASK.load(Ordering::Relaxed);
        let menu_exact_mask =
            crate::provider::MENU_LABEL_EXACT_REQUEST_MASK.load(Ordering::Relaxed);
        let menu_match_mask = crate::provider::MENU_LABEL_MATCH_MASK.load(Ordering::Relaxed);
        for (index, label) in [
            "New Game",
            "Load Game",
            "Options",
            "Controls",
            "Patreon",
            "Quit Game",
            "History",
            "Save Game",
            "Main Menu",
        ]
        .iter()
        .enumerate()
        {
            let bit = 1usize << index;
            println!(
                "QA menu provider observation: {label}; requested={}; exact={}; translated={}",
                menu_request_mask & bit != 0,
                menu_exact_mask & bit != 0,
                menu_match_mask & bit != 0,
            );
        }
        for (index, label) in [
            (0, "New Game"),
            (1, "Load Game"),
            (2, "Options"),
            (3, "Controls"),
            (5, "Quit Game"),
            (6, "History"),
            (7, "Save Game"),
            (8, "Main Menu"),
        ] {
            let bit = 1usize << index;
            assert!(
                menu_request_mask & bit != 0,
                "expected QA navigation label was not requested: {label}"
            );
            assert!(
                menu_match_mask & bit != 0,
                "QA navigation label remained untranslated: {label}"
            );
        }

        let keep_game_open = std::env::var("LUMATL_KEEP_GAME_OPEN").ok().as_deref() == Some("1");
        if keep_game_open {
            println!("Ren'Py QA game is ready for inspection. Close the game window to finish this test.");
            let _ = std::io::stdout().flush();
            while !api.has_event("game_exited") {
                std::thread::sleep(Duration::from_millis(250));
            }
            cleanup.process_id = None;
        } else {
            cleanup.stop_game();
        }

        let visible_ui_request_mask =
            crate::provider::QA_VISIBLE_UI_REQUEST_MASK.load(Ordering::Relaxed);
        let visible_ui_match_mask =
            crate::provider::QA_VISIBLE_UI_MATCH_MASK.load(Ordering::Relaxed);
        for (index, label) in crate::provider::QA_VISIBLE_UI_LABELS.iter().enumerate() {
            let bit = 1usize << index;
            println!(
                "QA visible UI provider observation: {label}; requested={}; translated={}",
                visible_ui_request_mask & bit != 0,
                visible_ui_match_mask & bit != 0,
            );
        }
        let untranslated_visible_ui = crate::provider::QA_VISIBLE_UI_LABELS
            .iter()
            .enumerate()
            .filter_map(|(index, label)| {
                let bit = 1usize << index;
                (visible_ui_request_mask & bit != 0 && visible_ui_match_mask & bit == 0)
                    .then_some(*label)
            })
            .collect::<Vec<_>>();
        assert!(
            untranslated_visible_ui.is_empty(),
            "visible The Fixer UI text was requested but remained untranslated: {untranslated_visible_ui:?}"
        );
        let visible_category_request_mask =
            crate::provider::QA_VISIBLE_CATEGORY_REQUEST_MASK.load(Ordering::Relaxed);
        let visible_category_match_mask =
            crate::provider::QA_VISIBLE_CATEGORY_MATCH_MASK.load(Ordering::Relaxed);
        for (index, label) in crate::provider::QA_VISIBLE_CATEGORY_LABELS
            .iter()
            .enumerate()
        {
            let bit = 1usize << index;
            println!(
                "QA category UI observation: {label}; requested={}; translated={}",
                visible_category_request_mask & bit != 0,
                visible_category_match_mask & bit != 0,
            );
        }
        let untranslated_visible_categories = crate::provider::QA_VISIBLE_CATEGORY_LABELS
            .iter()
            .enumerate()
            .filter_map(|(index, label)| {
                let bit = 1usize << index;
                (visible_category_request_mask & bit != 0 && visible_category_match_mask & bit == 0)
                    .then_some(*label)
            })
            .collect::<Vec<_>>();
        assert!(
            untranslated_visible_categories.is_empty(),
            "visible The Fixer categories were requested but remained untranslated: {untranslated_visible_categories:?}"
        );
        for (source, translated) in crate::provider::QA_GAME_CALENDAR_OBSERVATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .iter()
        {
            println!("QA calendar provider observation: {source}; translated={translated}");
        }
        let file_time_observations = crate::provider::QA_FILE_TIME_OBSERVATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        for (source, translated) in &file_time_observations {
            println!("QA save timestamp observation: {source} -> {translated}");
        }
        assert!(
            !file_time_observations.is_empty(),
            "save menu timestamp was not observed; open Load Game during this QA run"
        );
        let untranslated_file_times = file_time_observations
            .iter()
            .filter_map(|(source, translated)| (source == translated).then_some(source.as_str()))
            .collect::<Vec<_>>();
        assert!(
            untranslated_file_times.is_empty(),
            "save timestamps remained untranslated: {untranslated_file_times:?}"
        );
        println!(
            "QA objective update notification: requested={}; translated={}",
            crate::provider::QA_OBJECTIVE_UPDATE_REQUESTED.load(Ordering::Relaxed),
            crate::provider::QA_OBJECTIVE_UPDATE_TRANSLATED.load(Ordering::Relaxed),
        );

        let cleanup_deadline = Instant::now() + Duration::from_secs(5);
        while (bootstrap.exists()
            || game.join("zz_lumatl_bootstrap.rpyc").exists()
            || fixer_overlay.exists()
            || game.join("zz_lumatl_thefixer_ui.rpyc").exists()
            || fixer_asset.exists()
            || fixer_slot_asset.exists())
            && Instant::now() < cleanup_deadline
        {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(
            !bootstrap.exists(),
            "native launcher left its temporary bootstrap behind"
        );
        assert!(
            !game.join("zz_lumatl_bootstrap.rpyc").exists(),
            "native launcher left its compiled bootstrap behind"
        );
        assert!(
            !fixer_overlay.exists(),
            "native launcher left its temporary The Fixer UI overlay behind"
        );
        assert!(
            !game.join("zz_lumatl_thefixer_ui.rpyc").exists(),
            "native launcher left its compiled The Fixer UI overlay behind"
        );
        assert!(
            !fixer_asset.exists(),
            "native launcher left its temporary The Fixer UI asset behind"
        );
        assert!(
            !fixer_slot_asset.exists(),
            "native launcher left its translated save-slot asset behind"
        );
        let exit_deadline = Instant::now() + Duration::from_secs(5);
        while !api.has_event("game_exited") && Instant::now() < exit_deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(
            api.has_event("game_exited"),
            "native game exit event was not observed"
        );
        cleanup.remove_probe();
        assert!(
            !probe.exists() && !game.join("zz_lumatl_qa_probe.rpyc").exists(),
            "QA probe files were not cleaned up"
        );
    }

    #[test]
    fn rejects_a_directory_used_as_a_required_identity_file() {
        let root = std::env::temp_dir().join(format!(
            "lumatl-identity-directory-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game").join("identity.marker")).unwrap();
        write(
            root.join("game").join("script.rpy"),
            "label start:\n    return\n",
        )
        .unwrap();
        write(root.join("version.txt"), "3\n").unwrap();
        write(root.join("Aurora.sh"), "#!/bin/sh\n").unwrap();
        let result = super::verify_game_folder_internal(
            &root,
            Some("3"),
            None,
            &["Aurora.sh".to_string()],
            &["game/identity.marker".to_string()],
        );
        assert!(!result.accepted);
        assert!(result
            .reasons
            .iter()
            .any(|reason| reason.contains("missing required game file")));
        remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn strips_extended_length_prefixes_for_legacy_windows_games() {
        assert_eq!(
            super::normalize_windows_launch_path(PathBuf::from(r"\\?\C:\Games\TheFixer")),
            PathBuf::from(r"C:\Games\TheFixer"),
        );
        assert_eq!(
            super::normalize_windows_launch_path(PathBuf::from(r"\\?\UNC\server\share\TheFixer")),
            PathBuf::from(r"\\server\share\TheFixer"),
        );
    }

    #[cfg(windows)]
    #[test]
    fn rejects_a_verified_windows_process_that_exits_during_startup() {
        use aes_gcm::aead::{Aead, KeyInit};
        use aes_gcm::{Aes256Gcm, Nonce};
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine;
        use sha2::{Digest, Sha256};
        let root = std::env::temp_dir().join(format!(
            "lumatl-native-launch-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        create_dir_all(root.join("game")).unwrap();
        write(
            root.join("game").join("script.rpy"),
            "label start:\n    return\n",
        )
        .unwrap();
        write(root.join("game").join("version.txt"), "3\n").unwrap();
        write(root.join("game").join("identity.marker"), "fixture\n").unwrap();

        // `where.exe` exits immediately without arguments and is a safe,
        // signed Windows process for exercising the native lifecycle without
        // shipping an executable or any original game files.
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let executable = root.join("Aurora.exe");
        copy(
            PathBuf::from(system_root)
                .join("System32")
                .join("where.exe"),
            &executable,
        )
        .expect("Windows where.exe must be available");

        let plaintext = serde_json::to_vec(&serde_json::json!({
            "Welcome": "Добро пожаловать"
        }))
        .unwrap();
        let key = [7u8; 32];
        let nonce = [9u8; 12];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let encrypted = cipher
            .encrypt(Nonce::from_slice(&nonce), plaintext.as_ref())
            .unwrap();
        let ciphertext_len = encrypted.len() - 16;
        let ciphertext = &encrypted[..ciphertext_len];
        let auth_tag = &encrypted[ciphertext_len..];
        let artifact = crate::provider::ProviderArtifact {
            ciphertext_base64: URL_SAFE_NO_PAD.encode(ciphertext),
            key_base64: URL_SAFE_NO_PAD.encode(key),
            payload: crate::provider::ProviderPayload {
                algorithm: "aes-256-gcm".to_string(),
                nonce: URL_SAFE_NO_PAD.encode(nonce),
                auth_tag: URL_SAFE_NO_PAD.encode(auth_tag),
                ciphertext_sha256: format!("{:x}", Sha256::digest(ciphertext)),
                size: ciphertext.len(),
            },
        };
        let provider =
            crate::provider::start(Zeroizing::new("provider-native-test".to_string()), artifact)
                .expect("native provider should decrypt the fixture artifact");
        let provider_pipe_name = provider.pipe_name.clone();

        let verification = verify_game_folder_internal(
            &root,
            Some("3"),
            None,
            &["Aurora.exe".to_string()],
            &["game/identity.marker".to_string()],
        );
        assert!(verification.accepted, "{:?}", verification.reasons);
        let fingerprint = verification.fingerprint.clone();
        let bootstrap = root.join("game").join("zz_lumatl_bootstrap.rpy");

        let launch = launch_game_internal(
            root.to_string_lossy().to_string(),
            executable.to_string_lossy().to_string(),
            provider.clone(),
            provider_pipe_name,
            Zeroizing::new("provider-native-test".to_string()),
            "3".to_string(),
            fingerprint,
            vec!["Aurora.exe".to_string()],
            vec!["game/identity.marker".to_string()],
            "https://127.0.0.1:1".to_string(),
            Zeroizing::new("access-token".to_string()),
            "launch-native-test".to_string(),
            false,
        );

        let error = launch
            .err()
            .expect("an immediately exiting process must be rejected");
        assert!(error.contains("exited during startup"), "{error}");
        provider.stop();
        assert!(!bootstrap.exists());
        assert!(!root.join("game").join("zz_lumatl_bootstrap.rpyc").exists());
        remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn detects_a_delayed_process_exit_without_waiting_for_the_heartbeat_interval() {
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let ping = PathBuf::from(system_root).join("System32").join("ping.exe");
        let mut child = std::process::Command::new(ping)
            .args(["127.0.0.1", "-n", "3"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("Windows ping.exe must be available");
        let started = Instant::now();
        let (terminal_stage, failed_lease) = super::wait_for_game_exit(
            &mut child,
            || true,
            |_| {},
            || {},
            super::GAME_PROCESS_POLL_INTERVAL,
            super::GAME_HEARTBEAT_INTERVAL,
        );

        assert_eq!(terminal_stage, "game_exited");
        assert!(!failed_lease);
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "process exit detection waited too long"
        );
    }

    #[cfg(windows)]
    #[test]
    fn kills_the_game_after_repeated_heartbeat_lease_failures() {
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let ping = PathBuf::from(system_root).join("System32").join("ping.exe");
        let mut child = std::process::Command::new(ping)
            .args(["127.0.0.1", "-n", "20"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("Windows ping.exe must be available");
        let started = Instant::now();
        let (terminal_stage, failed_lease) = super::wait_for_game_exit(
            &mut child,
            || false,
            |child| {
                let _ = child.kill();
            },
            || {},
            Duration::from_millis(1),
            Duration::from_millis(5),
        );

        assert_eq!(terminal_stage, "game_exited");
        assert!(failed_lease);
        assert!(child.try_wait().unwrap().is_some());
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "failed heartbeat lease did not terminate the process promptly"
        );
    }

    #[cfg(windows)]
    #[test]
    fn rejects_a_process_that_exits_during_startup() {
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let where_exe = PathBuf::from(system_root)
            .join("System32")
            .join("where.exe");
        let mut child = std::process::Command::new(where_exe)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("Windows where.exe must be available");

        let error = super::wait_for_game_startup(&mut child, Duration::from_millis(100))
            .expect_err("an immediately exiting process must be rejected");
        assert!(error.contains("exited during startup"), "{error}");
    }
}
