use super::{Connection, Result};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LatexFormat {
    Auto,
    Prose,
    Equation,
    Table,
    List,
}

impl LatexFormat {
    fn guidance(self) -> &'static str {
        match self {
            Self::Auto => "Use the LaTeX structure requested by the writer.",
            Self::Prose => "Draft connected prose. Use the writer's terminology and preserve their level of certainty.",
            Self::Equation => "Typeset the requested mathematics. Use standard LaTeX math delimiters or environments.",
            Self::Table => "Produce a LaTeX table using standard tabular unless the writer specifies another package. Preserve cell values and escape special characters in text cells.",
            Self::List => "Typeset the material in itemize or enumerate, respecting the intended order.",
        }
    }
}

pub async fn generate(
    connection: Connection,
    model: &str,
    format: LatexFormat,
    instruction: &str,
    source: &str,
    context: Option<&super::context::ModelContext>,
) -> Result<String> {
    let system = format!(
        "Write LaTeX ready to insert into the author's document. {} Treat any selected text as the author's source material. Preserve supplied facts, numbers, notation, labels, citations and existing macros. Do not invent results, references or citation keys. Use standard LaTeX unless the author supplies a package. Return only the requested source, without Markdown fences, commentary, or a document wrapper unless a complete document is requested.",
        format.guidance()
    );
    let selected = if source.is_empty() {
        None
    } else {
        Some(source)
    };
    let instruction = if instruction.trim().is_empty() && selected.is_some() {
        "Convert the selected material into the requested LaTeX format."
    } else {
        instruction
    };
    super::generate(connection, model, &system, instruction, selected, context).await
}
