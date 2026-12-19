use super::*;
use crate::provider::interaction::InteractionConnection;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub(crate) const SUPPORTED_VERSION: &str = crate::capacity::claude_capacity::CLI_VERSION;

const MAX_ID: usize = 512;
const MAX_TOOL: usize = 256;
const MAX_INPUT: usize = 256 * 1024;
const DEFERRED_TASK_LIMIT: usize = 256;

async fn native_task_card(
    identity: (&str, Option<&str>, Option<&str>),
    title: &str,
    status: crate::provider::stream_cards::CardStatus,
    detail: Option<String>,
    out: &mut TurnOutcome,
    progress: &Option<tokio::sync::mpsc::Sender<TurnProgress>>,
    handle: &RunningTurn,
) {
    let id = format!(
        "native-agent:claude:{}",
        json!([identity.1.unwrap_or(""), identity.0, identity.2])
    );
    let card = crate::provider::stream_cards::StreamCard {
        id,
        title: format!("agent {}", identity.0.chars().take(12).collect::<String>()),
        detail: Some(
            format!(
                "Task: {title}{}",
                detail
                    .map(|detail| format!("\nResult: {detail}"))
                    .unwrap_or_default()
            )
            .chars()
            .take(4096)
            .collect(),
        ),
        status,
    };
    emit_progress(&[StreamPart::Card(card.clone())], progress, handle).await;
    crate::provider::stream_cards::upsert_card(&mut out.cards, card);
}

fn clean_task_text(value: Option<&Value>, fallback: &str, limit: usize) -> String {
    value
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(|text| {
            text.chars()
                .filter(|character| !character.is_control() || matches!(character, '\n' | '\t'))
                .take(limit)
                .collect::<String>()
        })
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| fallback.to_owned())
}

#[derive(Debug, Clone)]
pub(crate) struct PermissionRequest {
    pub request_id: String,
    pub tool_name: String,
    pub tool_use_id: String,
    pub title: Option<String>,
    pub input: Value,
}

struct PendingPermission {
    request_id: String,
    input: Value,
    question: bool,
    native: crate::provider::interaction::NativeRequest,
    rx: tokio::sync::oneshot::Receiver<Value>,
}

fn bounded_id(value: Option<&Value>) -> Option<String> {
    let value = value?.as_str()?;
    (!value.is_empty() && value.len() <= MAX_ID && !value.chars().any(char::is_control))
        .then(|| value.to_owned())
}

pub(crate) fn permission_request(value: &Value) -> Result<Option<PermissionRequest>, String> {
    if value.get("type").and_then(Value::as_str) != Some("control_request") {
        return Ok(None);
    }
    let request_id =
        bounded_id(value.get("request_id")).ok_or("Claude control request identity is invalid")?;
    let request = value
        .get("request")
        .filter(|v| v.is_object())
        .ok_or("Claude control request body is invalid")?;
    if request.get("subtype").and_then(Value::as_str) != Some("can_use_tool") {
        return Ok(None);
    }
    let tool_name = request
        .get("tool_name")
        .and_then(Value::as_str)
        .filter(|name| {
            !name.is_empty() && name.len() <= MAX_TOOL && !name.chars().any(char::is_control)
        })
        .ok_or("Claude permission tool name is invalid")?
        .to_owned();
    let tool_use_id = bounded_id(request.get("tool_use_id"))
        .ok_or("Claude permission tool-use identity is invalid")?;
    let input = request
        .get("input")
        .filter(|v| v.is_object())
        .cloned()
        .ok_or("Claude permission input is invalid")?;
    if input.to_string().len() > MAX_INPUT {
        return Err("Claude permission input exceeds its byte budget".into());
    }
    let title = request
        .get("title")
        .and_then(Value::as_str)
        .filter(|title| {
            !title.is_empty() && title.len() <= MAX_TOOL && !title.chars().any(char::is_control)
        })
        .map(str::to_owned);
    Ok(Some(PermissionRequest {
        request_id,
        tool_name,
        tool_use_id,
        title,
        input,
    }))
}

pub(crate) fn cancelled_request_id(value: &Value) -> Option<&str> {
    (value.get("type").and_then(Value::as_str) == Some("control_cancel_request"))
        .then(|| value.get("request_id").and_then(Value::as_str))
        .flatten()
        .filter(|id| !id.is_empty() && id.len() <= MAX_ID && !id.chars().any(char::is_control))
}

pub(crate) fn permission_response(
    request_id: &str,
    input: &Value,
    allow: bool,
    deny_message: &str,
) -> Value {
    let response = if allow {
        json!({"behavior":"allow", "updatedInput": input})
    } else {
        json!({"behavior":"deny", "message": deny_message})
    };
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": response
        }
    })
}

pub(crate) fn initialize_request(request_id: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": {"subtype": "initialize"}
    })
}

pub(crate) fn user_message(prompt: &str) -> Value {
    json!({
        "type": "user",
        "message": {
            "role": "user",
            "content": [{"type": "text", "text": prompt}]
        },
        "parent_tool_use_id": null
    })
}

pub(crate) fn allow_from_broker(value: &Value) -> bool {
    value.pointer("/outcome/optionId").and_then(Value::as_str) == Some("allow")
}

fn question_answered(value: &Value) -> bool {
    value.pointer("/outcome/outcome").and_then(Value::as_str) == Some("answered")
}

