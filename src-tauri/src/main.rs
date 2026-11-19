// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Android 使用 tauri::mobile_entry_point 宏生成的入口，不走这个 main。
#[cfg(not(target_os = "android"))]
fn main() {
    let mut args = std::env::args_os();
    let _ = args.next();
    if matches!(
        args.next().as_deref(),
        Some(flag) if flag == std::ffi::OsStr::new("--update-helper")
    ) {
        let exit_code = floral_notepaper_lib::updater::helper::run_cli(args);
        std::process::exit(exit_code.as_i32());
    }

    floral_notepaper_lib::try_exit_for_cli_version_or_help();
    floral_notepaper_lib::run()
}
