use crate::llm::{self, Connection};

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
    connection: Connection,
    model: String,
    instruction: String,
    source: String,
) -> Result<String, String> {
    llm::generate_llm_edit(connection, model, instruction, source).await
}
