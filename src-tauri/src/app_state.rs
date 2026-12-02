use crate::{
    builds,
    projects::{Project, Result},
};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64},
        Arc, Mutex,
    },
};

#[derive(Default)]
pub(crate) struct AppState {
    pub(crate) project: Mutex<Option<Project>>,
    pub(crate) operation: tokio::sync::Mutex<()>,
    pub(crate) running: Mutex<Option<Arc<AtomicBool>>>,
    pub(crate) artifact: Mutex<Option<(String, String, PathBuf)>>,
    pub(crate) toolchain: tokio::sync::OnceCell<builds::Toolchain>,
    pub(crate) sequence: AtomicU64,
    pub(crate) llm_cancel: Mutex<Option<(String, tokio::sync::oneshot::Sender<()>)>>,
    pub(crate) git_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

impl AppState {
    pub(crate) fn project(&self, id: &str) -> Result<Project> {
        self.project
            .lock()
            .unwrap()
            .as_ref()
            .filter(|p| p.id == id)
            .cloned()
            .ok_or("This project is no longer open.".into())
    }
    pub(crate) fn idle(&self) -> Result<()> {
        if self.running.lock().unwrap().is_some() {
            Err("Wait for the active build to finish or stop it.".into())
        } else {
            Ok(())
        }
    }
}

pub(crate) async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) fn artifact_path(state: &AppState, project_id: &str, build_id: &str) -> Result<PathBuf> {
    state.project(project_id)?;
    state
        .artifact
        .lock()
        .unwrap()
        .as_ref()
        .filter(|(p, b, _)| p == project_id && b == build_id)
        .map(|(_, _, path)| path.clone())
        .ok_or("This PDF is no longer available.".into())
}
