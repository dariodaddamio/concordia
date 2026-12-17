use super::*;
use serde::{Deserialize, Serialize};
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Question {
    prompt: String,
    options: Vec<String>,
    #[serde(default)]
    multiple: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Origin {
    pub provider: ProviderKind,
    pub account: String,
    pub session: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Snapshot {
    id: String,
    origin: Option<Origin>,
    questions: Vec<Question>,
    current: usize,
    selected: usize,
    answers: Vec<String>,
    selections: Vec<Vec<usize>>,
    selected_options: Vec<usize>,
    texts: Vec<Option<String>>,
    note: String,
    source: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Saved {
    pub conversation: String,
    bundles: Vec<Snapshot>,
    completed: Vec<String>,
}

impl Saved {
    pub fn waiting(&self) -> bool {
        !self.bundles.is_empty()
    }
}

#[derive(Default)]
pub(super) struct State {
    questions: Vec<Question>,
    current: usize,
    selected: usize,
    answers: Vec<String>,
    pub focused: bool,
    pub auto_focused: bool,
    last_source: String,
    pressed: Option<usize>,
    native: Option<crate::provider::turn::NativeRequest>,
    pending_native: std::collections::VecDeque<crate::provider::turn::NativeRequest>,
    native_selections: Vec<Vec<usize>>,
    native_selected: Vec<usize>,
    native_texts: Vec<Option<String>>,
    note: String,
    scroll: usize,
    origin: Option<Origin>,
    id: String,
    pending: std::collections::VecDeque<Snapshot>,
    completed: std::collections::VecDeque<String>,
    revision: u64,
}

#[cfg(test)]
fn native_attention_identity(native_session_id: &str, request_id: &serde_json::Value) -> String {
    format!("native:{native_session_id}:{request_id}")
}

fn pending_native_snapshot(request: &crate::provider::turn::NativeRequest) -> Option<Snapshot> {
    if !matches!(
        request.kind(),
        crate::provider::interaction::NativeInteraction::Questions(_)
            | crate::provider::interaction::NativeInteraction::CodexQuestions(_)
    ) {
        return None;
    }
    let envelope = request.envelope();
    Some(Snapshot {
        id: format!("native:{}:{}", envelope.connection_id, envelope.request_id),
        origin: envelope.owner.as_ref().map(|owner| Origin {
            provider: owner.provider,
            account: owner.account.clone(),
            session: Some(envelope.native_session_id.clone()),
        }),
        questions: native_questions(request)
            .into_iter()
            .enumerate()
            .map(|(index, (prompt, options))| Question {
                prompt,
                options,
                multiple: request.allows_multiple(index),
            })
            .collect(),
        current: 0,
        selected: 0,
        answers: Vec::new(),
        selections: Vec::new(),
        selected_options: Vec::new(),
        texts: Vec::new(),
        note: String::new(),
        source: String::new(),
    })
}

impl State {
    pub fn revision(&self) -> u64 {
        self.revision
    }
    fn changed(&mut self) {
        self.revision = self.revision.wrapping_add(1);
    }
    fn snapshot(&self) -> Option<Snapshot> {
        if !self.waiting()
            || self.native.as_ref().is_some_and(|request| {
                matches!(
                    request.kind(),
                    crate::provider::interaction::NativeInteraction::Permission { .. }
                        | crate::provider::interaction::NativeInteraction::CodexPermission { .. }
                        | crate::provider::interaction::NativeInteraction::PlanApproval { .. }
                )
            })
        {
            return None;
        }
        let mut questions = self.questions.clone();
        if let Some(native) = &self.native {
            for (index, question) in questions.iter_mut().enumerate() {
                question.multiple = native.allows_multiple(index);
            }
        }
        Some(Snapshot {
            id: self.id.clone(),
            origin: self.origin.clone(),
            questions,
            current: self.current,
            selected: self.selected,
            answers: self.answers.clone(),
            selections: self.native_selections.clone(),
            selected_options: self.native_selected.clone(),
            texts: self.native_texts.clone(),
            note: self.note.clone(),
            source: self.last_source.clone(),
        })
    }

    fn load(&mut self, snapshot: Snapshot) {
        self.changed();
        self.id = snapshot.id;
        self.origin = snapshot.origin;
        self.questions = snapshot.questions;
        self.current = snapshot.current;
        self.selected = snapshot.selected;
        self.answers = snapshot.answers;
        self.native_selections = snapshot.selections;
        self.native_selected = snapshot.selected_options;
        self.native_texts = snapshot.texts;
        self.note = snapshot.note;
        self.last_source = snapshot.source;
        self.focused = false;
        self.auto_focused = false;
        self.scroll = 0;
    }

    pub fn saved(&self, conversation: &str) -> Saved {
        Saved {
            conversation: conversation.into(),
            bundles: self
                .snapshot()
                .into_iter()
                .chain(self.pending.iter().cloned())
                .chain(
                    self.pending_native
                        .iter()
                        .filter_map(pending_native_snapshot),
                )
                .collect(),
            completed: self.completed.iter().cloned().collect(),
        }
    }

    pub fn handoff_context(&self) -> Option<String> {
        let saved = self.saved("");
        if !saved.waiting() {
            return None;
        }
        let mut text = String::from("[Pending task clarifications]\nThese questions follow this task from the original agent. No answer has been received for the pending parts. Continue only independent read-only investigation; wait before edits or dependent actions. This is not a native approval.\n");
        for bundle in saved.bundles {
            if let Some(origin) = bundle.origin {
                text.push_str(&format!(
                    "Source: {} / {} / session {}\n",
                    origin.provider.as_str(),
                    origin.account,
                    origin.session.as_deref().unwrap_or("unreported")
                ));
            }
            for answer in bundle.answers {
                text.push_str(&format!("Answered part: {answer}\n"));
            }
            for question in bundle.questions.iter().skip(bundle.current) {
                text.push_str(&format!("Pending: {}\n", question.prompt));
            }
        }
        if text.chars().count() > 4000 {
            text = text.chars().take(4000).collect();
            text.push_str(
                "\n[Additional clarification text remains in Concordia's question panel.]",
            );
        }
        Some(text)
    }

    pub fn restore(&mut self, saved: Saved, conversation: &str) -> Result<(), String> {
        if saved.conversation != conversation {
            return Err("saved clarifications belong to another task".into());
        }
        if saved.bundles.len() > 16
            || saved.completed.len() > 128
            || saved.bundles.iter().any(|s| {
                s.questions.is_empty()
                    || s.questions.len() > 4
                    || s.current >= s.questions.len()
                    || s.answers.len() != s.current
                    || s.note.len() > 4096
                    || s.source.len() > 128 * 1024
                    || s.id.len() > 128 * 1024
                    || s.answers.iter().any(|answer| answer.len() > 48 * 1024)
                    || s.questions.iter().any(|q| {
                        q.prompt.is_empty()
                            || q.prompt.len() > 8192
                            || q.options.len() > 9
                            || q.options.iter().any(|o| o.len() > 8192)
                    })
            })
        {
            return Err("saved clarifications are invalid; original recovery kept".into());
        }
        self.clear();
        self.pending = saved.bundles.into();
        self.completed = saved.completed.into();
        if let Some(snapshot) = self.pending.pop_front() {
            self.load(snapshot);
        }
        Ok(())
    }

    pub fn offer_owned(
        &mut self,
        text: &str,
        structured: bool,
        origin: Origin,
        id: String,
    ) -> Result<bool, String> {
        if text.len() > 128 * 1024 {
            return Err("question payload exceeds 128 KiB".into());
        }
        if self.completed.contains(&id) || self.id == id || self.pending.iter().any(|s| s.id == id)
        {
            return Ok(false);
        }
        let questions = if structured {
            parse_tool(text)
        } else {
            parse(text)
        };
        if questions.is_empty() {
            return Err("question payload could not be displayed".into());
        }
        if self.pending.len() + usize::from(self.waiting()) >= 8 {
            return Err("this task already has eight pending question bundles".into());
        }
        let snapshot = Snapshot {
            id,
            origin: Some(origin),
            questions,
            current: 0,
            selected: 0,
            answers: Vec::new(),
            selections: Vec::new(),
            selected_options: Vec::new(),
            texts: Vec::new(),
            note: String::new(),
            source: text.into(),
        };
        if self.waiting() {
            self.pending.push_back(snapshot);
        } else {
            self.load(snapshot);
        }
        self.changed();
        Ok(true)
    }

    pub fn remove_owned(&mut self, id: &str) {
        self.pending.retain(|snapshot| snapshot.id != id);
        if self.native.is_none() && self.id == id {
            self.reset_visible();
            if let Some(snapshot) = self.pending.pop_front() {
                self.load(snapshot);
            }
        }
    }

    fn allows_multiple(&self) -> bool {
        self.native.as_ref().map_or_else(
            || self.questions.get(self.current).is_some_and(|q| q.multiple),
            |request| request.allows_multiple(self.current),
        )
    }

    pub fn native_waiting(&self) -> bool {
        self.native.is_some()
    }

    pub fn waiting(&self) -> bool {
        !self.questions.is_empty()
    }

    pub(super) fn native_approval_waiting(&self) -> bool {
        self.native.as_ref().is_some_and(|request| {
            request.is_active()
                && matches!(
                    request.kind(),
                    crate::provider::interaction::NativeInteraction::Permission { .. }
                        | crate::provider::interaction::NativeInteraction::CodexPermission { .. }
                        | crate::provider::interaction::NativeInteraction::PlanApproval { .. }
                )
        })
    }

    pub(super) fn native_session_id(&self) -> Option<String> {
        self.native
            .as_ref()
            .filter(|request| request.is_active())
            .map(|request| request.envelope().native_session_id.clone())
    }

    pub(super) fn origin_session_id(&self) -> Option<&str> {
        self.origin.as_ref()?.session.as_deref()
    }

    pub(super) fn attention<'a>(
        &self,
        cards: impl Iterator<Item = &'a StreamCard>,
    ) -> Option<(String, String, crate::needs_you::Decision)> {
        let question = self.questions.get(self.current)?;
        let request = describe_question(&question.prompt, &question.options);
        let id = format!("{}:{}:{request}", self.id, self.current);
        let mut decision = self.native.as_ref().map_or_else(
            || crate::needs_you::Decision {
                blocker: "The agent is waiting for clarification before continuing.".into(),
                previews: Vec::new(),
                can_reply: true,
                queued: false,
            },
            |native| native_decision(native, self.native_approval_waiting(), cards),
        );
        decision.can_reply = self.questions.len() == 1 && self.note_allowed();
        Some((id, request, decision))
    }

    pub(super) fn queued_attention(
        &self,
    ) -> Vec<(
        String,
        crate::needs_you::ItemKind,
        String,
        crate::needs_you::Decision,
    )> {
        use crate::needs_you::{Decision, ItemKind};
        use crate::provider::interaction::NativeInteraction;
        let deferred = "An earlier request in this chat must be answered first.";
        let native = self
            .pending_native
            .iter()
            .filter(|request| request.is_active())
            .filter_map(|request| {
                let (prompt, options) = native_questions(request).into_iter().next()?;
                let description = describe_question(&prompt, &options);
                let envelope = request.envelope();
                let key = format!(
                    "native:{}:{}:0:{description}",
                    envelope.connection_id, envelope.request_id
                );
                let approval = !matches!(
                    request.kind(),
                    NativeInteraction::Questions(_) | NativeInteraction::CodexQuestions(_)
                );
                let mut decision = native_decision(request, approval, std::iter::empty());
                decision.blocker = format!("{deferred} {}", decision.blocker);
                decision.can_reply = false;
                decision.queued = true;
                Some((
                    key,
                    if approval {
                        ItemKind::Approval
                    } else {
                        ItemKind::Question
                    },
                    description,
                    decision,
                ))
            });
        let saved = self.pending.iter().filter_map(|snapshot| {
            let question = snapshot.questions.get(snapshot.current)?;
            let description = describe_question(&question.prompt, &question.options);
            let key = format!("{}:{}:{description}", snapshot.id, snapshot.current);
            Some((
                key,
                ItemKind::Question,
                description,
                Decision {
                    blocker: deferred.into(),
                    previews: Vec::new(),
                    can_reply: false,
                    queued: true,
                },
            ))
        });
        native.chain(saved).collect()
    }

    pub fn refresh_native(&mut self) -> bool {
        if self
            .native
            .as_ref()
            .is_some_and(|request| !request.is_active())
        {
            if let Some(snapshot) = self.snapshot() {
                self.pending.push_front(snapshot);
            }
            self.advance_native();
            return true;
        }
        false
    }
    pub fn clear(&mut self) {
        for request in self.pending_native.drain(..) {
            request.invalidate();
        }
        self.pending.clear();
        self.completed.clear();
        self.reset_visible();
    }
    fn reset_visible(&mut self) {
        self.changed();
        if let Some(request) = self.native.take() {
            request.invalidate();
        }
        self.native_selections.clear();
        self.native_selected.clear();
        self.native_texts.clear();
        self.answers.clear();
        self.current = 0;
        self.selected = 0;
        self.origin = None;
        self.id.clear();
        self.questions.clear();
        self.focused = false;
        self.auto_focused = false;
        self.last_source.clear();
        self.note.clear();
        self.scroll = 0;
    }
    pub fn cancel_native(&mut self) {
        if self.native.is_some() {
            if let Some(snapshot) = self.snapshot() {
                self.pending.push_front(snapshot);
            }
            for request in self.pending_native.drain(..) {
                if let Some(snapshot) = pending_native_snapshot(&request) {
                    self.pending.push_back(snapshot);
                }
                request.invalidate();
            }
            self.advance_native();
        }
    }
    fn advance_native(&mut self) {
        let mut pending = std::mem::take(&mut self.pending_native);
        self.reset_visible();
        while let Some(request) = pending.pop_front() {
            if request.is_active() {
                self.offer_native(request, false);
                self.pending_native = pending;
                return;
            }
        }
        if let Some(snapshot) = self.pending.pop_front() {
            self.load(snapshot);
        }
    }
    #[cfg(test)]
    pub fn offer(&mut self, text: &str) {
        self.offer_questions(text, false);
    }

    #[cfg(test)]
    pub fn offer_tool(&mut self, text: &str) {
        self.offer_questions(text, true);
    }

    #[cfg(test)]
    fn offer_questions(&mut self, text: &str, structured: bool) {
        if self.native.is_some() {
            return;
        }
        if text.len() > 128 * 1024 || self.last_source == text {
            return;
        }
        let questions = if structured {
            parse_tool(text)
        } else {
            parse(text)
        };
        if questions.is_empty() {
            return;
        }
        if self.waiting() {
            if self.pending.iter().any(|s| s.source == text) || self.pending.len() >= 7 {
                return;
            }
            let snapshot = Snapshot {
                id: text.into(),
                origin: None,
                questions,
                current: 0,
                selected: 0,
                answers: Vec::new(),
                selections: Vec::new(),
                selected_options: Vec::new(),
                texts: Vec::new(),
                note: String::new(),
                source: text.into(),
            };
            self.pending.push_back(snapshot);
            return;
        }
        self.last_source = text.into();
        self.id = text.into();
        self.questions = questions;
        self.current = 0;
        self.selected = 0;
        self.answers.clear();
        self.note.clear();
        self.scroll = 0;
        self.focused = false;
        self.auto_focused = false;
    }
    fn rows(&self) -> usize {
        self.questions
            .get(self.current)
            .map_or(0, |q| q.options.len() + usize::from(self.note_allowed()))
    }
    fn note_allowed(&self) -> bool {
        self.native
            .as_ref()
            .is_none_or(|request| request.allows_text(self.current))
    }
    pub fn offer_native(&mut self, request: crate::provider::turn::NativeRequest, focus: bool) {
        self.refresh_native();
        if self
            .native
            .as_ref()
            .is_some_and(|current| current.is_active())
        {
            if self.pending_native.len() < 7 {
                self.pending_native.push_back(request);
                self.changed();
            } else {
                request.cancel();
            }
            return;
        }
        if let Some(snapshot) = self.snapshot() {
            self.pending.push_front(snapshot);
        }
        self.reset_visible();
        self.questions = native_questions(&request)
            .into_iter()
            .map(|(prompt, options)| Question {
                prompt,
                options,
                multiple: false,
            })
            .collect();
        if self.questions.is_empty()
            || self
                .questions
                .iter()
                .enumerate()
                .any(|(index, q)| q.options.is_empty() && !request.allows_text(index))
        {
            request.cancel();
            self.advance_native();
            return;
        }
        self.current = 0;
        self.selected = 0;
        self.answers.clear();
        self.focused = focus;
        self.auto_focused = false;
        let envelope = request.envelope();
        self.id = format!("native:{}:{}", envelope.connection_id, envelope.request_id);
        self.origin = envelope.owner.as_ref().map(|owner| Origin {
            provider: owner.provider,
            account: owner.account.clone(),
            session: Some(envelope.native_session_id.clone()),
        });
        self.native = Some(request);
    }
}

impl State {
    fn append_note(&mut self, value: &str) -> bool {
        let accepted = crate::provider::interaction::append_reply(&mut self.note, value);
        if accepted {
            self.changed();
        }
        accepted
    }
}

pub(super) fn describe_question(prompt: &str, options: &[String]) -> String {
    std::iter::once(prompt.to_owned())
        .chain(
            options
                .iter()
                .enumerate()
                .map(|(i, label)| format!("{}. {label}", i + 1)),
        )
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn native_decision<'a>(
    request: &crate::provider::turn::NativeRequest,
    approval: bool,
    mut cards: impl Iterator<Item = &'a StreamCard>,
) -> crate::needs_you::Decision {
    use crate::inbox::{Preview, PreviewKind};
    let fields = [
        ("/plan", "Proposed plan", PreviewKind::Markdown),
        ("/diff", "Proposed diff", PreviewKind::Diff),
        ("/fileChanges", "File changes", PreviewKind::Text),
        ("/command", "Command", PreviewKind::Text),
        ("/cwd", "Working directory", PreviewKind::Text),
        ("/permissions", "Requested permissions", PreviewKind::Text),
        ("/toolCall/rawInput", "Tool input", PreviewKind::Text),
        ("/toolCall/locations", "Affected files", PreviewKind::Text),
        ("/toolCall/content", "Tool evidence", PreviewKind::Text),
    ];
    let preview = |kind, label: &str, text: &str| {
        let mut chars = text.chars();
        let mut excerpt: String = chars.by_ref().take(8192).collect();
        if chars.next().is_some() {
            excerpt.push_str("\n[Excerpt ends here]");
        }
        Preview {
            kind,
            label: label.into(),
            text: Some(crate::redact::redact(&excerpt).into_owned()),
            path: None,
            action: None,
        }
    };
    let mut previews: Vec<_> = fields
        .into_iter()
        .filter_map(|(pointer, label, kind)| {
            let value = request
                .params
                .pointer(pointer)
                .filter(|value| !value.is_null())?;
            let text = value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned);
            Some(preview(kind, label, &text))
        })
        .collect();
    if request.method == "item/fileChange/requestApproval" {
        if let Some(card) = request.params["itemId"]
            .as_str()
            .and_then(|id| cards.find(|card| card.id == id))
        {
            if let Some(detail) = &card.detail {
                previews.push(preview(PreviewKind::Diff, "Proposed file changes", detail));
            }
        }
    }
    let fallback = if approval {
        "The provider is holding the requested action until you decide."
    } else {
        "The provider is waiting for an answer to continue this turn."
    };
    let blocker = request.params["reason"]
        .as_str()
        .filter(|reason| !reason.trim().is_empty())
        .map_or_else(
            || fallback.to_owned(),
            |reason| reason.chars().take(1000).collect(),
        );
    crate::needs_you::Decision {
        blocker: crate::redact::redact(&blocker).into_owned(),
        previews,
        can_reply: !approval && native_questions(request).len() == 1 && request.allows_text(0),
        queued: false,
    }
}

pub(super) fn reply_from_inbox(app: &mut App, text: &str) -> bool {
    let state = &mut app.questions;
    if !state.note_allowed() || text.trim().is_empty() {
        return false;
    }
    let Some(option) = state.questions.get(state.current).map(|q| q.options.len()) else {
        return false;
    };
    let mut note = String::new();
    if !crate::provider::interaction::append_reply(&mut note, text) {
        return false;
    }
    state.note = note;
    choose(app, option)
}

pub(super) fn native_questions(
    request: &crate::provider::turn::NativeRequest,
) -> Vec<(String, Vec<String>)> {
    use crate::provider::interaction::{DecisionScope, NativeInteraction};
    match request.kind() {
        NativeInteraction::Permission { title, options }
        | NativeInteraction::CodexPermission { title, options }
        | NativeInteraction::PlanApproval { title, options } => vec![(
            title.clone(),
            options
                .iter()
                .map(|option| {
                    format!(
                        "{} · {}",
                        option.label,
                        match option.scope {
                            DecisionScope::Once => "once",
                            DecisionScope::Session => "this session",
                            DecisionScope::Always => "always",
                            DecisionScope::Unknown => "scope unknown",
                        }
                    )
                })
                .collect(),
        )],
        NativeInteraction::Questions(questions) | NativeInteraction::CodexQuestions(questions) => {
            questions
                .iter()
                .map(|question| {
                    (
                        question.prompt.clone(),
                        question
                            .options
                            .iter()
                            .map(|option| option.label.clone())
                            .collect(),
                    )
                })
                .collect()
        }
    }
}
fn option(line: &str) -> Option<String> {
    let line = line.trim();
    let value = if let Some(s) = line
        .strip_prefix("- ")
        .or_else(|| line.strip_prefix("* "))
        .or_else(|| line.strip_prefix("• "))
    {
        s
    } else {
        let n = line.find(['.', ')'])?;
        if n == 0
            || n > 2
            || !(line[..n].bytes().all(|b| b.is_ascii_digit())
                || n == 1 && line.as_bytes()[0].is_ascii_alphabetic())
        {
            return None;
        }
        line[n + 1..].strip_prefix(' ')?
    };
    let value = plain(value);
    (!value.is_empty() && value.len() <= 1200).then_some(value)
}
fn plain(text: &str) -> String {
    text.replace("**", "").replace('`', "").trim().to_owned()
}
fn asks(line: &str) -> bool {
    if option(line).is_some() || line.starts_with([' ', '\t']) {
        return false;
    }
    let line = line.trim_start_matches('#').trim();
    let end = line.trim_end().trim_end_matches(['*', '_', ':', ' ']);
    let lower = end.trim_start_matches(['*', '_']).to_ascii_lowercase();
    end.ends_with('?')
        || [
            "choose one",
            "pick one",
            "select an option",
            "which option",
            "your preference",
        ]
        .iter()
        .any(|s| lower == *s)
}
fn close(open: &mut Option<Question>, found: &mut Option<Question>, after: &mut usize) {
    if let Some(q) = open.take().filter(|q| q.options.len() >= 2) {
        *found = Some(q);
        *after = 0;
    }
}
fn parse_tool(text: &str) -> Vec<Question> {
    if let Some(start) = text.find('{') {
        if let Some(Ok(value)) = serde_json::Deserializer::from_str(&text[start..])
            .into_iter::<serde_json::Value>()
            .next()
        {
            let value = value.get("arguments").unwrap_or(&value);
            if let Some(questions) = value.get("questions").and_then(|v| v.as_array()) {
                if questions.is_empty() || questions.len() > 4 {
                    return Vec::new();
                }
                return questions
                    .iter()
                    .map(|q| {
                        let prompt = q
                            .get("question")
                            .or_else(|| q.get("title"))?
                            .as_str()?
                            .trim();
                        if prompt.is_empty() || prompt.chars().count() > 2000 {
                            return None;
                        }
                        let options = match q.get("options") {
                            None if q.get("title").is_some() => Vec::new(),
                            Some(options) => {
                                let options = options.as_array()?;
                                if options.is_empty() || options.len() > 9 {
                                    return None;
                                }
                                options
                                    .iter()
                                    .map(|option| {
                                        let label = option.as_str().or_else(|| {
                                            option.get("label").and_then(|label| label.as_str())
                                        })?;
                                        (!label.trim().is_empty() && label.chars().count() <= 2000)
                                            .then(|| label.to_owned())
                                    })
                                    .collect::<Option<Vec<_>>>()?
                            }
                            _ => return None,
                        };
                        (!options.is_empty() || q.get("title").is_some()).then_some(Question {
                            prompt: prompt.to_owned(),
                            options,
                            multiple: q
                                .get("multiple")
                                .and_then(|value| value.as_bool())
                                .unwrap_or(false),
                        })
                    })
                    .collect::<Option<Vec<_>>>()
                    .unwrap_or_default();
            }
        }
    }
    Vec::new()
}

fn parse(text: &str) -> Vec<Question> {
    if let Some(questions) = parse_bundle(text) {
        return questions;
    }
    let mut found: Option<Question> = None;
    let mut after = 0usize;
    let mut open: Option<Question> = None;
    let mut fenced = false;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            close(&mut open, &mut found, &mut after);
            after += 1;
            continue;
        }
        if fenced || line.trim().is_empty() {
            continue;
        }
        if let Some(q) = open.as_mut() {
            if !line.starts_with([' ', '\t']) {
                if let Some(choice) = option(line) {
                    q.options.push(choice);
                    if q.options.len() == 9 {
                        close(&mut open, &mut found, &mut after);
                    }
                    continue;
                }
            } else if let Some(last) = q.options.last_mut() {
                last.push(' ');
                last.push_str(&option(line).unwrap_or_else(|| plain(line)));
                continue;
            }
            close(&mut open, &mut found, &mut after);
        }
        if asks(line) {
            found = None;
            open = Some(Question {
                prompt: plain(line.trim().trim_matches(['*', '#', ' '])),
                options: Vec::new(),
                multiple: false,
            });
            continue;
        }
        after += 1;
    }
    close(&mut open, &mut found, &mut after);
    match found {
        Some(q) if after == 0 => vec![q],
        _ => Vec::new(),
    }
}

