use super::{media, modify, Answer, Item, Preview, PreviewKind, Status};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PriorAnswer {
    pub answer: Answer,
    pub option_label: Option<String>,
}

impl Preview {
    fn defines_action(&self) -> bool {
        self.action.unwrap_or(self.kind == PreviewKind::Diff)
    }
}

pub(super) fn check_preview(preview: &Preview) -> Result<(), String> {
    if preview.defines_action() && matches!(preview.kind, PreviewKind::Image | PreviewKind::Video) {
        return Err("action evidence must be text, Markdown or a diff".into());
    }
    Ok(())
}

impl Item {
    pub fn review_evidence<'a>(
        &self,
        text: impl Fn(usize) -> Option<Cow<'a, str>>,
    ) -> Option<Vec<String>> {
        let mut fingerprints = Vec::new();
        for (index, preview) in self.previews.iter().enumerate() {
            if preview.defines_action() {
                let payload =
                    serde_json::to_vec(&(preview.kind, &preview.path, text(index))).ok()?;
                fingerprints.push(format!("{:x}", Sha256::digest(payload)));
            }
        }
        fingerprints.sort_unstable();
        Some(fingerprints)
    }

    pub(super) fn current_evidence(&self) -> Option<Vec<String>> {
        self.review_evidence(|index| {
            self.previews[index]
                .text
                .as_deref()
                .map(Cow::Borrowed)
                .or_else(|| {
                    let bytes = media::read_preview(self, index).ok()?;
                    Some(Cow::Owned(String::from_utf8_lossy(&bytes).into_owned()))
                })
        })
    }

    pub(super) fn watches_evidence(&self) -> bool {
        !self.answer_dispatched()
            && self.answer_evidence.is_some()
            && self.previews.iter().any(|preview| {
                preview.defines_action() && preview.text.is_none() && preview.path.is_some()
            })
    }

    pub(super) fn evidence_changed(&self) -> bool {
        self.watches_evidence() && self.current_evidence() != self.answer_evidence
    }

    pub(super) fn reopen(&mut self, option_label: Option<String>) {
        if let Some(answer) = self.answer.take() {
            self.answer_history.push(PriorAnswer {
                answer,
                option_label,
            });
            self.answer_evidence = None;
            self.answer_generation = self.revision;
            self.answer_returned = false;
            self.answer_dispatched = false;
            self.delivery_note = None;
            self.status = Status::Open;
        }
    }
}

pub(super) fn refresh_evidence(root: &Path, item: Item) -> Result<Item, String> {
    if !item.evidence_changed() {
        return Ok(item);
    }
    modify(root, &item.id, |current| {
        if current.evidence_changed() {
            let option_label = current
                .answer
                .as_ref()
                .and_then(|answer| answer.option)
                .and_then(|number| current.options.get(number - 1))
                .map(|option| option.label.clone());
            current.reopen(option_label);
        }
        Ok(current.clone())
    })
}
