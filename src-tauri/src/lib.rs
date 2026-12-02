mod app_state;
mod builds;
mod commands;
mod file_actions;
mod git;
mod images;
mod llm;
mod persistence;
mod project_index;
mod projects;
mod synctex;

use app_state::AppState;

pub fn run() {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{ns_string, NSDictionary, NSNumber, NSString, NSUserDefaults};

        // WebKit reads this default when the first web view starts. The editor's
        // spellcheck attribute then controls checking for each source document.
        let enabled = NSNumber::numberWithBool(true);
        let defaults = NSDictionary::<NSString>::from_slices(
            &[ns_string!("WebContinuousSpellCheckingEnabled")],
            &[&enabled],
        );
        // SAFETY: The registration dictionary contains an NSString key and a property-list value.
        unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::projects::open_project,
            commands::files::list_entries,
            commands::search::index_files,
            commands::search::search_project,
            commands::files::create_entry,
            commands::files::file_action,
            commands::files::save_image,
            commands::files::read_file,
            commands::files::save_file,
            commands::builds::toolchain_status,
            commands::builds::compile,
            commands::builds::cancel_build,
            commands::preview::read_artifact,
            commands::preview::source_location,
            commands::preview::pdf_location,
            commands::preview::export_pdf,
            commands::projects::recent_projects,
            commands::files::reload_files,
            commands::git::git_status,
            commands::git::git_action,
            commands::git::clone_repository,
            commands::git::cancel_git,
            commands::git::github_account,
            commands::llm::generate_llm_edit,
            commands::llm::review_llm_passage,
            commands::llm::read_llm_source_window,
            commands::llm::cancel_llm_edit,
            commands::llm::save_llm_key,
            commands::llm::list_ollama_models,
            commands::git::git_diff
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Elastic");
}
