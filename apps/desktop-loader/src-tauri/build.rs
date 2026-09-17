fn main() {
    println!("cargo:rerun-if-env-changed=LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM");
    println!("cargo:rerun-if-env-changed=LUMATL_RENPY_ADAPTER_RELEASE_SHA256");
    if std::env::var("PROFILE").as_deref() == Ok("release")
        && std::env::var("LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM")
            .map(|value| value.trim().is_empty())
            .unwrap_or(true)
    {
        panic!(
            "release builds require LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM so signed launcher updates cannot be disabled accidentally"
        );
    }
    if std::env::var("PROFILE").as_deref() == Ok("release")
        && std::env::var("LUMATL_RENPY_ADAPTER_RELEASE_SHA256")
            .map(|value| {
                let value = value.trim();
                value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit())
            })
            .unwrap_or(true)
    {
        panic!(
            "release builds require LUMATL_RENPY_ADAPTER_RELEASE_SHA256 so the shipped adapter release is pinned"
        );
    }
    tauri_build::build();
}
