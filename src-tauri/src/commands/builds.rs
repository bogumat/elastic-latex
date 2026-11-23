use crate::{app_state::AppState, builds, projects::Result};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Manager, State};

#[tauri::command]
pub async fn toolchain_status(state: State<'_, AppState>) -> Result<builds::Toolchain> {
    Ok(state.toolchain.get_or_init(builds::discover).await.clone())
}

#[tauri::command]
pub async fn compile(
    project_id: String,
    root: String,
    on_log: tauri::ipc::Channel<String>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<builds::BuildResult> {
    let project;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let _operation = state.operation.lock().await;
        state.idle()?;
        project = state.project(&project_id)?;
        *state.running.lock().unwrap() = Some(cancel.clone());
    }
    // Always release the build slot, including discovery/path/process failures.
    let result = async {
        let toolchain = state.toolchain.get_or_init(builds::discover).await;
        let latexmk = toolchain
            .latexmk
            .as_ref()
            .ok_or_else(|| toolchain.message.clone())?;
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("builds");
        let sequence = state.sequence.fetch_add(1, Ordering::Relaxed);
        let epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        let build_id = format!("{}-{epoch}-{sequence}", std::process::id());
        let output = builds::run(
            &project,
            &root,
            latexmk,
            &cache,
            &build_id,
            cancel,
            |chunk| {
                let _ = on_log.send(chunk);
            },
        )
        .await?;
        if let Some(path) = output.artifact {
            let old = state
                .artifact
                .lock()
                .unwrap()
                .replace((project_id, build_id, path));
            if let Some((_, _, path)) = old {
                let _ = tokio::fs::remove_file(path.with_extension("synctex.gz")).await;
                let _ = tokio::fs::remove_file(path).await;
            }
        }
        Ok(output.result)
    }
    .await;
    *state.running.lock().unwrap() = None;
    result
}

#[tauri::command]
pub async fn cancel_build(state: State<'_, AppState>) -> Result<()> {
    if let Some(cancel) = state.running.lock().unwrap().as_ref() {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}
