fn main() {
    println!("cargo:rerun-if-env-changed=LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM");
    if std::env::var("PROFILE").as_deref() == Ok("release")
        && std::env::var("LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM")
            .map(|value| value.trim().is_empty())
            .unwrap_or(true)
    {
        panic!(
            "release builds require LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM so signed launcher updates cannot be disabled accidentally"
        );
    }
    tauri_build::build();
}