fn parse_bundle(text: &str) -> Option<Vec<Question>> {
    if text.len() > 128 * 1024 {
        return Some(Vec::new());
    }
    let lines = text.lines().collect::<Vec<_>>();
    let mut headings = Vec::new();
    let mut fenced = false;
    for (index, line) in lines.iter().enumerate() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced || line.starts_with([' ', '\t']) || option(line).is_some() {
            continue;
        }
        let prompt = plain(line.trim_start_matches('#').trim());
        let first = prompt
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if prompt.contains('?')
            && prompt.len() <= 4096
            && matches!(
                first.as_str(),
                "may"
                    | "can"
                    | "should"
                    | "would"
                    | "do"
                    | "does"
                    | "which"
                    | "what"
                    | "how"
                    | "where"
                    | "when"
                    | "are"
                    | "is"
                    | "will"
            )
        {
            headings.push((index, prompt));
        }
    }
    if headings.len() < 2 {
        return None;
    }
    if headings.len() > 3 {
        return Some(Vec::new());
    }
    if lines[..headings[0].0]
        .iter()
        .rev()
        .find(|line| !line.trim().is_empty())
        .is_some_and(|line| {
            let lower = line.trim().to_ascii_lowercase();
            lower.starts_with("example")
                || lower.starts_with("for example")
                || lower.starts_with("sample")
        })
    {
        return Some(Vec::new());
    }
    let mut questions = Vec::new();
    for (position, (start, prompt)) in headings.iter().enumerate() {
        let end = headings
            .get(position + 1)
            .map_or(lines.len(), |(index, _)| *index);
        let mut question = Question {
            prompt: prompt.clone(),
            options: Vec::new(),
            multiple: false,
        };
        let mut after_choices = false;
        for line in &lines[*start + 1..end] {
            if line.trim().is_empty() {
                continue;
            }
            if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
                return Some(Vec::new());
            }
            if !line.starts_with([' ', '\t']) {
                if let Some(choice) = option(line) {
                    if after_choices || question.options.len() >= 9 {
                        return Some(Vec::new());
                    }
                    question.options.push(choice);
                    continue;
                }
            } else if !after_choices {
                if let Some(last) = question.options.last_mut() {
                    let continuation = option(line).unwrap_or_else(|| plain(line));
                    if last.len() + continuation.len() + 1 > 1200 {
                        return Some(Vec::new());
                    }
                    last.push(' ');
                    last.push_str(&continuation);
                    continue;
                }
            }
            if question.options.is_empty() {
                if question.prompt.len() + line.len() + 1 > 4096 {
                    return Some(Vec::new());
                }
                question.prompt.push(' ');
                question.prompt.push_str(&plain(line));
            } else {
                after_choices = true;
            }
        }
        if question.options.len() < 2 {
            return Some(Vec::new());
        }
        questions.push(question);
    }
    Some(questions)
}
fn choose(app: &mut App, index: usize) -> bool {
    let previous = app.questions.saved(app.deleg.d.conversation_id());
    if app.questions.native.as_ref().is_some_and(|request| {
        !app.native_owner
            .as_ref()
            .is_some_and(|owner| request.is_owned_by(owner))
    }) {
        app.questions.cancel_native();
        app.flash("native request is no longer active");
        return false;
    }
    let s = &mut app.questions;
    let Some(q) = s.questions.get(s.current) else {
        return false;
    };
    let note = s.note.clone();
    let multiple = s.allows_multiple();
    let selected = if index >= q.options.len() {
        Vec::new()
    } else if multiple {
        if s.native_selected.is_empty() {
            vec![index]
        } else {
            s.native_selected.clone()
        }
    } else {
        vec![index]
    };
    if s.note_allowed() && index == q.options.len() {
        if note.trim().is_empty() {
            return false;
        }
        s.answers.push(note);
        if s.native.is_some() {
            s.native_selections.push(selected);
            s.native_texts.push(Some(s.note.clone()));
        }
    } else {
        let Some(_) = q.options.get(index) else {
            return false;
        };
        let answer = selected
            .iter()
            .filter_map(|index| q.options.get(*index))
            .cloned()
            .collect::<Vec<_>>()
            .join(", ");
        s.answers.push(if note.is_empty() {
            format!("{}\n{answer}", q.prompt)
        } else {
            format!("{}\n{answer}\nNote: {note}", q.prompt)
        });
        s.native_selections.push(selected);
        s.native_texts.push(
            (s.native.is_some() && s.note_allowed() && !s.note.trim().is_empty())
                .then(|| s.note.clone()),
        );
    }
    s.note.clear();
    if s.current + 1 < s.questions.len() {
        s.current += 1;
        s.selected = 0;
        s.scroll = 0;
        s.native_selected.clear();
        app.persist_draft_now();
        return true;
    }
    if let Some(native) = s.native.take() {
        let outcome = if let (Some(owner), Ok(result)) = (
            app.native_owner.as_ref(),
            native.choices_with_selections(&s.native_selections, &s.native_texts),
        ) {
            let label = result
                .pointer("/outcome/outcome")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("answered")
                .to_owned();
            native.respond_owned(owner, result).map(|()| label)
        } else {
            native.invalidate();
            Err("Native request is no longer active".into())
        };
        let sent = outcome.is_ok();
        s.advance_native();
        match outcome {
            Ok(label) if native.method == "cursor/create_plan" => {
                let id = format!(
                    "native-plan:{}:{}",
                    native.envelope().connection_id,
                    native.envelope().request_id
                );
                if let Some(mut card) = app
                    .messages
                    .iter()
                    .find_map(|message| message.card.as_ref().filter(|card| card.id == id))
                    .cloned()
                {
                    card.title = format!("Plan {label}");
                    card.status = CardStatus::Done;
                    app.push_card(card);
                }
            }
            Err(error) => app.flash(error),
            _ => {}
        }
        app.persist_draft_now();
        return sent;
    }
    let answer = if let Some(origin) = &s.origin {
        format!(
            "Clarification reply to {} / {} (original session: {}):\n{}",
            origin.provider.as_str(),
            origin.account,
            origin.session.as_deref().unwrap_or("not reported"),
            s.answers.join("\n\n")
        )
    } else {
        s.answers.join("\n\n")
    };
    if !s.id.is_empty() {
        s.completed.push_back(s.id.clone());
    }
    while s.completed.len() > 128 {
        s.completed.pop_front();
    }
    s.reset_visible();
    if let Some(snapshot) = s.pending.pop_front() {
        s.load(snapshot);
    }
    app.queue.items.push(answer);
    if let Err(error) = app.persist_draft_checked() {
        app.queue.items.pop();
        let _ = app
            .questions
            .restore(previous, app.deleg.d.conversation_id());
        app.mirror_recovery_snapshot();
        app.push_system(format!(
            "Reply not queued: {error}. Your question and input are retained."
        ));
        return false;
    }
    if !app.busy && !app.queue.paused {
        app.queue.dispatch.set_automatic();
    }
    app.flash(if app.queue.paused {
        "Reply queued as a follow-up; the queue remains paused (Ctrl+R resumes)."
    } else if app.busy {
        "Reply queued as a follow-up; the active task continues."
    } else {
        "Reply queued as a normal follow-up."
    });
    true
}
#[cfg(test)]
pub(super) fn handle_key(app: &mut App, key: &KeyEvent) -> bool {
    let hits = Hits {
        question_page: 1,
        ..Hits::default()
    };
    handle_key_with_hits(app, &hits, key)
}