fn bounded_question_text(value: Option<&Value>, field: &str) -> Result<String, String> {
    let text = value
        .and_then(Value::as_str)
        .filter(|text| {
            !text.is_empty() && text.len() <= 4096 && !text.chars().any(char::is_control)
        })
        .ok_or_else(|| format!("Claude question has invalid {field}"))?;
    Ok(text.to_owned())
}

fn claude_question_params(request: &PermissionRequest, session: &str) -> Result<Value, String> {
    let questions = request
        .input
        .get("questions")
        .and_then(Value::as_array)
        .filter(|questions| (1..=4).contains(&questions.len()))
        .ok_or("Claude question count must be between 1 and 4")?;
    let mut question_ids = HashSet::new();
    let mut normalized = Vec::with_capacity(questions.len());
    for question in questions {
        let id = bounded_question_text(question.get("question"), "question")?;
        if !question_ids.insert(id.clone()) {
            return Err("Claude questions must have unique question text".into());
        }
        let multiple = question
            .get("multiSelect")
            .and_then(Value::as_bool)
            .ok_or("Claude question multiSelect must be boolean")?;
        let options = question
            .get("options")
            .and_then(Value::as_array)
            .filter(|options| (2..=4).contains(&options.len()))
            .ok_or("Claude question options must contain between 2 and 4 choices")?;
        let mut labels = HashSet::new();
        let mut choices = Vec::with_capacity(options.len());
        for option in options {
            let label = bounded_question_text(option.get("label"), "option label")?;
            if !labels.insert(label.clone()) {
                return Err("Claude question options must have unique labels".into());
            }
            let description = match option.get("description") {
                None | Some(Value::Null) => None,
                Some(value) => Some(bounded_question_text(Some(value), "option description")?),
            };
            let display = description
                .as_deref()
                .filter(|description| !description.is_empty())
                .map_or_else(
                    || label.clone(),
                    |description| format!("{label} · {description}"),
                );
            choices.push(json!({"id": label, "label": display}));
        }
        normalized.push(json!({
            "id": id,
            "prompt": bounded_question_text(question.get("question"), "question")?,
            "options": choices,
            "allowMultiple": multiple,
        }));
    }
    Ok(json!({
        "sessionId": session,
        "toolCall": {
            "title": request.title.as_deref().unwrap_or("Answer Claude's questions"),
            "toolCallId": request.tool_use_id,
            "rawInput": request.input,
        },
        "questions": normalized,
    }))
}

fn claude_question_answer(input: &Value, answer: &Value) -> Result<Value, String> {
    let questions = input
        .get("questions")
        .and_then(Value::as_array)
        .ok_or("Claude question input disappeared")?;
    let selected = answer
        .pointer("/outcome/answers")
        .and_then(Value::as_array)
        .ok_or("Claude question answer is malformed")?;
    if selected.len() != questions.len() {
        return Err("Claude question answer count changed".into());
    }
    let mut answers = serde_json::Map::new();
    for item in selected {
        let id = item
            .get("questionId")
            .and_then(Value::as_str)
            .ok_or("Claude question answer has no question identity")?;
        let question = questions
            .iter()
            .find(|question| question.get("question").and_then(Value::as_str) == Some(id))
            .ok_or("Claude question answer has a foreign question identity")?;
        let options = question
            .get("options")
            .and_then(Value::as_array)
            .ok_or("Claude question options disappeared")?;
        let labels: Vec<String> = item
            .get("selectedOptionIds")
            .and_then(Value::as_array)
            .ok_or("Claude question answer has no selections")?
            .iter()
            .map(|selection| {
                let label = selection
                    .as_str()
                    .ok_or("Claude question selection is not text")?;
                if options
                    .iter()
                    .any(|option| option.get("label").and_then(Value::as_str) == Some(label))
                {
                    return Ok(label.to_owned());
                }
                if let Some(note) = label.strip_prefix("user_note: ") {
                    if !crate::provider::interaction::valid_reply(note) {
                        return Err(
                            "Claude question free-text answer exceeds its bound".to_string()
                        );
                    }
                    return Ok(note.to_owned());
                }
                if !options
                    .iter()
                    .any(|option| option.get("label").and_then(Value::as_str) == Some(label))
                {
                    return Err("Claude question answer has a foreign option".to_string());
                }
                Ok(label.to_owned())
            })
            .collect::<Result<_, String>>()?;
        if labels.is_empty() {
            return Err("Claude question answer is empty".into());
        }
        answers.insert(id.to_owned(), Value::String(labels.join(", ")));
    }
    let mut updated = input.clone();
    updated["answers"] = Value::Object(answers);
    Ok(updated)
}

async fn write_frame(input: &mut tokio::process::ChildStdin, value: &Value) -> anyhow::Result<()> {
    let bytes = format!("{value}\n");
    tokio::time::timeout(Duration::from_secs(10), async {
        input.write_all(bytes.as_bytes()).await?;
        input.flush().await
    })
    .await
    .context("Claude control write timed out")??;
    Ok(())
}

struct Turn<'a> {
    cwd: &'a Path,
    session: Option<&'a str>,
    suppress_cost: bool,
    model: Option<&'a str>,
    standing_context: Option<&'a str>,
    keep: bool,
}

