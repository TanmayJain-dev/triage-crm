#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod local_server;

use std::path::PathBuf;
use tauri::Manager;

fn resolve_web_dist(app: &tauri::App) -> PathBuf {
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("web_dist");
        if bundled.join("index.html").is_file() {
            return bundled;
        }
    }
    PathBuf::from("../../apps/web/dist")
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let web_dist = resolve_web_dist(app);
            if let Err(err) = local_server::start_loopback_server(web_dist) {
                eprintln!("[triage-desktop] {err}");
            }
            Ok(())
        })
        // Destroy-on-close lifecycle: exiting the window releases 100% of WebKitGTK RAM (0 MB resident)
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                std::process::exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error running Triage desktop shell");
}
