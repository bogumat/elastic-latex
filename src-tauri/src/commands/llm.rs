use crate::app_state::AppState;
use crate::llm::draft::{self, LatexFormat};
use crate::llm::review::{Focus, ReviewNote};
use crate::llm::{self, Connection};
use std::future::Future;

#[tauri::command]
pub async fn save_llm_key(connection: Connection, key: Option<String>) -> Result<(), String> {
    llm::save_llm_key(connection, key).await
}

#[tauri::command]
pub async fn list_ollama_models(endpoint: String) -> Result<Vec<String>, String> {
    llm::list_ollama_models(endpoint).await
}

#[tauri::command]
pub async fn generate_llm_edit(
    state: tauri::State<'_, AppState>,
    request_id: Option<String>,
    connection: Connection,
    model: String,
    instruction: String,
    source: String,
    format: Option<LatexFormat>,
) -> Result<String, String> {
    let generate = async move {
        match format {
            Some(format) => {
                draft::generate(connection, &model, format, &instruction, &source).await
            }
            None => llm::generate_llm_edit(connection, model, instruction, source).await,
        }
    };
    cancellable(&state, request_id, generate).await
}

#[tauri::command]
pub async fn review_llm_passage(
    state: tauri::State<'_, AppState>,
    request_id: String,
    connection: Connection,
    model: String,
    focus: Focus,
    source: String,
) -> Result<Vec<ReviewNote>, String> {
    let generate = llm::review::request(connection, model, focus, source);
    cancellable(&state, Some(request_id), generate).await
}

async fn cancellable<T>(
    state: &AppState,
    request_id: Option<String>,
    generate: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let Some(id) = request_id else {
        return generate.await;
    };
    let (stop, cancelled) = tokio::sync::oneshot::channel();
    // Only one model request is active per workspace. Replacing the sender
    // also wakes and drops the previous HTTP future.
    *state.llm_cancel.lock().unwrap() = Some((id.clone(), stop));
    let result = tokio::select! {
        _ = cancelled => Err("Model request stopped.".into()),
        result = generate => result,
    };
    clear_request(state, &id);
    result
}

fn clear_request(state: &AppState, id: &str) {
    let mut current = state.llm_cancel.lock().unwrap();
    if current.as_ref().is_some_and(|(key, _)| key == id) {
        current.take();
    }
}

#[tauri::command]
pub fn cancel_llm_edit(state: tauri::State<'_, AppState>, request_id: String) {
    clear_request(&state, &request_id);
}
