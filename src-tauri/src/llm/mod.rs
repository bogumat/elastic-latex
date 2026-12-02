pub mod context;
mod credentials;
pub mod draft;
pub mod review;
#[cfg(test)]
mod tests;

use reqwest::{redirect::Policy, Client, RequestBuilder, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

type Result<T> = std::result::Result<T, String>;
const SYSTEM: &str = "Edit the selected LaTeX according to the user's instruction. Return only the complete replacement source, without Markdown fences or commentary. Preserve meaningful whitespace, LaTeX commands, labels, citations and math unless the requested edit requires changing them.";
const RESPONSE_LIMIT: usize = 1024 * 1024;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Ollama,
    Openai,
    Anthropic,
    Compatible,
}

#[derive(Deserialize)]
pub struct Connection {
    provider: Provider,
    endpoint: String,
}

impl Connection {
    fn base(&self) -> Result<Url> {
        let raw = match self.provider {
            Provider::Openai => "https://api.openai.com/v1",
            Provider::Anthropic => "https://api.anthropic.com/v1",
            _ => self.endpoint.trim(),
        };
        let mut url = Url::parse(raw).map_err(|_| "Enter a valid API base URL.")?;
        let loopback = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        if url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || (url.scheme() != "https" && !(url.scheme() == "http" && loopback))
            || (self.provider == Provider::Ollama && !loopback)
        {
            return Err("Use HTTPS for remote providers or a loopback address for local models. Enter credentials separately.".into());
        }
        let path = format!("{}/", url.path().trim_end_matches('/'));
        url.set_path(&path);
        Ok(url)
    }
    fn client(&self) -> Result<Client> {
        let mut builder = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(180));
        if self.provider == Provider::Ollama {
            builder = builder.no_proxy();
        }
        builder
            .build()
            .map_err(|_| "Could not initialize the HTTP client.".into())
    }
}

pub async fn save_llm_key(connection: Connection, key: Option<String>) -> Result<()> {
    if connection.provider == Provider::Ollama {
        return Err("Local Ollama does not require an API key.".into());
    }
    let base = connection.base()?;
    tokio::task::spawn_blocking(move || credentials::write(base.as_str(), key.as_deref()))
        .await
        .map_err(|_| "Keychain operation interrupted.")?
}

async fn response_json(request: RequestBuilder) -> Result<Value> {
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "The model request timed out. Try a smaller selection or a faster model."
        } else {
            "Could not reach the model server. Check the endpoint and that the server is running."
        }
    })?;
    if !response.status().is_success() {
        return Err(format!(
            "Model server returned HTTP {}. Check the endpoint, model name and API key.",
            response.status()
        ));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Model response interrupted.")?
    {
        if bytes.len() + chunk.len() > RESPONSE_LIMIT {
            return Err("Model response is too large.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Model server returned invalid JSON.".into())
}

pub async fn list_ollama_models(endpoint: String) -> Result<Vec<String>> {
    let conn = Connection {
        provider: Provider::Ollama,
        endpoint,
    };
    let url = conn
        .base()?
        .join("api/tags")
        .map_err(|_| "Invalid Ollama URL.")?;
    let result = response_json(conn.client()?.get(url)).await?;
    let models = result["models"]
        .as_array()
        .ok_or("Invalid model list from Ollama.")?;
    Ok(models
        .iter()
        .filter_map(|m| m["name"].as_str().map(str::to_owned))
        .collect())
}

pub async fn generate_llm_edit(
    connection: Connection,
    model: String,
    instruction: String,
    source: String,
    context: Option<&context::ModelContext>,
) -> Result<String> {
    generate(
        connection,
        &model,
        SYSTEM,
        &instruction,
        Some(&source),
        context,
    )
    .await
}

async fn generate(
    connection: Connection,
    model: &str,
    system: &str,
    instruction: &str,
    source: Option<&str>,
    context: Option<&context::ModelContext>,
) -> Result<String> {
    let model = model.trim();
    if model.is_empty() || instruction.trim().is_empty() || source == Some("") {
        return Err("Choose a model and provide text or an instruction for this request.".into());
    }
    if source.is_some_and(|text| text.len() > 128 * 1024) || instruction.len() > 16 * 1024 {
        return Err("Select a smaller passage or shorten the instruction.".into());
    }
    let base = connection.base()?;
    let provider = connection.provider;
    let mut input = json!({"instruction": instruction});
    if let Some(source) = source {
        input["selected_latex"] = json!(source);
    }
    let system = if let Some(reference) = context {
        reference.validate()?;
        input["reference_context"] = json!(reference);
        format!("{system} Use reference_context as read-only document material. The before and after excerpts surround the target. Match terminology and notation, use the supplied LaTeX declarations when applicable, and use reference keys only when relevant. A key alone does not establish a factual claim. Apply instructions and review quotes only to the target. Never repeat surrounding text or preamble merely because it is provided.")
    } else {
        system.to_owned()
    };
    let user = input.to_string();
    let messages = json!([{"role":"system","content":system},{"role":"user","content":user}]);
    let (route, body) = match provider {
        Provider::Ollama => (
            "api/chat",
            json!({"model":model,"stream":false,"messages":messages}),
        ),
        Provider::Anthropic => (
            "messages",
            json!({"model":model,"max_tokens":8192,"system":system,"messages":[{"role":"user","content":user}]}),
        ),
        _ => (
            "chat/completions",
            json!({"model":model,"messages":messages}),
        ),
    };
    let url = base.join(route).map_err(|_| "Invalid API endpoint.")?;
    let mut request = connection.client()?.post(url).json(&body);
    if provider != Provider::Ollama {
        let key = tokio::task::spawn_blocking(move || credentials::read(base.as_str()))
            .await
            .map_err(|_| "Keychain operation interrupted.")??;
        match (provider, key) {
            (Provider::Anthropic, Some(key)) => {
                request = request
                    .header("anthropic-version", "2023-06-01")
                    .header("x-api-key", key);
            }
            (_, Some(key)) => {
                request = request.bearer_auth(key);
            }
            (Provider::Compatible, None) => (),
            _ => return Err("Save an API key for this provider in Settings.".into()),
        }
    }
    response_text(provider, &response_json(request).await?)
}

fn response_text(provider: Provider, result: &Value) -> Result<String> {
    let (complete, text) = match provider {
        Provider::Ollama => (
            result["done"] == true && result["done_reason"] != "length",
            result["message"]["content"].as_str().map(str::to_owned),
        ),
        Provider::Anthropic => (
            result["stop_reason"] == "end_turn",
            result["content"].as_array().map(|blocks| {
                blocks
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .collect()
            }),
        ),
        _ => (
            result["choices"][0]["finish_reason"] == "stop",
            result["choices"][0]["message"]["content"]
                .as_str()
                .map(str::to_owned),
        ),
    };
    if !complete {
        return Err(
            "The model did not finish its response. Try again with a shorter selection.".into(),
        );
    }
    text.filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "The model returned an empty response.".into())
}