fn settled(
    keep: bool,
    result_seen: bool,
    permissions_clear: bool,
    deferred: &super::claude_live::Deferred,
    deferred_work_seen: bool,
    state: Option<&str>,
) -> bool {
    result_seen
        && permissions_clear
        && if keep {
            state != Some("running")
        } else {
            deferred.tasks.is_empty()
                && ((!deferred_work_seen && state != Some("running"))
                    || (deferred_work_seen && state == Some("idle")))
        }
}

pub(super) async fn run(
    req: &ProviderTurnRequest<'_>,
    plan: &PlannedTurn,
    owner: Option<crate::provider::interaction::InteractionOwner>,
    started: Option<tokio::sync::mpsc::UnboundedSender<std::sync::Arc<RunningTurn>>>,
    progress: Option<tokio::sync::mpsc::Sender<TurnProgress>>,
    handle: std::sync::Arc<RunningTurn>,
    live_mode: bool,
) -> anyhow::Result<TurnOutcome> {
    let _new_session_guard = if req.native_session_id.is_none() {
        plan.new_session_id
            .as_deref()
            .map(|session| {
                super::super::session_guard::acquire(
                    &crate::store::default_store_root(),
                    req.home_path,
                    session,
                )
            })
            .transpose()?
    } else {
        None
    };
    let mut message = user_message(&plan.prompt);
    if let Some(documents) = pdf_message(req)? {
        message["message"]["content"] = Value::Array(
            documents
                .claude_content(&plan.prompt)
                .map_err(anyhow::Error::msg)?,
        );
    } else {
        anyhow::ensure!(
            req.images.len() <= crate::attachments::MAX_IMAGES,
            "at most four images per message"
        );
        for image in req.images {
            message["message"]["content"]
                .as_array_mut()
                .expect("native content array")
                .push(image.claude().map_err(anyhow::Error::msg)?);
        }
    }
    let mut launch = crate::provider::launch::prepare(plan)?;
    anyhow::ensure!(
        !crate::provider::launch::is_batch_shim(&launch.program),
        "Claude native stdio requires a native executable; batch wrappers are unsupported"
    );
    if launch.args.last() == Some(&plan.prompt) {
        launch.args.pop();
    } else {
        anyhow::ensure!(
            launch.stdin.is_some(),
            "Claude prompt transport is inconsistent"
        );
    }
    launch.args.extend([
        "--input-format".into(),
        "stream-json".into(),
        "--permission-prompts".into(),
        "host".into(),
        "--permission-prompt-tool".into(),
        "stdio".into(),
    ]);
    if handle.cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
        return Ok(TurnOutcome {
            cancelled: true,
            ..Default::default()
        });
    }
    let session = req
        .native_session_id
        .or(plan.new_session_id.as_deref())
        .map(str::to_owned);
    let keep = live_mode && session.is_some();
    let fingerprint = super::claude_live::fingerprint(&launch, plan);
    let reused = match session.as_deref().filter(|_| keep) {
        Some(id) => super::claude_live::checkout(req.home_path, id, Some(&fingerprint)).await,
        None => super::claude_live::Checkout::Missing,
    };
    let (live, conn) = match reused {
        super::claude_live::Checkout::Ready(live, conn) => (live, conn),
        super::claude_live::Checkout::Busy => anyhow::bail!(
            "This chat's Claude process is still finishing a turn; send again when it ends"
        ),
        super::claude_live::Checkout::Missing => {
            let program = plan.command.clone();
            let version = tokio::task::spawn_blocking(move || {
                crate::provider::compat::run_cli(std::path::Path::new(&program), &["--version"])
            })
            .await?
            .map_err(anyhow::Error::msg)?;
            let observed_version =
                crate::provider::compat::version_token(&version).ok_or_else(|| {
                    anyhow::anyhow!("Claude native permission transport returned no version")
                })?;
            anyhow::ensure!(
                crate::provider::compat::version_at_least(&observed_version, SUPPORTED_VERSION),
                "Claude native permission transport requires CLI {SUPPORTED_VERSION}"
            );
            let mut command = crate::process_ui::tokio_command(&launch.program);
            crate::process_ui::background(&mut command);
            #[cfg(unix)]
            command.process_group(0);
            command
                .args(&launch.args)
                .envs(plan.env.clone())
                .envs(launch.env.clone())
                .env("CLAUDE_CODE_SDK_READS_SESSION_STATE", "1")
                .current_dir(&plan.cwd)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .kill_on_drop(true);
            let mut child = command
                .spawn()
                .context("could not start Claude native stdio")?;
            let tree =
                crate::process_lifetime::own_tokio_process(&child).map_err(anyhow::Error::msg)?;
            let input = child.stdin.take().context("Claude stdin unavailable")?;
            let output = child.stdout.take().context("Claude stdout unavailable")?;
            let stderr = child.stderr.take().context("Claude stderr unavailable")?;
            let stderr = tokio::spawn(read_stderr_tail(stderr, || {}));
            let live = super::claude_live::Live::new(super::claude_live::Spawned {
                home: req.home_path.map(Path::to_path_buf),
                session: session.clone().unwrap_or_default(),
                fingerprint,
                child,
                tree,
                stderr,
                version: observed_version,
                cwd: req.cwd.to_path_buf(),
                model: req.model.map(str::to_owned),
                standing_context: plan.standing_context.clone(),
            });
            if keep {
                super::claude_live::register(&live);
            }
            (live, super::claude_live::Conn::new(input, output))
        }
    };
    let suppress_cost = req.native_session_id.is_some() || live.turns.load(Ordering::SeqCst) > 0;
    drive(
        Turn {
            cwd: req.cwd,
            session: session.as_deref(),
            suppress_cost,
            model: req.model,
            standing_context: plan.standing_context.as_deref(),
            keep,
        },
        live,
        conn,
        Some(message),
        owner,
        started,
        progress,
        handle,
    )
    .await
}

