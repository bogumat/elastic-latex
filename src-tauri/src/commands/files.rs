use crate::{
    app_state::{blocking, AppState},
    images, projects,
    projects::Result,
};
use tauri::State;

// A single serialized disk refresh after a pull. Missing files become closed tabs;
// unsupported/failed reads reject the whole refresh so the frontend keeps buffers.
#[tauri::command]
pub async fn reload_files(
    project_id: String,
    paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, Option<projects::FileData>>> {
    let _operation = state.operation.lock().await;
    let project = state.project(&project_id)?;
    blocking(move || {
        let mut files = std::collections::HashMap::new();
        for path in paths {
            // Validate containment even for paths removed by Git.
            let relative = std::path::Path::new(&path);
            if relative.is_absolute()
                || relative
                    .components()
                    .any(|part| !matches!(part, std::path::Component::Normal(_)))
            {
                return Err("Invalid source path.".into());
            }
            if !project
                .root
                .join(relative)
                .try_exists()
                .map_err(|e| e.to_string())?
            {
                files.insert(path, None);
            } else {
                let data = projects::read(&project, &path)?;
                files.insert(path, Some(data));
            }
        }
        Ok(files)
    })
    .await
}

#[tauri::command]
pub async fn list_entries(
    project_id: String,
    directory: String,
    state: State<'_, AppState>,
) -> Result<Vec<projects::Entry>> {
    let project = state.project(&project_id)?;
    blocking(move || projects::list(&project, &directory)).await
}

#[tauri::command]
pub async fn save_image(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<String> {
    let project_id = request
        .headers()
        .get("x-project-id")
        .and_then(|value| value.to_str().ok())
        .ok_or("Missing project for clipboard image.")?
        .to_string();
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("Expected image bytes.".into()),
    };
    let _operation = state.operation.lock().await;
    state.idle()?;
    let project = state.project(&project_id)?;
    blocking(move || images::save(&project, &bytes)).await
}

#[tauri::command]
pub async fn create_entry(
    project_id: String,
    path: String,
    directory: bool,
    state: State<'_, AppState>,
) -> Result<()> {
    let _operation = state.operation.lock().await;
    state.idle()?;
    let project = state.project(&project_id)?;
    blocking(move || projects::create(&project, &path, directory)).await
}

#[tauri::command]
pub async fn read_file(
    project_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<projects::FileData> {
    let project = state.project(&project_id)?;
    blocking(move || projects::read(&project, &path)).await
}

#[tauri::command]
pub async fn save_file(
    project_id: String,
    path: String,
    text: String,
    expected_version: String,
    state: State<'_, AppState>,
) -> Result<String> {
    let _operation = state.operation.lock().await;
    state.idle()?;
    let project = state.project(&project_id)?;
    blocking(move || projects::save(&project, &path, &text, &expected_version)).await
}

#[tauri::command]
pub async fn file_action(
    project_id: String,
    action: crate::file_actions::Action,
    path: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<()> {
    let _operation = state.operation.lock().await;
    state.idle()?;
    let project = state.project(&project_id)?;
    blocking(move || crate::file_actions::run(&project, action, &path, &destination)).await
}
