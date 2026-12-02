use crate::{
    app_state::{artifact_path, blocking, AppState},
    builds,
    projects::Result,
    synctex,
};
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn source_location(
    project_id: String,
    build_id: String,
    page: u32,
    x: f64,
    y: f64,
    state: State<'_, AppState>,
) -> Result<synctex::SourceLocation> {
    // Serialize with publication/project switching, which can remove the artifact.
    let _operation = state.operation.lock().await;
    let (project, pdf, executable) = sync_inputs(&state, &project_id, &build_id).await?;
    synctex::locate(&project, &pdf, &executable, page, x, y).await
}

#[tauri::command]
pub async fn pdf_location(
    project_id: String,
    build_id: String,
    path: String,
    line: usize,
    state: State<'_, AppState>,
) -> Result<synctex::PdfLocation> {
    let _operation = state.operation.lock().await;
    let (project, pdf, executable) = sync_inputs(&state, &project_id, &build_id).await?;
    synctex::locate_pdf(&project, &pdf, &executable, &path, line).await
}

async fn sync_inputs(
    state: &AppState,
    project_id: &str,
    build_id: &str,
) -> Result<(crate::projects::Project, PathBuf, PathBuf)> {
    state.idle()?;
    let project = state.project(project_id)?;
    let pdf = artifact_path(state, project_id, build_id)?;
    let tools = state.toolchain.get_or_init(builds::discover).await;
    let latexmk = tools
        .latexmk
        .as_ref()
        .ok_or("Install a TeX distribution with SyncTeX.")?;
    Ok((
        project,
        pdf,
        PathBuf::from(latexmk).with_file_name("synctex"),
    ))
}

#[tauri::command]
pub async fn read_artifact(
    project_id: String,
    build_id: String,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response> {
    let path = artifact_path(&state, &project_id, &build_id)?;
    Ok(tauri::ipc::Response::new(
        tokio::fs::read(path).await.map_err(|e| e.to_string())?,
    ))
}

#[tauri::command]
pub async fn export_pdf(
    project_id: String,
    build_id: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<()> {
    let source = artifact_path(&state, &project_id, &build_id)?;
    let destination = PathBuf::from(destination);
    if destination.extension().and_then(|s| s.to_str()) != Some("pdf") {
        return Err("Choose a .pdf export filename.".into());
    }
    blocking(move || {
        let parent = destination.parent().ok_or("Choose an export folder.")?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        let mut input = std::fs::File::open(source).map_err(|e| e.to_string())?;
        std::io::copy(&mut input, temporary.as_file_mut()).map_err(|e| e.to_string())?;
        temporary.as_file().sync_all().map_err(|e| e.to_string())?;
        temporary.persist(destination).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
}