pub(super) fn handle_key_with_hits(app: &mut App, hits: &Hits, key: &KeyEvent) -> bool {
    if key.code == KeyCode::F(8) && app.questions.waiting() {
        app.questions.focused = !app.questions.focused;
        app.questions.auto_focused = false;
        app.workspace.focused = None;
        app.queue.focused = false;
        return true;
    }
    if !app.questions.focused
        || app.workspace.focused.is_some()
        || app.queue.focused
        || app.queue.edit.is_some()
        || key
            .modifiers
            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT)
    {
        return false;
    }
    let count = app.questions.rows();
    if count == 0 {
        return false;
    }
    let choices = app
        .questions
        .questions
        .get(app.questions.current)
        .map_or(0, |q| q.options.len());
    let native = app.questions.native.is_some();
    let note_allowed = app.questions.note_allowed();
    match key.code {
        KeyCode::Esc => {
            if let Some(native) = app.questions.native.take() {
                native.cancel();
                app.questions.advance_native();
            } else {
                app.questions.focused = false;
                app.questions.auto_focused = false;
            }
        }
        KeyCode::Up => app.questions.selected = (app.questions.selected + count - 1) % count,
        KeyCode::Down | KeyCode::Tab => {
            app.questions.selected = (app.questions.selected + 1) % count
        }
        KeyCode::Home => app.questions.selected = 0,
        KeyCode::End => app.questions.selected = choices.saturating_sub(1),
        KeyCode::PageUp => {
            app.questions.selected = app
                .questions
                .selected
                .saturating_sub(hits.question_page.max(1))
        }
        KeyCode::PageDown => {
            app.questions.selected =
                (app.questions.selected + hits.question_page.max(1)).min(count - 1)
        }
        KeyCode::Enter if note_allowed && key.modifiers.contains(KeyModifiers::SHIFT) => {
            app.questions.append_note("\n");
            app.questions.selected = choices;
        }
        KeyCode::Char(' ')
            if app.questions.allows_multiple() && app.questions.selected < choices =>
        {
            if let Some(position) = app
                .questions
                .native_selected
                .iter()
                .position(|choice| *choice == app.questions.selected)
            {
                app.questions.native_selected.remove(position);
            } else {
                app.questions.native_selected.push(app.questions.selected);
            }
        }
        KeyCode::Enter => {
            choose(app, app.questions.selected);
        }
        KeyCode::Char(c @ '1'..='9')
            if native
                && app.questions.selected < choices
                && (c as usize - '1' as usize) < choices =>
        {
            choose(app, c as usize - '1' as usize);
        }
        KeyCode::Char('1'..='9') if !native && app.questions.auto_focused => {
            app.questions.focused = false;
            app.questions.auto_focused = false;
            return false;
        }
        KeyCode::Char(c) if note_allowed => {
            if !app.questions.append_note(&c.to_string()) {
                app.flash("Reply exceeds the 4096-byte input limit");
            }
            app.questions.selected = choices;
            app.questions.auto_focused = false;
        }
        KeyCode::Backspace if note_allowed => {
            app.questions.note.pop();
        }
        KeyCode::Char(_) | KeyCode::Backspace => {
            app.questions.focused = false;
            return false;
        }
        _ => return false,
    }
    app.questions.changed();
    true
}
pub(super) fn paste(app: &mut App, text: &str) -> bool {
    if !app.questions.focused
        || app.questions.auto_focused
        || !app.questions.note_allowed()
        || !app.questions.waiting()
    {
        return false;
    }
    if !app.questions.append_note(&text::normalize_newlines(text)) {
        app.flash("Reply paste exceeds 4096 bytes or contains controls; reply retained");
        return true;
    }
    app.questions.selected = app.questions.questions[app.questions.current].options.len();
    true
}
fn wrap(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let mut out = Vec::new();
    for logical in text.split('\n') {
        let mut tokens: Vec<String> = Vec::new();
        let mut current = String::new();
        let mut in_space = false;
        for c in logical.chars() {
            if c == ' ' {
                in_space = true;
            } else if in_space {
                tokens.push(std::mem::take(&mut current));
                in_space = false;
            }
            current.push(c);
        }
        if !current.is_empty() {
            tokens.push(current);
        }
        let mut line = String::new();
        let mut used = 0usize;
        for token in tokens {
            let word = token.trim_end_matches(' ');
            let word_width = word.width();
            if used > 0 && used + word_width > width {
                out.push(std::mem::take(&mut line));
                used = 0;
            }
            if word_width > width {
                for c in token.chars() {
                    let cw = c.width().unwrap_or(0);
                    if used > 0 && used + cw > width {
                        out.push(std::mem::take(&mut line));
                        used = 0;
                    }
                    line.push(c);
                    used += cw;
                }
                continue;
            }
            line.push_str(word);
            used += word_width;
            let spaces = (token.len() - word.len()).min(width - used);
            line.push_str(&" ".repeat(spaces));
            used += spaces;
        }
        out.push(line);
    }
    out
}

