use crate::{
    app_state::{blocking, AppState},
    persistence,
    projects::{Project, Result},
};
use std::path::PathBuf;
use tauri::{Manager, State};

#[tauri::command]
pub async fn open_project(
    path: String,
    initialize: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Project> {
    let _operation = state.operation.lock().await;
    state.idle()?;
    let history = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let project = blocking(move || {
        let project = Project::open(&PathBuf::from(path))?;
        if initialize.unwrap_or(false) {
            project.create_starter()?;
        }
        Ok(project)
    })
    .await?;
    let remembered = project.clone();
    if let Err(error) = blocking(move || persistence::remember(&history, &remembered)).await {
        eprintln!("Could not remember the working folder: {error}");
    }
    *state.project.lock().unwrap() = Some(project.clone());
    let old = state.artifact.lock().unwrap().take();
    if let Some((_, _, path)) = old {
        let _ = tokio::fs::remove_file(path.with_extension("synctex.gz")).await;
        let _ = tokio::fs::remove_file(path).await;
    }
    Ok(project)
}

#[tauri::command]
pub async fn recent_projects(app: tauri::AppHandle) -> Result<Vec<persistence::RecentProject>> {
    let directory = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking(move || persistence::recent(&directory)).await
}