pub(super) async fn attach(
    home: Option<&Path>,
    session: &str,
    owner: crate::provider::interaction::InteractionOwner,
    started: Option<tokio::sync::mpsc::UnboundedSender<std::sync::Arc<RunningTurn>>>,
    progress: Option<tokio::sync::mpsc::Sender<TurnProgress>>,
) -> anyhow::Result<TurnOutcome> {
    let _session_guard =
        super::super::session_guard::acquire(&crate::store::default_store_root(), home, session)?;
    let (live, conn) = match super::claude_live::checkout(home, session, None).await {
        super::claude_live::Checkout::Ready(live, conn) => (live, conn),
        super::claude_live::Checkout::Busy => {
            anyhow::bail!("This chat's Claude process is already running a turn")
        }
        super::claude_live::Checkout::Missing => {
            anyhow::bail!("This chat's Claude process has ended; send a message to resume it")
        }
    };
    let cwd = live.cwd.clone();
    let model = live.model.clone();
    let standing_context = live.standing_context.clone();
    drive(
        Turn {
            cwd: &cwd,
            session: Some(session),
            suppress_cost: true,
            model: model.as_deref(),
            standing_context: standing_context.as_deref(),
            keep: true,
        },
        live,
        conn,
        None,
        Some(owner),
        started,
        progress,
        std::sync::Arc::new(RunningTurn::new()),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn drive(
    turn: Turn<'_>,
    live: std::sync::Arc<super::claude_live::Live>,
    mut conn: super::claude_live::Conn,
    message: Option<Value>,
    owner: Option<crate::provider::interaction::InteractionOwner>,
    started: Option<tokio::sync::mpsc::UnboundedSender<std::sync::Arc<RunningTurn>>>,
    progress: Option<tokio::sync::mpsc::Sender<TurnProgress>>,
    handle: std::sync::Arc<RunningTurn>,
) -> anyhow::Result<TurnOutcome> {
    *handle.child.lock().await = live.take_child();
    handle
        .pid
        .store(live.pid, std::sync::atomic::Ordering::SeqCst);
    if let Some(tx) = started {
        if tx.send(handle.clone()).is_err() {
            handle.cancel();
        }
    }
    let session = turn.session;
    let mut out = TurnOutcome {
        session_id: session.map(str::to_owned),
        ..Default::default()
    };
    let artifact_owner = owner.clone();
    let command_owner = owner.clone();
    let mut artifacts = crate::artifacts::Collector::default();
    let mut interactions = InteractionConnection::new(owner, handle.cancel_flag.clone());
    let mut parser = crate::provider::stream_json::StreamParser::new(
        crate::provider::stream_json::Flavor::Claude,
    )
    .with_cwd(turn.cwd);
    let mut sent_prompt = false;
    let mut pending: HashMap<String, PendingPermission> = HashMap::new();
    let mut seen_native: HashSet<String> = HashSet::new();
    let mut poll = tokio::time::interval(std::time::Duration::from_millis(10));
    let mut result_seen = false;
    let mut session_state = None::<String>;
    let mut deferred_work_seen = false;
    let initialize_id = uuid::Uuid::new_v4().to_string();
    let initialize_deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let result: anyhow::Result<()> = async {
        if conn.initialized {
            interactions.initialized_claude(live.version.as_str()).map_err(anyhow::Error::msg)?;
            if let Some(message) = &message {
                write_frame(&mut conn.input, message).await?;
            }
            sent_prompt = true;
        } else {
            write_frame(&mut conn.input, &initialize_request(&initialize_id)).await?;
        }
        while !handle.cancel_flag.load(std::sync::atomic::Ordering::SeqCst) {
            let line = match conn.pending.pop_front() {
                Some(line) => Some(line),
                None => loop { tokio::select! {
                biased;
                _ = handle.wake.notified() => anyhow::bail!("cancelled"),
                line = conn.lines.recv() => break line,
                _ = tokio::time::sleep_until(initialize_deadline), if !conn.initialized => anyhow::bail!("Claude native initialize timed out before prompt dispatch"),
                _ = poll.tick() => {
                    let mut finished = Vec::new();
                    for (id, request) in pending.iter_mut() {
                        match request.rx.try_recv() {
                            Ok(answer) => finished.push((id.clone(), answer)),
                            Err(tokio::sync::oneshot::error::TryRecvError::Closed) => finished.push((id.clone(), json!({}))),
                            Err(tokio::sync::oneshot::error::TryRecvError::Empty) => {}
                        }
                    }
                    for (id, answer) in finished {
                        if let Some(request) = pending.remove(&id) {
                            anyhow::ensure!(!handle.cancel_flag.load(Ordering::SeqCst), "cancelled");
                            let allow = if request.question {
                                question_answered(&answer)
                            } else {
                                allow_from_broker(&answer)
                            };
                            request.native.invalidate();
                            let (allow, updated_input, message) = if allow && request.question {
                                match claude_question_answer(&request.input, &answer) {
                                    Ok(updated) => (true, updated, "Permission denied".to_owned()),
                                    Err(reason) => (false, request.input.clone(), reason),
                                }
                            } else {
                                (allow, request.input.clone(), "Permission denied".to_owned())
                            };
                            write_frame(&mut conn.input, &permission_response(&request.request_id, &updated_input, allow, &message)).await?;
                        }
                    }
                }
            }} };
            let Some(line) = line else {
                if settled(turn.keep, result_seen, pending.is_empty(), &conn.deferred, deferred_work_seen, session_state.as_deref()) {
                    break;
                }
                anyhow::bail!("Claude stdio closed before deferred work settled");
            };
            let text = decode_line(&line);
            let value = match serde_json::from_str::<Value>(&text) { Ok(v) => v, Err(_) => continue };
            live.observe(&value);
            if value.get("session_id").and_then(Value::as_str).is_some_and(|reported| {
                session.is_some_and(|expected| reported != expected)
            }) {
                anyhow::bail!("Claude native event session identity mismatch");
            }
            if !conn.initialized {
                if value.pointer("/response/request_id").and_then(Value::as_str) == Some(initialize_id.as_str()) {
                    anyhow::ensure!(value["type"] == "control_response" && value["response"]["subtype"] == "success"
                        && value["response"]["response"].is_object(), "Claude native initialize was rejected");
                    anyhow::ensure!(value.pointer("/response/response/claude_code_version").and_then(Value::as_str)
                        .is_some_and(|version| crate::provider::compat::version_at_least(version, SUPPORTED_VERSION)),
                        "Claude native initialize version differs from the selected CLI");
                    conn.initialized = true;
                    for command in value.pointer("/response/response/commands").and_then(Value::as_array).into_iter().flatten().take(256) {
                        if let (Some(name), Some(help)) = (command["name"].as_str(), command["description"].as_str()) {
                            conn.command_help.insert(name.trim_start_matches('/').to_ascii_lowercase(), help.to_owned());
                        }
                    }
                    interactions.initialized_claude(live.version.as_str()).map_err(anyhow::Error::msg)?;
                    if let Some(message) = &message {
                        write_frame(&mut conn.input, message).await?;
                    }
                    sent_prompt = true;
                }
                continue;
            }
            if value["type"] == "system" {
                match value["subtype"].as_str() {
                    Some("compact_boundary") => {
                        let id = value
                            .get("uuid")
                            .and_then(Value::as_str)
                            .or_else(|| value.pointer("/compact_metadata/user_message_id").and_then(Value::as_str))
                            .unwrap_or("claude-compact-boundary");
                        if crate::provider::standing_context::should_reinject_context(
                            &mut conn.last_compaction,
                            id,
                        ) {
                            if let Some(context) = turn.standing_context {
                                write_frame(&mut conn.input, &user_message(context)).await?;
                            }
                        }
                    }
                    Some("init") => {
                        if let (Some(owner), Some(session)) = (command_owner.as_ref(), session) {
                            if let Some(listed) = value["slash_commands"].as_array() {
                                let mut seen = std::collections::HashSet::new();
                                let commands = listed
                                    .iter()
                                    .take(256)
                                    .filter_map(|name| {
                                        let name = name.as_str()?.trim_start_matches('/');
                                        if name.is_empty()
                                            || name.len() > 128
                                            || name.chars().any(|c| c.is_whitespace() || c.is_control())
                                            || !seen.insert(name.to_ascii_lowercase())
                                        {
                                            return None;
                                        }
                                        let help = conn.command_help.get(&name.to_ascii_lowercase()).map(String::as_str).unwrap_or_default();
                                        Some(crate::provider::AvailableCommand {
                                            name: format!("/{name}"),
                                            description: crate::text_safe::terminal_safe(help)
                                                .split_whitespace()
                                                .collect::<Vec<_>>()
                                                .join(" ")
                                                .chars()
                                                .take(400)
                                                .collect(),
                                        })
                                    })
                                    .collect();
                                send_progress(&progress, TurnProgress::Session(session.to_owned()), &handle).await;
                                send_progress(
                                    &progress,
                                    TurnProgress::Commands {
                                        owner: owner.clone(),
                                        session_id: session.to_owned(),
                                        commands,
                                    },
                                    &handle,
                                )
                                .await;
                            }
                        }
                    }
                    Some("session_state_changed") => {
                        if let Some(state) = value["state"].as_str() {
                            if matches!(state, "running" | "idle") {
                                session_state = Some(state.to_owned());
                            }
                        }
                    }
                    Some("task_started") => {
                        let task_type = value["task_type"].as_str();
                        if matches!(task_type, Some("local_agent" | "local_workflow")) {
                            let task_id = bounded_id(value.get("task_id"))
                                .context("Claude task_started has invalid task identity")?;
                            anyhow::ensure!(
                                conn.deferred.seen.len() < DEFERRED_TASK_LIMIT,
                                "Claude deferred task budget exceeded"
                            );
                            anyhow::ensure!(
                                conn.deferred.seen.insert(task_id.to_owned()),
                                "Claude duplicate deferred task identity"
                            );
                            conn.deferred.tasks.insert(task_id.clone());
                            let title = clean_task_text(
                                value.get("description"),
                                "Claude delegated task",
                                256,
                            );
                            conn.deferred.titles.insert(task_id.clone(), title.clone());
                            let tool_use_id = if value.get("tool_use_id").is_some_and(|value| !value.is_null()) {
                                Some(
                                    bounded_id(value.get("tool_use_id"))
                                        .context("Claude task_started has invalid tool identity")?,
                                )
                            } else {
                                None
                            };
                            conn.deferred.tools.insert(task_id.clone(), tool_use_id.clone());
                            deferred_work_seen = true;
                            native_task_card(
                                (&task_id, interactions.capabilities.permissions.connection_id.as_deref(), tool_use_id.as_deref()),
                                &title,
                                crate::provider::stream_cards::CardStatus::Running,
                                None,
                                &mut out,
                                &progress,
                             &handle).await;
                        }
                    }
                    Some("task_notification") => {
                        if value["status"].as_str().is_some_and(|status| {
                            matches!(status, "completed" | "failed" | "stopped" | "killed")
                        }) {
                            if let Some(task_id) = bounded_id(value.get("task_id")) {
                                if conn.deferred.seen.contains(&task_id) {
                                    conn.deferred.tasks.remove(&task_id);
                                    let title = conn.deferred.titles
                                        .get(&task_id).cloned()
                                        .unwrap_or_else(|| "Claude delegated task".into());
                                    let tool_use_id = conn.deferred.tools.get(&task_id).cloned().flatten();
                                    let status = if value["status"].as_str() == Some("completed") {
                                        crate::provider::stream_cards::CardStatus::Done
                                    } else {
                                        crate::provider::stream_cards::CardStatus::Error
                                    };
                                    native_task_card(
                                        (&task_id, interactions.capabilities.permissions.connection_id.as_deref(), tool_use_id.as_deref()),
                                        &title,
                                        status,
                                        Some(clean_task_text(
                                            value.get("summary"),
                                            "Claude delegated task completed",
                                            4096,
                                        )),
                                        &mut out,
                                        &progress,
                                     &handle).await;
                                }
                            }
                        }
                    }
                    Some("task_updated")
                        if value["patch"]["status"].as_str().is_some_and(|status| {
                            matches!(status, "completed" | "failed" | "stopped" | "killed")
                        }) => {
                            if let Some(task_id) = bounded_id(value.get("task_id")) {
                                if conn.deferred.seen.contains(&task_id) {
                                    conn.deferred.tasks.remove(&task_id);
                                    let title = conn.deferred.titles
                                        .get(&task_id).cloned()
                                        .unwrap_or_else(|| "Claude delegated task".into());
                                    let tool_use_id = conn.deferred.tools.get(&task_id).cloned().flatten();
                                    let status = if value["patch"]["status"].as_str() == Some("completed") {
                                        crate::provider::stream_cards::CardStatus::Done
                                    } else {
                                        crate::provider::stream_cards::CardStatus::Error
                                    };
                                    native_task_card(
                                        (&task_id, interactions.capabilities.permissions.connection_id.as_deref(), tool_use_id.as_deref()),
                                        &title,
                                        status,
                                        None,
                                        &mut out,
                                        &progress,
                                     &handle).await;
                                }
                            }
                    }
                    _ => {}
                }
                if settled(turn.keep, result_seen, pending.is_empty(), &conn.deferred, deferred_work_seen, session_state.as_deref()) {
                    break;
                }
                continue;
            }
            if let Some(cancel_id) = cancelled_request_id(&value) {
                if let Some(request) = pending.remove(cancel_id) {
                    request.native.invalidate();
                }
                continue;
            }
            if let Some(request) = permission_request(&value).map_err(anyhow::Error::msg)? {
                if request.tool_name == "AskUserQuestion" {
                    let session = session.context("Claude native session identity is unavailable")?;
                    let params = match claude_question_params(&request, session) {
                        Ok(params) => params,
                        Err(reason) => {
                            write_frame(&mut conn.input, &permission_response(&request.request_id, &request.input, false, &reason)).await?;
                            continue;
                        }
                    };
                    let (native, rx) = match interactions.request(session, json!(request.request_id), "claude/ask_question".into(), params) {
                        Ok(Some(pair)) => pair,
                        Ok(None) => continue,
                        Err(reason) => {
                            write_frame(&mut conn.input, &permission_response(&request.request_id, &request.input, false, &reason)).await?;
                            continue;
                        }
                    };
                    if !send_progress(&progress, TurnProgress::Interaction(Box::new(native.clone())), &handle).await { native.cancel(); }
                    if pending.insert(request.request_id.clone(), PendingPermission { request_id: request.request_id, input: request.input, question: true, native, rx }).is_some() {
                        anyhow::bail!("duplicate Claude native request identity");
                    }
                    continue;
                }
                let session = session.context("Claude native session identity is unavailable")?;
                let params = json!({"sessionId":session,"toolCall":{"title":request.title.as_deref().unwrap_or(&request.tool_name),"toolCallId":request.tool_use_id,"rawInput":request.input},"options":[{"optionId":"allow","name":"Allow once","kind":"allow_once"},{"optionId":"deny","name":"Deny","kind":"reject_once"}]});
                let (native, rx) = match interactions.request(session, json!(request.request_id), "claude/can_use_tool".into(), params) {
                    Ok(Some(pair)) => pair,
                    Ok(None) => continue,
                    Err(reason) => {
                        write_frame(&mut conn.input, &permission_response(&request.request_id, &request.input, false, &reason)).await?;
                        continue;
                    }
                };
                if !send_progress(&progress, TurnProgress::Interaction(Box::new(native.clone())), &handle).await { native.cancel(); }
                if pending.insert(request.request_id.clone(), PendingPermission { request_id: request.request_id, input: request.input, question: false, native, rx }).is_some() {
                    anyhow::bail!("duplicate Claude native request identity");
                }
                continue;
            }
            if result_seen && matches!(value["type"].as_str(), Some("assistant" | "stream_event")) {
                result_seen = false;
                if session_state.is_some() {
                    session_state = Some("running".into());
                }
            }
            if value["type"] == "control_request" {
                let id = value["request_id"].as_str().context("native control request has no identity")?;
                anyhow::ensure!(seen_native.len() < 1024, "Claude native request budget exceeded");
                if seen_native.insert(id.into()) {
                    write_frame(&mut conn.input, &json!({"type":"control_response","response":{
                        "subtype":"error","request_id":id,"error":"Unsupported native control request; no permission was granted"}})).await?;
                }
                continue;
            }
            artifacts.report_claude(artifact_owner.as_ref(), session, None, &value, &progress, &handle).await;
            for mut part in parser.parse_line(&text) {
                if turn.suppress_cost {
                    if let StreamPart::Usage(usage) = &mut part { usage.cost_usd = None; }
                }
                if matches!(&part, StreamPart::Error(_)) { out.failed = true; }
                emit_progress(std::slice::from_ref(&part), &progress, &handle).await;
                let mut chunk = crate::provider::codex::StreamOutcome::default();
                crate::provider::codex::apply_stream_parts(vec![part], &mut chunk);
                append_visible_text(&mut out.text, &chunk.text);
                for card in chunk.cards {
                    crate::provider::stream_cards::upsert_card(&mut out.cards, card);
                }
                if chunk.session_id.is_some() && out.session_id.is_none() {
                    out.session_id = chunk.session_id;
                }
            }
            if value.get("type").and_then(Value::as_str) == Some("result") {
                anyhow::ensure!(pending.is_empty(), "Claude ended with unresolved native permissions; completion is uncertain");
                out.failed |= value["is_error"] == true || value["subtype"].as_str() != Some("success");
                result_seen = true;
                if out.failed || settled(turn.keep, result_seen, pending.is_empty(), &conn.deferred, deferred_work_seen, session_state.as_deref()) {
                    break;
                }
            }
        }
        anyhow::ensure!(sent_prompt, "Claude native initialize did not complete");
        if result_seen && !out.failed {
            if let (Some(owner), Some(session)) = (artifact_owner.as_ref(), session) {
                if let Err(reason) = capture_context(&mut conn, turn.keep, owner, session,
                    interactions.capabilities.permissions.connection_id.as_deref().unwrap_or_default(), &handle, turn.model).await {
                    let _ = send_progress(&progress, TurnProgress::Notice(format!("Native context remains unknown: {reason}")), &handle).await;
                }
            }
        }
        Ok(())
    }.await;
    out.cancelled |= handle.cancel_flag.load(std::sync::atomic::Ordering::SeqCst);
    if let Err(error) = result {
        if !out.cancelled {
            out.failed = true;
            out.stderr_tail = format!("{error:#}");
        }
    }
    let keep = turn.keep && !out.cancelled && !out.failed;
    if out.cancelled || out.failed {
        for task_id in conn.deferred.tasks.drain().collect::<Vec<_>>() {
            let title = conn
                .deferred
                .titles
                .remove(&task_id)
                .unwrap_or_else(|| "Claude delegated task".into());
            let tool_use_id = conn.deferred.tools.remove(&task_id).flatten();
            native_task_card(
                (
                    &task_id,
                    interactions
                        .capabilities
                        .permissions
                        .connection_id
                        .as_deref(),
                    tool_use_id.as_deref(),
                ),
                &title,
                crate::provider::stream_cards::CardStatus::Error,
                Some("interrupted before delegated task completion".into()),
                &mut out,
                &progress,
                &handle,
            )
            .await;
        }
    }
    for (_, request) in pending.drain() {
        request.native.invalidate();
    }
    drop(interactions);
    let child = handle.child.lock().await.take();
    if keep {
        live.return_child(child);
        super::claude_live::checkin(live, conn).await;
        out.exit_code = Some(0);
        return Ok(out);
    }
    super::claude_live::discard(&live);
    let _ = conn.input.shutdown().await;
    drop(conn);
    let mut exit = None;
    if let Some(mut child) = child {
        if !out.failed && !out.cancelled {
            if let Ok(Ok(status)) = tokio::time::timeout(Duration::from_secs(2), child.wait()).await
            {
                exit = Some(status);
            }
        }
        if exit.is_none() {
            kill_process_tree(live.pid);
            let _ = child.start_kill();
            if let Ok(Ok(status)) = tokio::time::timeout(REAP_TIMEOUT, child.wait()).await {
                exit = Some(status);
            }
        }
    }
    if let Some(mut stderr_task) = live.take_stderr() {
        if let Ok(Ok(tail)) = tokio::time::timeout(STDERR_JOIN_TIMEOUT, &mut stderr_task).await {
            if !tail.is_empty() {
                out.stderr_tail = if out.stderr_tail.is_empty() {
                    tail
                } else {
                    format!("{}\n{tail}", out.stderr_tail)
                };
            }
        } else {
            stderr_task.abort();
        }
    }
    live.release_tree();
    out.failed |=
        exit.is_none() || exit.as_ref().is_some_and(|status| !status.success()) && !out.cancelled;
    out.exit_code = exit.map(|status| {
        if out.failed {
            1
        } else {
            status.code().unwrap_or(0)
        }
    });
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
async fn capture_context(
    conn: &mut super::claude_live::Conn,
    keep: bool,
    owner: &crate::provider::interaction::InteractionOwner,
    session: &str,
    connection: &str,
    handle: &RunningTurn,
    model: Option<&str>,
) -> Result<(), String> {
    let root = crate::store::default_store_root();
    let home = owner
        .home
        .as_deref()
        .ok_or("native context home is unavailable")?;
    let binding =
        crate::native_memory::Binding::new(ProviderKind::Claude, &owner.account, home, session)?;
    if crate::capacity::load(&root, &binding)?
        .rollover_percent
        .is_none()
    {
        return Ok(());
    }
    let model =
        model.ok_or("choose an explicit model before enabling native context measurements")?;
    let before = tokio::task::spawn_blocking({
        let root = root.clone();
        let binding = binding.clone();
        move || crate::native_memory::control_checkpoint(&root, &binding)
    })
    .await
    .map_err(|error| error.to_string())??;
    let request_id = uuid::Uuid::new_v4().to_string();
    let connection_id = connection.to_owned();
    write_frame(
        &mut conn.input,
        &json!({"type":"control_request","request_id":request_id,
        "request":{"subtype":"get_context_usage"}}),
    )
    .await
    .map_err(|error| error.to_string())?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let mut total = 0usize;
    loop {
        let bytes = tokio::select! {
            _ = handle.wake.notified() => return Err("context capture cancelled".into()),
            received = tokio::time::timeout_at(deadline, conn.lines.recv()) =>
                received.map_err(|_| "native context capture timed out")?,
        };
        let Some(bytes) = bytes else {
            return Err("native context capture stream ended or exceeded its bound".into());
        };
        total = total.saturating_add(bytes.len());
        if total > 2 * 1024 * 1024 {
            return Err("native context capture stream ended or exceeded its bound".into());
        }
        let value: Value = match serde_json::from_slice(&bytes) {
            Ok(value) => value,
            Err(_) if keep => {
                conn.keep(bytes);
                continue;
            }
            Err(_) => return Err("invalid native context response".into()),
        };
        if value
            .get("session_id")
            .and_then(Value::as_str)
            .is_some_and(|id| id != session)
        {
            return Err("native context response belongs to another session".into());
        }
        if value["type"] != "control_response" || value["response"]["request_id"] != request_id {
            if keep {
                conn.keep(bytes);
            } else if value["type"] == "control_request" {
                if let Some(id) = value["request_id"].as_str().filter(|id| {
                    !id.is_empty() && id.len() <= MAX_ID && !id.chars().any(char::is_control)
                }) {
                    write_frame(&mut conn.input, &json!({"type":"control_response","response":{
                        "subtype":"error","request_id":id,"error":"The turn has finished; no permission was granted"}})).await.map_err(|error| error.to_string())?;
                }
            }
            continue;
        }
        if value["response"]["subtype"] != "success" {
            return Err("native context request was rejected".into());
        }
        let payload = value
            .pointer("/response/response")
            .ok_or("native context response lacks usage")?;
        let response = serde_json::to_vec(payload).map_err(|error| error.to_string())?;
        let usage = crate::capacity::claude_capacity::read(
            &response,
            crate::capacity::claude_capacity::ContextBinding {
                provider_version: SUPPORTED_VERSION.into(),
                account: owner.account.clone(),
                home: binding.home.clone(),
                session_id: session.into(),
                control_request_id: request_id.clone(),
                connection_generation: connection_id.clone(),
                requested_model: model.into(),
            },
        )?;
        let after = tokio::task::spawn_blocking({
            let root = root.clone();
            let binding = binding.clone();
            move || crate::native_memory::control_checkpoint(&root, &binding)
        })
        .await
        .map_err(|error| error.to_string())??;
        if before != after {
            return Err("native source changed during context capture".into());
        }
        use sha2::{Digest, Sha256};
        return crate::capacity::claude_capacity::save(
            &root,
            &binding,
            model,
            after,
            crate::capacity::Measurement {
                used: usage.total_tokens,
                window: usage.effective_max_tokens,
            },
            crate::capacity::ControlEvidence {
                connection_id,
                request_id,
                response_sha256: format!("{:x}", Sha256::digest(&response)),
            },
            &crate::capacity::Compaction::Native,
        );
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn duplicate_compaction_boundaries_reinject_once_per_boundary() {
        let mut last = None;
        let mut reinjections = 0;
        for id in ["compact-1", "compact-1", "compact-2"] {
            if crate::provider::standing_context::should_reinject_context(&mut last, id) {
                reinjections += 1;
            }
        }
        assert_eq!(reinjections, 2);
    }
}