const NOTE_HINT: &str =
    "Add a note: type here, then Enter on a choice (or here to send only the note)";
const NOTE_INDENT: usize = 4;

struct DocRow {
    index: usize,
    indent: usize,
    lines: Vec<String>,
    note: bool,
}
struct Doc {
    prompt: Vec<String>,
    rows: Vec<DocRow>,
}
impl Doc {
    fn height(&self) -> usize {
        self.prompt.len() + self.rows.iter().map(|row| row.lines.len()).sum::<usize>()
    }
}

impl State {
    fn doc(&self, inner: usize) -> Option<Doc> {
        let q = self.questions.get(self.current)?;
        let mut title = if self.questions.len() > 1 {
            format!(
                "{} of {} · {}",
                self.current + 1,
                self.questions.len(),
                q.prompt
            )
        } else {
            q.prompt.clone()
        };
        if let Some(origin) = &self.origin {
            let session = origin.session.as_deref().unwrap_or("unreported");
            let shortened = origin
                .session
                .as_ref()
                .and_then(|id| id.char_indices().nth(8));
            let summary = shortened.map_or_else(
                || session.to_owned(),
                |(end, _)| format!("{}…", &session[..end]),
            );
            title.push_str(&format!(
                " · {} / {} · session {summary}",
                origin.provider.as_str(),
                origin.account,
            ));
        }
        let more_waiting = self.pending.len()
            + self
                .pending_native
                .iter()
                .filter(|request| request.is_active())
                .count();
        if more_waiting > 0 {
            title.push_str(&format!(" · {more_waiting} more waiting"));
        }
        let multiple = self.allows_multiple();
        let mut rows = Vec::new();
        for (index, choice) in q.options.iter().enumerate() {
            let indent = 2 + format!("{}. ", index + 1).len() + if multiple { 4 } else { 0 };
            rows.push(DocRow {
                index,
                indent,
                lines: wrap(choice, inner.saturating_sub(indent)),
                note: false,
            });
        }
        if self.note_allowed() {
            let text = if self.note.is_empty() {
                NOTE_HINT.to_owned()
            } else {
                format!("{}▏", self.note.replace('\n', " ↵ "))
            };
            rows.push(DocRow {
                index: q.options.len(),
                indent: NOTE_INDENT,
                lines: wrap(&text, inner.saturating_sub(NOTE_INDENT)),
                note: true,
            });
        }
        let prompt = wrap(&title, inner.saturating_sub(1));
        Some(Doc { prompt, rows })
    }
}

pub(super) fn carve(transcript: &mut Rect, app: &App) -> Rect {
    let h = if app.questions.waiting() {
        let inner = transcript.width.saturating_sub(2) as usize;
        let wanted = app.questions.doc(inner).map_or(0, |doc| doc.height());
        let cap = (transcript.height as usize * 60 / 100)
            .min(transcript.height.saturating_sub(3) as usize);
        let h = wanted.min(cap);
        if h < 2 {
            0
        } else {
            h as u16
        }
    } else {
        0
    };
    transcript.height -= h;
    Rect::new(transcript.x, transcript.bottom(), transcript.width, h)
}

fn window(total: usize, start: usize, end: usize, view: usize, prev: usize) -> (usize, bool, bool) {
    if total <= view || view == 0 {
        return (0, false, false);
    }
    if view < 3 {
        return (start.min(total - view), false, false);
    }
    let check = |off: usize| {
        let above = off > 0;
        let below = off + view < total;
        let top = off + usize::from(above);
        let bottom = off + view - usize::from(below);
        (start >= top && end <= bottom, above, below)
    };
    let best = (0..=total - view)
        .filter(|off| check(*off).0)
        .min_by_key(|off| off.abs_diff(prev));
    match best {
        Some(off) => {
            let (_, above, below) = check(off);
            (off, above, below)
        }
        None => {
            let off = start.saturating_sub(1).min(total - view);
            let (_, above, below) = check(off);
            (off, above, below)
        }
    }
}

enum Item {
    Prompt(usize),
    Row(usize, usize),
}

pub(super) fn draw(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.question_targets.clear();
    if area.height <= 1 {
        return;
    }
    let inner = area.width.saturating_sub(2) as usize;
    let Some(doc) = app.questions.doc(inner) else {
        return;
    };
    let body = area.height as usize;
    let pinned = if doc.prompt.len() * 2 <= body {
        doc.prompt.len()
    } else {
        0
    };
    let view = body - pinned;
    let mut items = Vec::new();
    if pinned == 0 {
        items.extend((0..doc.prompt.len()).map(Item::Prompt));
    }
    let mut spans = Vec::new();
    for (ri, row) in doc.rows.iter().enumerate() {
        let first = items.len();
        items.extend((0..row.lines.len()).map(|li| Item::Row(ri, li)));
        spans.push((first, items.len()));
    }
    let selected = app.questions.selected.min(doc.rows.len().saturating_sub(1));
    let (start, end) = spans.get(selected).copied().unwrap_or((0, 0));
    let (off, above, below) = window(items.len(), start, end, view, app.questions.scroll);
    let top = off + usize::from(above);
    let bottom = (off + view - usize::from(below)).min(items.len());
    hits.question_page = spans
        .iter()
        .filter(|(a, b)| *a >= top && *b <= bottom)
        .count()
        .max(1);

    let title_style = Style::default()
        .fg(Color::Cyan)
        .add_modifier(Modifier::BOLD);
    let dim = Style::default().fg(Color::DarkGray);
    let title_line = |text: &str| Line::styled(format!(" {text}"), title_style);
    for (i, text) in doc.prompt.iter().take(pinned).enumerate() {
        f.render_widget(
            Paragraph::new(title_line(text)),
            Rect::new(area.x, area.y + i as u16, area.width, 1),
        );
    }
    let y0 = area.y + pinned as u16;
    if above {
        f.render_widget(
            Paragraph::new(" ↑ more above").style(dim),
            Rect::new(area.x, y0, area.width, 1),
        );
    }
    if below {
        f.render_widget(
            Paragraph::new(" ↓ more below").style(dim),
            Rect::new(area.x, y0 + view as u16 - 1, area.width, 1),
        );
    }
    let multiple = app.questions.allows_multiple();
    let mut visible: Vec<Option<(u16, u16)>> = vec![None; doc.rows.len()];
    for (position, item) in items.iter().enumerate().take(bottom).skip(top) {
        let y = y0 + (position - off) as u16;
        match item {
            Item::Prompt(i) => f.render_widget(
                Paragraph::new(title_line(&doc.prompt[*i])),
                Rect::new(area.x, y, area.width, 1),
            ),
            Item::Row(ri, li) => {
                let row = &doc.rows[*ri];
                let current = app.questions.focused && app.questions.selected == row.index;
                let base = if current {
                    Style::default().fg(Color::White).bg(Color::Indexed(238))
                } else {
                    Style::default().fg(Color::Gray)
                };
                let text = &row.lines[*li];
                let line = if *li > 0 {
                    Line::from(vec![
                        Span::styled(" ".repeat(row.indent), base),
                        Span::styled(text.clone(), base),
                    ])
                } else {
                    let marker = Span::styled(
                        if current { "› " } else { "  " },
                        base.fg(Color::Cyan).add_modifier(Modifier::BOLD),
                    );
                    if row.note {
                        let style = if app.questions.note.is_empty() {
                            base.fg(Color::DarkGray).add_modifier(Modifier::ITALIC)
                        } else {
                            base
                        };
                        Line::from(vec![
                            marker,
                            Span::styled("✎ ", base.fg(Color::Cyan)),
                            Span::styled(text.clone(), style),
                        ])
                    } else {
                        let check = if !multiple {
                            ""
                        } else if app.questions.native_selected.contains(&row.index) {
                            "[x] "
                        } else {
                            "[ ] "
                        };
                        Line::from(vec![
                            marker,
                            Span::styled(format!("{}. ", row.index + 1), base.fg(Color::DarkGray)),
                            Span::styled(check, base.fg(Color::Cyan)),
                            Span::styled(text.clone(), base),
                        ])
                    }
                };
                let rect = Rect::new(area.x + 1, y, area.width.saturating_sub(2), 1);
                f.render_widget(Paragraph::new(line).style(base), rect);
                let slot = &mut visible[*ri];
                *slot = Some(slot.map_or((y, y), |(first, _)| (first, y)));
            }
        }
    }
    for (row, span) in doc.rows.iter().zip(visible) {
        if let Some((first, last)) = span {
            hits.question_targets.push((
                Area::new(
                    area.x + 1,
                    first,
                    area.width.saturating_sub(2),
                    last - first + 1,
                ),
                row.index,
            ));
        }
    }
}

