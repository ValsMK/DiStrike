#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage;
mod vault;

fn main() {
    tauri::Builder::default()
        .setup(storage::setup)
        .invoke_handler(tauri::generate_handler![
            storage::identity,
            storage::sign_session,
            storage::save_profile,
            storage::save_contact,
            storage::contacts,
            storage::save_message,
            storage::messages,
            storage::acknowledge
        ])
        .run(tauri::generate_context!())
        .expect("Ошибка запуска DiStrike");
}
