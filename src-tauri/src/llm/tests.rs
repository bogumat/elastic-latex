use super::*;

#[test]
fn constrains_local_and_remote_destinations() {
    let base = |provider, endpoint: &str| {
        Connection {
            provider,
            endpoint: endpoint.into(),
        }
        .base()
    };
    assert!(base(Provider::Ollama, "https://example.org").is_err());
    assert!(base(Provider::Compatible, "http://example.org").is_err());
    assert!(base(Provider::Compatible, "https://user:password@example.org").is_err());
    assert!(base(Provider::Compatible, "https://example.org/?key=value").is_err());
    assert_eq!(
        base(Provider::Compatible, "https://example.org/v1")
            .unwrap()
            .as_str(),
        "https://example.org/v1/"
    );
    assert_eq!(
        base(Provider::Openai, "https://example.org")
            .unwrap()
            .host_str(),
        Some("api.openai.com")
    );
    assert!(base(Provider::Ollama, "http://127.0.0.1:11434").is_ok());
}

#[test]
fn reads_complete_provider_responses_and_preserves_latex_whitespace() {
    let source = "  \\emph{Test}\n";
    let ollama = json!({"done":true,"message":{"content":source,"thinking":"internal"}});
    let claude = json!({"stop_reason":"end_turn","content":[{"type":"thinking","thinking":"internal"},{"type":"text","text":source}]});
    let openai = json!({"choices":[{"finish_reason":"stop","message":{"content":source}}]});
    for (provider, result) in [
        (Provider::Ollama, ollama),
        (Provider::Anthropic, claude),
        (Provider::Openai, openai),
    ] {
        assert_eq!(response_text(provider, &result).unwrap(), source);
    }
    assert!(response_text(
        Provider::Ollama,
        &json!({"done":true,"done_reason":"length","message":{"content":"partial"}})
    )
    .is_err());
    assert!(response_text(Provider::Compatible, &json!({"choices":[]})).is_err());
}

#[tokio::test]
#[ignore = "requires a separately running Ollama and ELASTIC_TEST_MODEL"]
async fn generate_with_installed_ollama_model() {
    let endpoint = std::env::var("ELASTIC_TEST_OLLAMA_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:11434".into());
    let Ok(model) = std::env::var("ELASTIC_TEST_MODEL") else {
        eprintln!("Skipping live generation. Set ELASTIC_TEST_MODEL to an installed model tag.");
        return;
    };
    assert!(list_ollama_models(endpoint.clone())
        .await
        .unwrap()
        .contains(&model));
    let result = generate_llm_edit(
        Connection {
            provider: Provider::Ollama,
            endpoint,
        },
        model,
        "Correct the spelling.".into(),
        "The documant is ready.".into(),
    )
    .await
    .unwrap();
    assert!(!result.trim().is_empty());
}

#[tokio::test]
#[ignore = "requires a separately running Ollama and ELASTIC_TEST_MODEL"]
async fn review_with_installed_ollama_model() {
    let Ok(model) = std::env::var("ELASTIC_TEST_MODEL") else {
        return;
    };
    let connection = Connection {
        provider: Provider::Ollama,
        endpoint: std::env::var("ELASTIC_TEST_OLLAMA_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:11434".into()),
    };
    let notes = review::request(connection, model, review::Focus::Clarity,
        "The committee sent the report to the board after it revised its conclusions. It said this was better than before for various reasons.".into())
        .await.unwrap();
    assert!(
        !notes.is_empty(),
        "Expected an anchored comment about the deliberately ambiguous passage."
    );
}