impl State {
    pub(super) fn footer_hint(&self) -> &'static str {
        let multiple = self.allows_multiple();
        match (self.native.is_some(), multiple, self.focused) {
            (true, true, true) => {
                "↑↓ select · Space toggle · Enter confirm · Esc cancel request · F8 focus"
            }
            (true, true, false) => "F8 focus · or click · Space toggle · Enter confirm",
            (true, false, true) => "↑↓ select · Enter choose · Esc cancel request · F8 focus",
            (true, false, false) => "F8 focus, or click an option to answer",
            (false, true, true) => {
                "↑↓ select · Space toggle · Enter confirm · Esc close · F8 focus"
            }
            (false, true, false) => "F8 focus · or click · Space toggle · Enter confirm",
            (false, _, true) => "↑↓ select · Enter send · Esc close · F8 focus",
            (false, _, false) => "F8 focus, or click an option to reply",
        }
    }
}
pub(super) fn mouse(app: &mut App, hits: &mut Hits, m: &MouseEvent) -> bool {
    let hit = hits
        .question_targets
        .iter()
        .find(|(r, _)| contains(*r, m.column, m.row))
        .map(|(_, i)| *i);
    match m.kind {
        MouseEventKind::Down(MouseButton::Left) if hit.is_some() => {
            app.questions.pressed = hit;
            true
        }
        MouseEventKind::Up(MouseButton::Left) => {
            if let Some(index) = app.questions.pressed.take() {
                if hit == Some(index) {
                    let note_row = app
                        .questions
                        .questions
                        .get(app.questions.current)
                        .is_some_and(|q| index == q.options.len());
                    if note_row && app.questions.note.trim().is_empty() {
                        app.questions.focused = true;
                        app.questions.auto_focused = false;
                        app.questions.selected = index;
                    } else if app.questions.allows_multiple() && !note_row {
                        if let Some(position) = app
                            .questions
                            .native_selected
                            .iter()
                            .position(|choice| *choice == index)
                        {
                            app.questions.native_selected.remove(position);
                        } else {
                            app.questions.native_selected.push(index);
                        }
                        app.questions.changed();
                        app.questions.focused = true;
                        app.questions.auto_focused = false;
                        app.questions.selected = index;
                    } else {
                        app.questions.focused = true;
                        app.questions.auto_focused = false;
                        app.questions.selected = index;
                        app.workspace.focused = None;
                        app.queue.focused = false;
                        choose(app, index);
                    }
                }
                true
            } else {
                false
            }
        }
        _ => false,
    }
}
pub(super) fn clickable(_app: &App, hits: &Hits, x: u16, y: u16) -> bool {
    hits.question_targets
        .iter()
        .any(|(r, _)| contains(*r, x, y))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_attention_identity_distinguishes_session_and_turn() {
        let request = serde_json::json!("request");
        assert_ne!(
            native_attention_identity("session-a", &request),
            native_attention_identity("session-b", &request)
        );
        assert_ne!(
            native_attention_identity("session", &request),
            native_attention_identity("session", &serde_json::json!("next"))
        );
        assert_eq!(
            native_attention_identity("session", &request),
            native_attention_identity("session", &request)
        );
    }

    #[test]
    fn status_updates_and_example_json_do_not_become_questions() {
        let status = "I also found an input edge case: typing a number at the start of a note could select an option. I’m fixing that and checking both note-only and choice-with-note replies before building.\n\nInstalled the new build. Reopen the app.\n\n- `/use` lets you choose an account.\n- Includes note and session fixes.\n- Notes can start with numbers.";
        assert!(parse(status).is_empty());
        assert!(parse("Which approach?\nHere is what shipped.\n- Notes\n- Providers").is_empty());
        assert!(parse("Example payload:\n```json\n{\"questions\":[{\"question\":\"Which?\",\"options\":[\"One\",\"Two\"]}]}\n```").is_empty());
        assert_eq!(
            parse("Choose one:\n- Small patch\n- Full refactor").len(),
            1
        );
        assert!(
            parse("Which approach?\n- Small patch\n- Full refactor\nWhat should we do next?")
                .is_empty()
        );
        assert!(parse(
            "Which approach?\n- Small patch\n- Full refactor\nThese are the changes that shipped."
        )
        .is_empty());
    }

    #[test]
    fn native_permission_digit_shortcuts_still_answer_the_exact_request() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().into(), dir.path().into());
        let owner = crate::provider::interaction::InteractionOwner {
            conversation_id: app.deleg.d.conversation_id().to_owned(),
            workspace: dir.path().into(),
            execution_cwd: dir.path().into(),
            run_id: uuid::Uuid::new_v4().to_string(),
            attempt_id: uuid::Uuid::new_v4().to_string(),
            provider: ProviderKind::GrokBuild,
            account: "fixture".into(),
            home: Some(dir.path().into()),
        };
        app.native_owner = Some(owner.clone());
        let mut connection = crate::provider::interaction::InteractionConnection::new(
            Some(owner.clone()),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        let (request, mut rx) = connection.request(
            "fixture-session", serde_json::json!(1), "session/request_permission".into(),
            serde_json::json!({"sessionId":"fixture-session","toolCall":{"title":"Read synthetic file?"},"options":[{"name":"Allow once","kind":"allow_once","optionId":"allow-once"},{"name":"Reject","kind":"reject_once","optionId":"reject"}]}),
        ).unwrap().unwrap();
        app.questions
            .offer("Which fixture route?\n1. Wait\n2. Continue");
        app.questions.offer_native(request, true);
        assert!(
            !serde_json::to_string(&app.questions.saved(app.deleg.d.conversation_id()))
                .unwrap()
                .contains("allow-once")
        );
        assert!(handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE)
        ));
        assert_eq!(
            rx.try_recv().unwrap(),
            serde_json::json!({"outcome":{"outcome":"selected","optionId":"allow-once"}})
        );
        assert!(app.questions.waiting());
        assert_eq!(app.questions.questions[0].prompt, "Which fixture route?");
        assert!(app.queue.items.is_empty());
        app.questions.clear();

        let claude_owner = crate::provider::interaction::InteractionOwner {
            conversation_id: app.deleg.d.conversation_id().to_owned(),
            workspace: dir.path().into(),
            execution_cwd: dir.path().into(),
            run_id: uuid::Uuid::new_v4().to_string(),
            attempt_id: uuid::Uuid::new_v4().to_string(),
            provider: ProviderKind::Claude,
            account: "claude-fixture".into(),
            home: Some(dir.path().into()),
        };
        let mut claude_connection = crate::provider::interaction::InteractionConnection::new(
            Some(claude_owner.clone()),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        claude_connection
            .initialized_claude(crate::capacity::claude_capacity::CLI_VERSION)
            .unwrap();
        let (question, mut question_rx) = claude_connection
            .request(
                "fixture-session",
                serde_json::json!(2),
                "claude/ask_question".into(),
                serde_json::json!({
                    "sessionId":"fixture-session",
                    "toolCall":{"title":"Answer questions","toolCallId":"ask-1","rawInput":{}},
                    "questions":[
                        {"id":"route","prompt":"Choose a route","options":[{"id":"Direct","label":"Direct"},{"id":"Review","label":"Review"}],"allowMultiple":false},
                        {"id":"colors","prompt":"Choose colors","options":[{"id":"Red","label":"Red"},{"id":"Blue","label":"Blue"}],"allowMultiple":true}
                    ]
                }),
            )
            .unwrap().unwrap();
        app.native_owner = Some(claude_owner);
        app.editor.set_text("preserve foreground draft");
        app.questions.offer_native(question, true);
        handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE),
        );
        handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char(' '), KeyModifiers::NONE),
        );
        handle_key(&mut app, &KeyEvent::new(KeyCode::Down, KeyModifiers::NONE));
        handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char(' '), KeyModifiers::NONE),
        );
        handle_key(&mut app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert_eq!(
            question_rx.try_recv().unwrap(),
            serde_json::json!({"outcome":{"outcome":"answered","answers":[
                {"questionId":"route","selectedOptionIds":["Direct"]},
                {"questionId":"colors","selectedOptionIds":["Red","Blue"]}
            ]}})
        );
        assert_eq!(app.editor.text(), "preserve foreground draft");
        app.native_owner = Some(owner.clone());

        connection.initialized_cursor(&serde_json::json!({"protocolVersion":1}));
        let (plan, mut plan_rx) = connection.request("fixture-session", serde_json::json!(10), "cursor/create_plan".into(), serde_json::json!({"toolCallId":"plan-tool","plan":"Inspect the exact parser.\nPreserve unrelated files.","todos":[]})).unwrap().unwrap();
        app.busy = true;
        app.apply_progress(TurnProgress::Interaction(Box::new(plan)));
        assert!(app.activity.detail.is_some());
        assert!(!app.questions.focused);
        assert!(app
            .messages
            .last()
            .unwrap()
            .card
            .as_ref()
            .unwrap()
            .detail
            .as_deref()
            .unwrap()
            .contains("\nPreserve unrelated files."));
        app.activity.detail = None;
        handle_key(&mut app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('2'), KeyModifiers::NONE),
        );
        assert_eq!(
            plan_rx.try_recv().unwrap(),
            serde_json::json!({"outcome":{"outcome":"rejected"}})
        );
        assert_eq!(
            app.messages.last().unwrap().card.as_ref().unwrap().title,
            "Plan rejected"
        );

        let (stale, mut stale_rx) = connection.request(
            "fixture-session", serde_json::json!(2), "session/request_permission".into(),
            serde_json::json!({"sessionId":"fixture-session","options":[{"name":"Allow once","kind":"allow_once","optionId":"allow-once"}]}),
        ).unwrap().unwrap();
        app.busy = true;
        app.native_owner.as_mut().unwrap().attempt_id = uuid::Uuid::new_v4().to_string();
        app.apply_progress(TurnProgress::Interaction(Box::new(stale)));
        assert!(!app.questions.waiting());
        assert!(matches!(
            stale_rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Closed)
        ));
        let main_owner = app.native_owner.clone();
        app.editor.set_text("keep this worker-review draft");
        let worker = app.deleg.d.push_test_job(
            "fixture-worker",
            ProviderKind::GrokBuild,
            crate::delegate::WorkerState::Thinking,
            "synthetic worker",
            0,
        );
        let worker_owner = app.deleg.d.test_native_owner(worker, dir.path());
        let mut worker_connection = crate::provider::interaction::InteractionConnection::new(
            Some(worker_owner),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        let (worker_request, mut worker_rx) = worker_connection.request("fixture-session", serde_json::json!(1), "session/request_permission".into(),
            serde_json::json!({"sessionId":"fixture-session","toolCall":{"title":"Read worker file?"},"options":[{"name":"Allow once","kind":"allow_once","optionId":"worker-allow"},{"name":"Reject","kind":"reject_once","optionId":"worker-reject"}]})).unwrap().unwrap();
        app.deleg.d.test_native_input(worker, worker_request);
        assert_eq!(
            app.deleg.d.get(worker).unwrap().state,
            crate::delegate::WorkerState::WaitingInput
        );
        worker_input::open(&mut app, worker);
        worker_input::key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE),
        );
        assert!(matches!(
            worker_rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        ));
        app.paste_text("must not enter the draft");
        worker_input::key(&mut app, &KeyEvent::new(KeyCode::Esc, KeyModifiers::NONE));
        assert_eq!(app.deleg.d.get(worker).unwrap().native_inputs().len(), 1);
        worker_input::open(&mut app, worker);
        worker_input::key(&mut app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        worker_input::key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE),
        );
        assert_eq!(
            worker_rx.try_recv().unwrap(),
            serde_json::json!({"outcome":{"outcome":"selected","optionId":"worker-allow"}})
        );
        assert_eq!(app.native_owner, main_owner);
        assert_eq!(app.editor.text(), "keep this worker-review draft");
        let (cancelled, mut cancelled_rx) = worker_connection.request("fixture-session", serde_json::json!(2), "session/request_permission".into(),
            serde_json::json!({"sessionId":"fixture-session","options":[{"name":"Allow once","kind":"allow_once","optionId":"worker-allow"}]})).unwrap().unwrap();
        app.deleg.d.test_native_input(worker, cancelled);
        worker_input::open(&mut app, worker);
        app.deleg.d.cancel(worker, Instant::now());
        worker_input::key(&mut app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        worker_input::key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE),
        );
        assert!(matches!(
            cancelled_rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Closed)
        ));
        assert_eq!(app.native_owner, main_owner);
        native_text_proof(&mut app, dir.path());
    }

    fn native_text_proof(app: &mut App, dir: &Path) {
        use serde_json::json;
        let owner = crate::provider::interaction::InteractionOwner {
            provider: ProviderKind::Codex,
            ..app.native_owner.clone().unwrap()
        };
        app.native_owner = Some(owner.clone());
        app.editor.set_text("preserve native reply draft");
        let mut connection = crate::provider::interaction::InteractionConnection::new(
            Some(owner.clone()),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        connection.initialized_codex("0.166.0");
        let params = json!({"threadId":"text-thread","turnId":"text-turn","itemId":"text-item","questions":[{"id":"text","header":"Text","question":"Describe the route","isSecret":false,"isOther":false,"options":null},{"id":"mixed","header":"Mixed","question":"Choose or comment","isSecret":false,"isOther":true,"options":[{"label":"One","description":"First"},{"label":"Two","description":"Second"}]},{"id":"fixed","header":"Fixed","question":"Confirm choice","isSecret":false,"isOther":false,"options":[{"label":"Fixed","description":"Exact"}]}]});
        let (request, mut rx) = connection
            .request(
                "text-thread",
                json!(21),
                "item/tool/requestUserInput".into(),
                params.clone(),
            )
            .unwrap()
            .unwrap();
        assert!(request
            .choices_with_text(&[0, 0, 0], &[Some("x".repeat(4097)), None, None])
            .is_err());
        app.questions.offer_native(request, false);
        assert!(!paste(app, "not focused"));
        handle_key(app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        assert!(paste(app, "first answer"));
        handle_key(app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::SHIFT));
        handle_key(app, &KeyEvent::new(KeyCode::Char('2'), KeyModifiers::NONE));
        handle_key(app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert!(paste(app, "comment"));
        handle_key(app, &KeyEvent::new(KeyCode::Up, KeyModifiers::NONE));
        handle_key(app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert!(!paste(app, "fixed choice has no text field"));
        handle_key(app, &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE));
        assert_eq!(
            rx.try_recv().unwrap(),
            json!({"answers":{"text":{"answers":["user_note: first answer\n2"]},"mixed":{"answers":["Two","user_note: comment"]},"fixed":{"answers":["Fixed"]}}})
        );
        assert_eq!(app.editor.text(), "preserve native reply draft");
        assert!(app.queue.items.is_empty());
        let mut secret = params.clone();
        secret["questions"][0]["isSecret"] = json!(true);
        assert!(connection
            .request(
                "text-thread",
                json!(22),
                "item/tool/requestUserInput".into(),
                secret
            )
            .is_err());
        let mut malformed = params.clone();
        malformed["questions"][0]["isSecret"] = json!("true");
        assert!(connection
            .request(
                "text-thread",
                json!(23),
                "item/tool/requestUserInput".into(),
                malformed
            )
            .is_err());
        let worker = app.deleg.d.push_test_job(
            "text-worker",
            ProviderKind::Codex,
            crate::delegate::WorkerState::Thinking,
            "synthetic native text worker",
            0,
        );
        let worker_owner = app.deleg.d.test_native_owner(worker, dir);
        let mut worker_connection = crate::provider::interaction::InteractionConnection::new(
            Some(worker_owner),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        worker_connection.initialized_codex("0.166.0");
        let mut worker_params = params;
        worker_params["threadId"] = json!("fixture-session");
        worker_params["questions"] = json!([{"id":"text","header":"Worker","question":"Describe result","isSecret":false,"options":null}]);
        let (request, mut worker_rx) = worker_connection
            .request(
                "fixture-session",
                json!(31),
                "item/tool/requestUserInput".into(),
                worker_params,
            )
            .unwrap()
            .unwrap();
        app.deleg.d.test_native_input(worker, request);
        worker_input::open(app, worker);
        assert!(worker_input::active(app));
        app.paste_text("unarmed paste");
        assert_eq!(app.editor.text(), "preserve native reply draft");
        worker_input::key(app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        app.paste_text(&"x".repeat(4097));
        assert!(worker_rx.try_recv().is_err());
        app.paste_text("worker\nanswer");
        worker_input::key(app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert_eq!(
            worker_rx.try_recv().unwrap(),
            json!({"answers":{"text":{"answers":["user_note: worker\nanswer"]}}})
        );
        assert_eq!(app.native_owner, Some(owner));
        assert_eq!(app.editor.text(), "preserve native reply draft");

        let claude_worker = app.deleg.d.push_test_job(
            "claude-question-worker",
            ProviderKind::Claude,
            crate::delegate::WorkerState::Thinking,
            "synthetic Claude question worker",
            0,
        );
        let claude_worker_owner = app.deleg.d.test_native_owner(claude_worker, dir);
        let mut claude_worker_connection = crate::provider::interaction::InteractionConnection::new(
            Some(claude_worker_owner),
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        claude_worker_connection
            .initialized_claude(crate::capacity::claude_capacity::CLI_VERSION)
            .unwrap();
        let (claude_request, mut claude_rx) = claude_worker_connection
            .request(
                "fixture-session",
                json!(32),
                "claude/ask_question".into(),
                json!({
                    "sessionId":"fixture-session",
                    "toolCall":{"title":"Worker questions","toolCallId":"ask-worker","rawInput":{}},
                    "questions":[{"id":"colors","prompt":"Choose colors","options":[{"id":"Red","label":"Red"},{"id":"Blue","label":"Blue"}],"allowMultiple":true}]
                }),
            )
            .unwrap().unwrap();
        app.deleg.d.test_native_input(claude_worker, claude_request);
        worker_input::open(app, claude_worker);
        worker_input::key(app, &KeyEvent::new(KeyCode::F(8), KeyModifiers::NONE));
        worker_input::key(app, &KeyEvent::new(KeyCode::Char(' '), KeyModifiers::NONE));
        worker_input::key(app, &KeyEvent::new(KeyCode::Down, KeyModifiers::NONE));
        worker_input::key(app, &KeyEvent::new(KeyCode::Char(' '), KeyModifiers::NONE));
        worker_input::key(app, &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert_eq!(
            claude_rx.try_recv().unwrap(),
            json!({"outcome":{"outcome":"answered","answers":[{"questionId":"colors","selectedOptionIds":["Red","Blue"]}]}})
        );
        assert_eq!(app.editor.text(), "preserve native reply draft");
    }

    #[test]
    fn offering_choices_never_takes_focus_and_small_layouts_do_not_underflow() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().into(), dir.path().into());
        let text = "Which approach?\n1. Small patch\n2. Full refactor";
        app.questions.offer(text);
        assert!(!app.questions.focused);
        for height in 0..20 {
            let mut transcript = Rect::new(0, 0, 80, height);
            let area = carve(&mut transcript, &app);
            assert_eq!(area.height + transcript.height, height);
        }
        let mut connection = crate::provider::interaction::InteractionConnection::new(
            None,
            Arc::new(std::sync::atomic::AtomicBool::new(false)),
        );
        connection.initialized_codex("0.166.0");
        let params = serde_json::json!({"threadId":"fixture-thread","turnId":"fixture-turn","itemId":"fixture-item","availableDecisions":["accept","decline","cancel"]});
        let (first, mut first_rx) = connection
            .request(
                "fixture-thread",
                serde_json::json!(1),
                "item/commandExecution/requestApproval".into(),
                params.clone(),
            )
            .unwrap()
            .unwrap();
        let (second, mut second_rx) = connection
            .request(
                "fixture-thread",
                serde_json::json!(2),
                "item/commandExecution/requestApproval".into(),
                params,
            )
            .unwrap()
            .unwrap();
        app.questions.offer_native(first.clone(), false);
        app.questions.offer_native(second.clone(), false);
        assert_eq!(
            app.questions.native.as_ref().unwrap().envelope().request_id,
            serde_json::json!(1)
        );
        assert_eq!(app.questions.pending_native.len(), 1);
        assert!(first_rx.try_recv().is_err() && second_rx.try_recv().is_err());
        first.resolve_native();
        app.questions.refresh_native();
        assert_eq!(
            app.questions.native.as_ref().unwrap().envelope().request_id,
            serde_json::json!(2)
        );
        assert!(!app.questions.focused && second.is_active());
        app.questions.clear();
        assert!(!second.is_active());
    }
    #[test]
    fn choices_require_a_question_and_skip_code_and_ordinary_steps() {
        let choices=parse("Which approach?\nA) Small patch\n   Keeps the scope focused.\nB) Full refactor\n   Includes a larger review.");
        assert_eq!(choices[0].options.len(), 2);
        assert!(choices[0].options[0].contains("scope focused"));
        assert!(parse("Steps:\n1. Build\n2. Test").is_empty());
        assert!(parse("```\nWhich?\n1. one\n2. two\n```").is_empty());
        assert_eq!(parse("Which approach do you prefer?\n\n1. **Small patch** (Recommended)\n2. Full refactor")[0].options.len(),2);
        assert_eq!(parse_tool(r#"input: {"questions":[{"question":"Which?","options":[{"label":"One"},{"label":"Two"}]}]}"#)[0].options[0],"One");
        let payload = serde_json::json!({"questions":[{"title":"How are you pasting the image?","options":["Ctrl+V","Ctrl+Shift+V","Drag and drop"]}]}).to_string();
        assert_eq!(
            parse_tool(&payload)[0].prompt,
            "How are you pasting the image?"
        );
        assert_eq!(parse_tool(&payload)[0].options.len(), 3);
        assert_eq!(
            parse_tool(r#"{"questions":[{"title":"Describe the result"}]}"#)[0]
                .options
                .len(),
            0
        );
        assert!(
            parse_tool(r#"{"questions":[{"title":"Choose","options":["One",17]}]}"#).is_empty()
        );
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().into(), dir.path().into());
        app.editor.set_text("keep the current draft");
        app.push_card(StreamCard {
            id: "async-question-fixture".into(),
            title: "functions.request_user_input_async".into(),
            detail: Some(format!("arguments: {payload}")),
            status: CardStatus::Done,
        });
        assert!(app.questions.waiting());
        assert!(app.questions.native.is_none());
        assert!(!app.questions.focused);
        let mut terminal = Terminal::new(ratatui::backend::TestBackend::new(100, 30)).unwrap();
        terminal
            .draw(|frame| {
                let mut hits = Hits::default();
                let mut transcript = frame.area();
                let area = carve(&mut transcript, &app);
                draw(frame, area, &app, &mut hits);
            })
            .unwrap();
        let screen: String = terminal
            .backend()
            .buffer()
            .content
            .iter()
            .map(|cell| cell.symbol())
            .collect();
        assert!(screen.contains("How are you pasting the image?"));
        assert!(screen.contains("Ctrl+Shift+V"));
        assert!(screen.contains("Drag and drop"));
        choose(&mut app, 1);
        assert_eq!(
            app.queue.items[0],
            "Clarification reply to codex / codex (original session: not reported):\nHow are you pasting the image?\nCtrl+Shift+V"
        );
        assert_eq!(app.editor.text(), "keep the current draft");
        assert!(app.questions.native.is_none());
        assert!(!app.queue.dispatch.is_explicit());
        assert!(app.queue.dispatch.is_automatic());

        for paused in [false, true] {
            let mut active = App::new(
                dir.path().join(if paused { "paused" } else { "active" }),
                dir.path().into(),
            );
            active.busy = true;
            active.submitted_prompt = Some("original sustained task".into());
            active.last_sent = Some("original sustained task".into());
            active.native_session_id = Some("original-session".into());
            active.turn_started = Some(Instant::now());
            active.continuation.begin(
                "fixture-account",
                "fixture-model",
                "original sustained task",
            );
            let conversation = active.deleg.d.conversation_id().to_owned();
            let run = active.continuation.run_id().to_owned();
            let started = active.turn_started;
            let cancelled = Arc::new(std::sync::atomic::AtomicBool::new(false));
            active.preparing_cancel = Some(cancelled.clone());
            active.editor.set_text("independent unsent draft");
            active.queue.items.push("earlier queued request".into());
            active.queue.paused = paused;
            active.push_card(StreamCard {
                id: "busy-async-question-fixture".into(),
                title: "functions.request_user_input_async".into(),
                detail: Some(format!("arguments: {payload}")),
                status: CardStatus::Running,
            });
            choose(&mut active, 1);
            assert!(active.busy && !active.cancel_requested);
            assert!(!cancelled.load(std::sync::atomic::Ordering::SeqCst));
            assert_eq!(
                active.submitted_prompt.as_deref(),
                Some("original sustained task")
            );
            assert_eq!(active.last_sent.as_deref(), Some("original sustained task"));
            assert_eq!(
                active.native_session_id.as_deref(),
                Some("original-session")
            );
            assert_eq!(active.turn_started, started);
            assert_eq!(active.deleg.d.conversation_id(), conversation);
            assert_eq!(active.continuation.run_id(), run);
            assert_eq!(
                active
                    .continuation
                    .checkpoint(None, Vec::new(), dir.path().into())
                    .unwrap()
                    .prompt,
                "original sustained task"
            );
            assert_eq!(active.editor.text(), "independent unsent draft");
            assert_eq!(
                active.queue.items,
                [
                    "earlier queued request",
                    "Clarification reply to codex / codex (original session: original-session):\nHow are you pasting the image?\nCtrl+Shift+V"
                ]
            );
            assert_eq!(active.queue.paused, paused);
            assert!(!active.queue.dispatch.is_explicit() && !active.queue.dispatch.is_automatic());
            let (tx, mut rx) = mpsc::unbounded_channel();
            active.queue_advance(&tx);
            assert!(
                rx.try_recv().is_err(),
                "clarification must not launch a competing turn"
            );
            assert_eq!(active.queue.items.len(), 2);
            active.turn_finished(false, false);
            assert!(
                active.queue.dispatch.is_automatic(),
                "clean completion admits normal FIFO advancement"
            );
            assert_eq!(active.queue.paused, paused);
        }

        let text = "May I use up to 18 real CLI test requests total across the currently selected, signed-in Codex/Claude/Cursor accounts? These would use disposable fixtures to check approvals, images/PDFs, exact-session continuation and a three-arm memory comparison. Seeds and compaction requests count toward the cap; no automatic retries or account switching. Mention any provider/account exclusions in your answer.\n- Allow up to 18 requests total\n- Allow up to 6 requests total\n- No additional live requests\n\nWhat provider usage may those tests consume? I will not buy credits, add paid services or change your billing settings.\n- Subscription allowances only\n- Existing purchased credits are also allowed\nThe missing decisions are the live-test allowance and whether existing purchased credits may be used. I’ve asked both together; the previous one-request allowance is consumed.";
        let parsed = parse(text);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].options.len(), 3);
        assert_eq!(parsed[1].options.len(), 2);
        assert!(parse(&format!("Example questions:\n{text}")).is_empty());
        assert!(parse(&format!("```text\n{text}\n```")).is_empty());
        assert!(parse("May I use the fixture? This is an explanation.\n- Yes\n- No\nA status paragraph follows.").is_empty());
        assert_eq!(parse(&text.replace("\n- ", "\n• ")).len(), 2);

        let mut bundle = App::new(dir.path().into(), dir.path().into());
        bundle.editor.set_text("preserve the unsent draft");
        bundle.questions.offer(text);
        assert!(bundle.questions.waiting() && !bundle.questions.focused);
        assert!(bundle.questions.native.is_none());
        let mut hits = Hits::default();
        terminal
            .draw(|frame| {
                let mut transcript = frame.area();
                let area = carve(&mut transcript, &bundle);
                draw(frame, area, &bundle, &mut hits);
            })
            .unwrap();
        let screen = terminal
            .backend()
            .buffer()
            .content
            .iter()
            .map(|cell| cell.symbol())
            .collect::<String>();
        assert!(screen.contains("1 of 2"));
        assert!(screen.contains("Allow up to 18 requests total"));
        let row = hits.question_targets[0].0;
        for kind in [
            MouseEventKind::Down(MouseButton::Left),
            MouseEventKind::Up(MouseButton::Left),
        ] {
            assert!(mouse(
                &mut bundle,
                &mut hits,
                &MouseEvent {
                    kind,
                    column: row.x + 2,
                    row: row.y,
                    modifiers: KeyModifiers::NONE
                }
            ));
        }
        assert_eq!(bundle.questions.current, 1);
        assert!(bundle.questions.focused);
        assert!(
            bundle.queue.items.is_empty(),
            "one answer must not send a partial bundle"
        );
        terminal
            .draw(|frame| {
                let mut transcript = frame.area();
                let area = carve(&mut transcript, &bundle);
                draw(frame, area, &bundle, &mut hits);
            })
            .unwrap();
        let screen = terminal
            .backend()
            .buffer()
            .content
            .iter()
            .map(|cell| cell.symbol())
            .collect::<String>();
        assert!(screen.contains("2 of 2"));
        assert!(screen.contains("Subscription allowances only"));
        assert!(handle_key(
            &mut bundle,
            &KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE)
        ));
        assert!(!bundle.questions.waiting());
        assert_eq!(bundle.queue.items.len(), 1);
        assert!(bundle.queue.items[0]
            .contains("\nAllow up to 18 requests total\n\nWhat provider usage"));
        assert!(bundle.queue.items[0].ends_with("\nSubscription allowances only"));
        assert!(!bundle.queue.items[0].contains("missing decisions"));
        assert_eq!(bundle.editor.text(), "preserve the unsent draft");
        assert!(bundle.questions.native.is_none());

        let structured = serde_json::json!({"questions":[
            {"title":"First async question? Explanation.","options":["One","Two"]},
            {"title":"Second async question? Explanation.","options":["Three","Four"]}
        ]})
        .to_string();
        let mut state = State::default();
        state.offer_tool(&structured);
        assert_eq!(state.questions.len(), 2);
        assert!(state.native.is_none() && !state.focused);
    }

    #[test]
    fn question_popup_shows_choices_for_each_supported_provider() {
        for provider in [
            ProviderKind::Codex,
            ProviderKind::Claude,
            ProviderKind::GrokBuild,
        ] {
            let dir = tempfile::tempdir().unwrap();
            let mut app = App::new(dir.path().join("state"), dir.path().join("workspace"));
            let owner = crate::provider::interaction::InteractionOwner {
                conversation_id: uuid::Uuid::new_v4().to_string(),
                workspace: dir.path().to_path_buf(),
                execution_cwd: dir.path().to_path_buf(),
                run_id: uuid::Uuid::new_v4().to_string(),
                attempt_id: uuid::Uuid::new_v4().to_string(),
                provider,
                account: "synthetic-account".into(),
                home: Some(dir.path().to_path_buf()),
            };
            let mut connection = crate::provider::interaction::InteractionConnection::new(
                Some(owner.clone()),
                Arc::new(std::sync::atomic::AtomicBool::new(false)),
            );
            let session = "synthetic-session";
            let (method, params) = match provider {
                ProviderKind::Codex => {
                    connection.initialized_codex("0.166.0");
                    (
                        "item/tool/requestUserInput",
                        serde_json::json!({
                            "threadId":"synthetic-session","turnId":"synthetic-turn","itemId":"synthetic-item",
                            "questions":[{"id":"route","question":"Choose the route","isSecret":false,"isOther":false,
                                "options":[{"label":"Direct","description":"Use direct"},{"label":"Review","description":"Review first"}]}]
                        }),
                    )
                }
                ProviderKind::Claude => {
                    connection
                        .initialized_claude(crate::capacity::claude_capacity::CLI_VERSION)
                        .unwrap();
                    (
                        "claude/ask_question",
                        serde_json::json!({
                            "sessionId":session,"toolCall":{"toolCallId":"ask-1","title":"Answer"},
                            "questions":[{"id":"route","prompt":"Choose the route","options":[{"id":"Direct","label":"Direct"},{"id":"Review","label":"Review"}]}]
                        }),
                    )
                }
                ProviderKind::GrokBuild | ProviderKind::Opencode => {
                    connection.initialized_cursor(&serde_json::json!({"protocolVersion":1}));
                    (
                        "cursor/ask_question",
                        serde_json::json!({
                            "sessionId":session,"toolCallId":"ask-1",
                            "questions":[{"id":"route","prompt":"Choose the route","options":[{"id":"Direct","label":"Direct"},{"id":"Review","label":"Review"}]}]
                        }),
                    )
                }
            };
            let (request, _rx) = connection
                .request(session, serde_json::json!(1), method.into(), params)
                .unwrap()
                .unwrap();
            app.native_owner = Some(owner);
            app.questions.offer_native(request, true);
            assert!(app.run_status_label().ends_with("waiting for your answer"));
            let mut terminal = Terminal::new(ratatui::backend::TestBackend::new(80, 24)).unwrap();
            let mut first_content_row = 0;
            terminal
                .draw(|frame| {
                    let mut hits = Hits::default();
                    let mut transcript = frame.area();
                    let area = carve(&mut transcript, &app);
                    first_content_row = area.y;
                    draw(frame, area, &app, &mut hits);
                })
                .unwrap();
            let buffer = terminal.backend().buffer();
            let first_row: String = (0..80)
                .map(|x| buffer[(x, first_content_row)].symbol())
                .collect();
            assert!(
                first_row.trim_start().starts_with("Choose the route"),
                "{first_row}"
            );
            assert!(first_row.contains("session syntheti…"), "{first_row}");
            let prompt_style = &buffer[(1, first_content_row)];
            assert!(prompt_style.modifier.contains(Modifier::BOLD));
            let screen: String = terminal
                .backend()
                .buffer()
                .content
                .iter()
                .map(|cell| cell.symbol())
                .collect();
            assert!(!screen.contains("synthetic-session"), "{screen}");
            assert!(
                screen.contains("Direct"),
                "{provider:?} popup omitted first choice"
            );
            assert!(
                screen.contains("Review"),
                "{provider:?} popup omitted second choice"
            );
        }
    }

    #[test]
    fn popup_never_steals_focus_from_a_draft() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().join("state"), dir.path().join("workspace"));
        app.editor.set_text("unfinished draft");
        app.questions.offer("Which route?\n1. Direct\n2. Review");
        assert!(app.questions.waiting());
        assert!(!app.questions.focused);
        assert_eq!(app.editor.text(), "unfinished draft");
    }

    #[test]
    fn answer_is_sent_natively() {
        for (provider, expected) in [
            (
                ProviderKind::Codex,
                serde_json::json!({"answers":{"route":{"answers":["Direct"]}}}),
            ),
            (
                ProviderKind::Claude,
                serde_json::json!({"outcome":{"outcome":"answered","answers":[{"questionId":"route","selectedOptionIds":["Direct"]}]}}),
            ),
            (
                ProviderKind::GrokBuild,
                serde_json::json!({"outcome":{"outcome":"answered","answers":[{"questionId":"route","selectedOptionIds":["Direct"]}]}}),
            ),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let mut app = App::new(dir.path().join("state"), dir.path().join("workspace"));
            let owner = crate::provider::interaction::InteractionOwner {
                conversation_id: uuid::Uuid::new_v4().to_string(),
                workspace: dir.path().into(),
                execution_cwd: dir.path().into(),
                run_id: uuid::Uuid::new_v4().to_string(),
                attempt_id: uuid::Uuid::new_v4().to_string(),
                provider,
                account: "synthetic-account".into(),
                home: Some(dir.path().into()),
            };
            let mut connection = crate::provider::interaction::InteractionConnection::new(
                Some(owner.clone()),
                Arc::new(std::sync::atomic::AtomicBool::new(false)),
            );
            let session = "synthetic-session";
            let (method, params) = match provider {
                ProviderKind::Codex => {
                    connection.initialized_codex("0.166.0");
                    (
                        "item/tool/requestUserInput",
                        serde_json::json!({"threadId":session,"turnId":"turn","itemId":"item","questions":[{"id":"route","question":"Route?","options":[{"label":"Direct"},{"label":"Review"}]}]}),
                    )
                }
                ProviderKind::Claude => {
                    connection
                        .initialized_claude(crate::capacity::claude_capacity::CLI_VERSION)
                        .unwrap();
                    (
                        "claude/ask_question",
                        serde_json::json!({"sessionId":session,"toolCall":{"toolCallId":"ask"},"questions":[{"id":"route","prompt":"Route?","options":[{"id":"Direct","label":"Direct"},{"id":"Review","label":"Review"}]}]}),
                    )
                }
                ProviderKind::GrokBuild | ProviderKind::Opencode => {
                    connection.initialized_cursor(&serde_json::json!({"protocolVersion":1}));
                    (
                        "cursor/ask_question",
                        serde_json::json!({"sessionId":session,"toolCallId":"ask","questions":[{"id":"route","prompt":"Route?","options":[{"id":"Direct","label":"Direct"},{"id":"Review","label":"Review"}]}]}),
                    )
                }
            };
            let (request, mut rx) = connection
                .request(session, serde_json::json!(1), method.into(), params)
                .unwrap()
                .unwrap();
            app.busy = true;
            app.submitted_prompt = Some("original native task".into());
            app.editor.set_text("separate native draft");
            app.queue.items.push("queued after native task".into());
            app.queue.paused = true;
            app.native_owner = Some(owner.clone());
            app.questions.offer_native(request, true);
            assert!(handle_key(
                &mut app,
                &KeyEvent::new(KeyCode::Char('1'), KeyModifiers::NONE)
            ));
            assert_eq!(
                rx.try_recv().unwrap(),
                expected,
                "{provider:?} answer changed transport shape"
            );
            assert!(app.busy && !app.cancel_requested);
            assert_eq!(app.native_owner.as_ref(), Some(&owner));
            assert_eq!(
                app.submitted_prompt.as_deref(),
                Some("original native task")
            );
            assert_eq!(app.editor.text(), "separate native draft");
            assert_eq!(app.queue.items, ["queued after native task"]);
            assert!(app.queue.paused && !app.queue.dispatch.is_explicit());
        }
    }

    #[test]
    fn setting_off_renders_inline() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().join("state"), dir.path().join("workspace"));
        app.editor.set_text("keep this draft");
        app.questions.offer("Which route?\n- Direct\n- Review");
        assert!(app.questions.waiting());
        assert!(!app.questions.focused);
        assert!(app.questions.native.is_none());
        assert_eq!(app.editor.text(), "keep this draft");
    }

    #[test]
    fn inferred_question_digit_returns_to_the_composer() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = App::new(dir.path().join("state"), dir.path().join("workspace"));
        app.questions.offer("Which route?\n1. Direct\n2. Review");
        app.questions.focused = true;
        app.questions.auto_focused = true;
        assert!(!handle_key(
            &mut app,
            &KeyEvent::new(KeyCode::Char('2'), KeyModifiers::NONE)
        ));
        assert!(!app.questions.focused);
        assert!(app.questions.note.is_empty());
    }

    fn popup_app(dir: &tempfile::TempDir) -> App {
        let workspace = dir.path().join("workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        App::new(dir.path().join("state"), workspace)
    }
    fn popup_rows(app: &mut App, width: u16, height: u16) -> (Vec<String>, Hits) {
        let mut hits = Hits::default();
        let mut terminal =
            Terminal::new(ratatui::backend::TestBackend::new(width, height)).unwrap();
        terminal
            .draw(|frame| {
                let mut transcript = frame.area();
                let area = carve(&mut transcript, app);
                draw(frame, area, app, &mut hits);
            })
            .unwrap();
        let buffer = terminal.backend().buffer();
        let rows = (0..height)
            .map(|y| (0..width).map(|x| buffer[(x, y)].symbol()).collect())
            .collect();
        (rows, hits)
    }
    fn tokens(prefix: &str, count: usize) -> String {
        (0..count)
            .map(|n| format!("{prefix}{n:03}"))
            .collect::<Vec<_>>()
            .join(" ")
    }
    fn press(app: &mut App, page: usize, code: KeyCode) {
        let hits = Hits {
            question_page: page,
            ..Hits::default()
        };
        assert!(handle_key_with_hits(
            app,
            &hits,
            &KeyEvent::new(code, KeyModifiers::NONE)
        ));
    }
    fn column_of(row: &str, needle: &str) -> usize {
        row.find(needle)
            .unwrap_or_else(|| panic!("{needle} missing in {row:?}"))
    }

    #[test]
    fn a_prompt_and_options_longer_than_three_widths_render_in_full_and_click_per_row() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = popup_app(&dir);
        let reply = format!(
            "Which {} route?\n1. {}\n2. {}",
            tokens("p", 70),
            tokens("a", 70),
            tokens("b", 70)
        );
        app.questions.offer(&reply);
        assert!(app.questions.waiting());
        let (rows, mut hits) = popup_rows(&mut app, 100, 60);
        let screen = rows.join("\n");
        for prefix in ["p", "a", "b"] {
            for n in 0..70 {
                let token = format!("{prefix}{n:03}");
                assert_eq!(
                    screen.matches(&token).count(),
                    1,
                    "{token} was cut or doubled"
                );
            }
        }
        assert!(!screen.contains('…'));
        let first = rows.iter().position(|r| r.contains("a000")).unwrap();
        let text_column = column_of(&rows[first], "a000");
        assert_eq!(text_column, 6);
        let next = rows[first + 1].find(|c: char| c != ' ').unwrap();
        assert_eq!(next, text_column);
        let (rect, index) = hits.question_targets[1];
        assert_eq!(index, 1);
        assert!(rect.height >= 4);
        for kind in [
            MouseEventKind::Down(MouseButton::Left),
            MouseEventKind::Up(MouseButton::Left),
        ] {
            assert!(mouse(
                &mut app,
                &mut hits,
                &MouseEvent {
                    kind,
                    column: rect.x + 2,
                    row: rect.bottom() - 1,
                    modifiers: KeyModifiers::NONE
                }
            ));
        }
        assert!(app.queue.items[0].contains("b069") && !app.queue.items[0].contains("a000"));
    }

    #[test]
    fn a_tall_popup_is_capped_scrolls_and_every_navigation_key_works() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = popup_app(&dir);
        let options = (1..=9)
            .map(|i| format!("{i}. {}", tokens(&format!("o{i}t"), 20)))
            .collect::<Vec<_>>()
            .join("\n");
        app.questions.offer(&format!("Which route?\n{options}"));
        app.questions.focused = true;
        let (width, height) = (60, 20);
        let shown = |rows: &[String], i: usize, last: usize| {
            let screen = rows.join("\n");
            screen.contains(&format!("o{i}t000")) && screen.contains(&format!("o{i}t{last:03}"))
        };
        let (rows, hits) = popup_rows(&mut app, width, height);
        let page = hits.question_page;
        let popup_height = rows.iter().rposition(|r| r.contains("more below")).unwrap()
            - rows
                .iter()
                .position(|r| r.contains("Which route?"))
                .unwrap()
            + 1;
        assert!(popup_height <= 12, "popup is capped at 60% of the area");
        assert!(shown(&rows, 1, 19));
        let screen = rows.join("\n");
        assert!(screen.contains("more below") && !screen.contains("more above"));

        press(&mut app, page, KeyCode::Down);
        assert_eq!(app.questions.selected, 1);
        press(&mut app, page, KeyCode::Up);
        assert_eq!(app.questions.selected, 0);
        press(&mut app, page, KeyCode::End);
        assert_eq!(app.questions.selected, 8, "End reaches the last option");
        let (rows, _) = popup_rows(&mut app, width, height);
        let screen = rows.join("\n");
        assert!(screen.contains("o9t000"));
        assert!(screen.contains("more above"));
        press(&mut app, page, KeyCode::Down);
        assert_eq!(app.questions.selected, 9, "Down reaches the note row");
        let (rows, _) = popup_rows(&mut app, width, height);
        assert!(rows.join("\n").contains("Add a note"));
        press(&mut app, page, KeyCode::Up);
        let (rows, _) = popup_rows(&mut app, width, height);
        assert!(shown(&rows, 9, 19), "the selected option is fully visible");
        press(&mut app, page, KeyCode::Home);
        assert_eq!(app.questions.selected, 0);
        let (rows, _) = popup_rows(&mut app, width, height);
        assert!(shown(&rows, 1, 19));
        assert!(page >= 1);
        press(&mut app, page, KeyCode::PageDown);
        assert_eq!(app.questions.selected, page);
        for _ in 0..6 {
            popup_rows(&mut app, width, height);
            press(&mut app, page, KeyCode::PageDown);
        }
        assert_eq!(app.questions.selected, 9, "PgDn stops at the last row");
        press(&mut app, page, KeyCode::PageUp);
        assert!(app.questions.selected < 9);
        press(&mut app, page, KeyCode::Home);
        for step in 1..=8 {
            press(&mut app, page, KeyCode::Down);
            let (rows, _) = popup_rows(&mut app, width, height);
            assert!(
                shown(&rows, step + 1, 19),
                "option {} not fully visible",
                step + 1
            );
        }
        press(&mut app, page, KeyCode::Esc);
        assert!(!app.questions.focused);
        press(&mut app, page, KeyCode::F(8));
        assert!(app.questions.focused);
        press(&mut app, page, KeyCode::Enter);
        assert!(app.queue.items[0].contains("o9t000"));
    }

    #[test]
    fn a_long_note_wraps_in_full_with_the_caret_at_the_end() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = popup_app(&dir);
        app.questions.offer("Which route?\n1. Direct\n2. Review");
        app.questions.focused = true;
        app.questions.note = tokens("n", 40);
        app.questions.selected = 2;
        let (rows, _) = popup_rows(&mut app, 60, 40);
        let screen = rows.join("\n");
        for n in 0..40 {
            assert_eq!(screen.matches(&format!("n{n:03}")).count(), 1);
        }
        let last = rows.iter().position(|r| r.contains("n039")).unwrap();
        assert!(rows[last].contains("n039▏"));
        assert!(!screen.contains('…'));
    }
}
