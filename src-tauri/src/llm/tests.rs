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
        None,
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
        "The committee sent the report to the board after it revised its conclusions. It said this was better than before for various reasons.".into(), None)
        .await.unwrap();
    assert!(
        !notes.is_empty(),
        "Expected an anchored comment about the deliberately ambiguous passage."
    );
}

#[tokio::test]
#[ignore = "requires a separately running Ollama and ELASTIC_TEST_MODEL"]
async fn draft_with_installed_ollama_model() {
    let Ok(model) = std::env::var("ELASTIC_TEST_MODEL") else {
        return;
    };
    let connection = || Connection {
        provider: Provider::Ollama,
        endpoint: std::env::var("ELASTIC_TEST_OLLAMA_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:11434".into()),
    };
    let table = draft::generate(
        connection(),
        &model,
        draft::LatexFormat::Table,
        "Use a plain two-column tabular. Keep the numbers as digits.",
        "Trial | Count\nA | 17\nB | 23",
        None,
    )
    .await
    .unwrap();
    assert!(table.contains(r"\begin{tabular}") && table.contains(r"\end{tabular}"));
    assert!(table.contains("17") && table.contains("23") && !table.contains("```"));
    let prose = draft::generate(connection(), &model, draft::LatexFormat::Prose,
        "Write one plain sentence reporting that 17 of 23 samples were accepted. Use the digits 17 and 23.", "", None).await.unwrap();
    assert!(prose.contains("17") && prose.contains("23") && !prose.contains("```"));
    println!("Synthetic LaTeX draft\n{prose}\n\n{table}");
}

#[tokio::test]
async fn a_draft_requires_instructions_or_notes_and_enforces_the_existing_size_limit() {
    let connection = || Connection {
        provider: Provider::Ollama,
        endpoint: "invalid".into(),
    };
    let empty = draft::generate(connection(), "m", draft::LatexFormat::Auto, " ", "", None).await;
    assert!(empty.unwrap_err().contains("instruction"));
    let too_large = "x".repeat(128 * 1024 + 1);
    assert!(draft::generate(
        connection(),
        "m",
        draft::LatexFormat::Auto,
        "",
        &too_large,
        None
    )
    .await
    .unwrap_err()
    .contains("smaller passage"));
}

#[test]
fn context_accepts_known_fields_and_enforces_utf8_byte_limits() {
    let value = json!({"setup":"\\usepackage{booktabs}", "citationKeys":"Leung2023"});
    let parsed: context::ModelContext = serde_json::from_value(value.clone()).unwrap();
    parsed.validate().unwrap();
    assert_eq!(json!(parsed), value);
    assert!(serde_json::from_value::<context::ModelContext>(json!({"path":"/tmp/doc"})).is_err());
    let mut ctx = context::ModelContext {
        before: "😀".repeat(384),
        ..Default::default()
    };
    ctx.validate().unwrap();
    ctx.before.push('a');
    assert!(ctx.validate().is_err());
}

#[test]
fn reads_only_a_contained_text_prefix_at_complete_line_boundaries() {
    use std::fs;
    let dir = tempfile::tempdir().unwrap();
    let project = crate::projects::Project::open(dir.path()).unwrap();
    fs::write(
        dir.path().join("main.tex"),
        format!(
            "\\documentclass{{article}}\r\n{}\n\\bibliography{{refs}}",
            "😀".repeat(9000)
        ),
    )
    .unwrap();
    assert_eq!(
        context::read_source_window(&project, "main.tex", true)
            .unwrap()
            .text,
        "\\documentclass{article}\n"
    );
    assert_eq!(
        context::read_source_window(&project, "main.tex", true)
            .unwrap()
            .tail,
        r"\bibliography{refs}"
    );
    fs::write(dir.path().join("refs.bib"), "@book{Key,\n}").unwrap();
    assert!(context::read_source_window(&project, "refs.bib", false)
        .unwrap()
        .text
        .contains("Key"));
    assert!(context::read_source_window(&project, "../other.tex", false).is_err());
    assert!(context::read_source_window(&project, "notes.log", false).is_err());
}

#[tokio::test]
#[ignore = "requires a separately running Ollama and ELASTIC_TEST_MODEL"]
async fn contextual_draft_with_installed_ollama_model() {
    let Ok(model) = std::env::var("ELASTIC_TEST_MODEL") else {
        return;
    };
    let connection = Connection {
        provider: Provider::Ollama,
        endpoint: std::env::var("ELASTIC_TEST_OLLAMA_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:11434".into()),
    };
    let ctx = context::ModelContext {
        setup: r"\newcommand{\papervec}[1]{\mathbf{#1}}".into(),
        labels: "fig:detector".into(),
        ..Default::default()
    };
    let text = draft::generate(connection, &model, draft::LatexFormat::Prose,
        "Write one sentence referring to the supplied figure with a LaTeX cross-reference and typeset the vector x in math mode using the project's provided vector macro.", "", Some(&ctx)).await.unwrap();
    assert!(
        text.contains(r"\papervec{x}") && text.contains(r"{fig:detector}"),
        "{text}"
    );
    println!("Contextual LaTeX draft\n{text}");
}
