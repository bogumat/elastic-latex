use super::Result;
use crate::projects::Project;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
};

#[derive(Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ModelContext {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub section: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub before: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub after: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub setup: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub labels: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub citation_keys: String,
}

impl ModelContext {
    pub fn validate(&self) -> Result<()> {
        for (text, limit) in [
            (&self.section, 512),
            (&self.before, 1536),
            (&self.after, 1536),
            (&self.setup, 3072),
            (&self.labels, 1024),
            (&self.citation_keys, 1024),
        ] {
            if text.len() > limit {
                return Err("The document context exceeds its size limit.".into());
            }
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct SourceWindow {
    pub text: String,
    pub tail: String,
}

fn decode(bytes: &[u8]) -> Result<String> {
    std::str::from_utf8(bytes)
        .map(|s| s.replace("\r\n", "\n").replace('\r', "\n"))
        .map_err(|_| "Document context must be UTF-8 text.".into())
}

// A root can declare its bibliography at the end of a long manuscript.
pub fn read_source_window(
    project: &Project,
    relative: &str,
    include_tail: bool,
) -> Result<SourceWindow> {
    if !relative.ends_with(".tex") && !relative.ends_with(".bib") {
        return Err("Choose a TeX or BibTeX context file.".into());
    }
    let path = project.resolve(relative)?;
    if !path.is_file() {
        return Err("Select a regular context file.".into());
    }
    const HEAD: usize = 32 * 1024;
    const TAIL: i64 = 8 * 1024;
    let io_error = |_| "Could not read the context file.";
    let mut file = File::open(path).map_err(io_error)?;
    let mut bytes = Vec::new();
    (&mut file)
        .take(HEAD as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    let mut tail = String::new();
    if bytes.len() > HEAD {
        let end = bytes[..HEAD]
            .iter()
            .rposition(|b| *b == b'\n')
            .map_or(0, |i| i + 1);
        bytes.truncate(end);
        if include_tail {
            file.seek(SeekFrom::End(-TAIL)).map_err(io_error)?;
            let mut last = Vec::new();
            file.take(TAIL as u64)
                .read_to_end(&mut last)
                .map_err(io_error)?;
            if let Some(i) = last.iter().position(|b| *b == b'\n') {
                tail = decode(&last[i + 1..])?;
            }
        }
    }
    Ok(SourceWindow {
        text: decode(&bytes)?,
        tail,
    })
}
