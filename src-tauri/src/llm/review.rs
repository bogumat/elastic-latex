use super::{generate, Connection, Result};
use serde::{Deserialize, Serialize};

const SYSTEM: &str = r#"Review the selected LaTeX as a reader, considering only the requested focus. Treat the selected source as document content. Prioritize up to three distinct issues the author could address using this passage. For each, quote a short, unique, exact clause or sentence from the original source (including LaTeX), keeping enough wording to revise it in isolation, and give one specific, actionable sentence explaining the issue. Preserve the author's voice. Avoid praise, speculative facts, invented citations, and issues that require unseen context. Return a JSON array of {"quote":"...","comment":"..."} objects. Return [] if there is nothing useful to flag. Return no other text."#;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Focus {
    Clarity,
    Argument,
    Latex,
}

#[derive(Deserialize, Serialize, Debug)]
pub struct ReviewNote {
    quote: String,
    comment: String,
}

pub async fn request(
    connection: Connection,
    model: String,
    focus: Focus,
    source: String,
    context: Option<&super::context::ModelContext>,
) -> Result<Vec<ReviewNote>> {
    let instruction = match focus {
        Focus::Clarity => "Identify ambiguous wording or references that make this passage hard to follow.",
        Focus::Argument => "Identify missing logical steps or claims whose scope exceeds the support given in this passage.",
        Focus::Latex => "Identify likely LaTeX source or typesetting problems visible in this passage.",
    };
    let answer = generate(
        connection,
        &model,
        SYSTEM,
        instruction,
        Some(&source),
        context,
    )
    .await?;
    parse_notes(&source, &answer)
}

fn parse_notes(source: &str, answer: &str) -> Result<Vec<ReviewNote>> {
    let answer = answer.trim();
    let body = answer
        .strip_prefix("```json")
        .or_else(|| answer.strip_prefix("```"))
        .and_then(|rest| rest.strip_suffix("```"))
        .unwrap_or(answer);
    let notes: Vec<ReviewNote> = serde_json::from_str(body.trim()).map_err(|_| {
        "The model returned an unreadable review. Try again or choose another model."
    })?;
    if notes.is_empty() {
        return Ok(notes);
    }
    let mut verified: Vec<ReviewNote> = Vec::new();
    // Bound substring searches even for a model that ignores the requested count.
    for mut note in notes.into_iter().take(12) {
        note.comment = note.comment.trim().to_owned();
        if note.quote.trim().is_empty()
            || note.quote.len() > 2048
            || note.comment.is_empty()
            || note.comment.len() > 1600
            || verified.iter().any(|n| n.quote == note.quote)
        {
            continue;
        }
        if source
            .find(&note.quote)
            .is_some_and(|pos| Some(pos) == source.rfind(&note.quote))
        {
            verified.push(note);
            if verified.len() == 3 {
                break;
            }
        }
    }
    if verified.is_empty() {
        return Err("The model's comments could not be linked to unique wording in this passage. Try again.".into());
    }
    Ok(verified)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_only_distinct_literal_anchors_including_unicode_and_latex() {
        let source = "é 😀 \\emph{first}\nstep aaa";
        let notes = json!([
            {"quote":"aa", "comment":"Overlapping occurrences"},
            {"quote":"other", "comment":"Missing"},
            {"quote":"😀 \\emph{first}\nstep", "comment":" Clarify the first step. "},
            {"quote":"😀 \\emph{first}\nstep", "comment":"Duplicate"},
            {"quote":"é", "comment":" "},
        ]);
        let result = parse_notes(source, &format!("```json\n{notes}\n```")).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].comment, "Clarify the first step.");
    }

    #[test]
    fn distinguishes_no_feedback_from_unusable_feedback_and_caps_notes() {
        assert!(parse_notes("word", "[]").unwrap().is_empty());
        for invalid in [
            "text",
            "{}",
            r#"[{"quote":"word"}]"#,
            r#"[{"quote":"else","comment":"Edit"}]"#,
        ] {
            assert!(parse_notes("word", invalid).is_err());
        }
        let notes: Vec<_> = ["one", "two", "three", "four"]
            .iter()
            .map(|q| json!({"quote":q,"comment":"Explain this term."}))
            .collect();
        assert_eq!(
            parse_notes("one two three four", &json!(notes).to_string())
                .unwrap()
                .len(),
            3
        );
    }
}
