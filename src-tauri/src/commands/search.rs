use crate::{
    app_state::{blocking, AppState},
    project_index,
    projects::Result,
};
use tauri::State;

#[tauri::command]
pub async fn search_project(
    project_id: String,
    query: String,
    case_sensitive: bool,
    overlays: std::collections::HashMap<String, String>,
    state: State<'_, AppState>,
) -> Result<project_index::SearchResults> {
    let project = state.project(&project_id)?;
    blocking(move || project_index::search(&project, &query, case_sensitive, overlays)).await
}

#[tauri::command]
pub async fn index_files(project_id: String, state: State<'_, AppState>) -> Result<Vec<String>> {
    let project = state.project(&project_id)?;
    blocking(move || project_index::files(&project)).await
}
