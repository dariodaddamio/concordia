use crate::provider_kind::ProviderKind;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader as AsyncBufReader};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

const MAX_QUESTIONS: usize = 4;
const MAX_OPTIONS: usize = 8;
const MAX_TEXT: usize = 2_000;
const ANSWER_WAIT: std::time::Duration = std::time::Duration::from_secs(30 * 60);
const CALL_WAIT: std::time::Duration = std::time::Duration::from_secs(45);
pub const MAX_REQUEST_BYTES: usize = 64 * 1024;
pub const DISMISSED: &str = "The user dismissed the question without answering.";
pub const DEFERRED_SAVED: &str = "Clarification saved in Concordia; the user has not answered yet. The answer will arrive as a later user message and follows the task if the user chooses another agent. Continue only independent read-only investigation; wait before edits or dependent actions. Do not answer for the user or repeat this question.";
pub const STILL_OPEN: &str = "The question is still open in Concordia and the user has not answered yet. Call ask_user again with exactly the same questions to keep waiting for the answer. Do not answer for the user.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InteractionOwner {
    pub conversation_id: String,
    pub workspace: PathBuf,
    pub execution_cwd: PathBuf,
    pub run_id: String,
    pub attempt_id: String,
    pub provider: ProviderKind,
    pub account: String,
    pub home: Option<PathBuf>,
}

impl InteractionOwner {
    pub fn validate_for(
        &self,
        provider: ProviderKind,
        cwd: &Path,
        home: Option<&Path>,
    ) -> Result<Self, String> {
        for id in [&self.conversation_id, &self.run_id, &self.attempt_id] {
            uuid::Uuid::parse_str(id)
                .map_err(|_| "native interaction owner needs UUID identities")?;
        }
        if self.provider != provider || self.account.trim().is_empty() || self.account.len() > 256 {
            return Err("native interaction provider/account mismatch".into());
        }
        let canonical = |path: &Path| {
            if !path.is_dir() {
                return Err("native interaction owner path is not a directory".to_owned());
            }
            std::fs::canonicalize(path)
                .map_err(|_| "native interaction owner path is unavailable".to_owned())
        };
        let owner_home = self
            .home
            .as_deref()
            .ok_or("native interaction home is missing")?;
        let requested_home = home.ok_or("native interaction launch home is missing")?;
        let execution_cwd = canonical(&self.execution_cwd)?;
        let owner_home = canonical(owner_home)?;
        if execution_cwd != canonical(cwd)? || owner_home != canonical(requested_home)? {
            return Err("native interaction workspace/home mismatch".into());
        }
        Ok(Self {
            workspace: canonical(&self.workspace)?,
            execution_cwd,
            home: Some(owner_home),
            ..self.clone()
        })
    }
}

pub struct BridgeRequest {
    pub questions: Value,
    pub answer: oneshot::Sender<Value>,
}

#[derive(Debug, Clone)]
pub struct DeferredQuestion {
    pub owner: InteractionOwner,
    pub session_id: String,
    pub questions: Value,
    acknowledgement: std::sync::Arc<std::sync::Mutex<Option<oneshot::Sender<Value>>>>,
}

impl DeferredQuestion {
    pub fn new(owner: InteractionOwner, session_id: String, request: BridgeRequest) -> Self {
        Self {
            owner,
            session_id,
            questions: request.questions,
            acknowledgement: std::sync::Arc::new(std::sync::Mutex::new(Some(request.answer))),
        }
    }

    pub fn acknowledge(&self, result: Result<(), String>) {
        if let Ok(mut slot) = self.acknowledgement.lock() {
            if let Some(reply) = slot.take() {
                let text = match result {
                    Ok(()) => DEFERRED_SAVED.to_owned(),
                    Err(error) => format!("Clarification was not saved: {error}. No user answer or authorization was received."),
                };
                let _ = reply.send(json!(text));
            }
        }
    }
}

pub struct SessionPlugin {
    directory: tempfile::TempDir,
    listener: tokio::task::JoinHandle<()>,
}

impl SessionPlugin {
    pub async fn start(
        executable: &Path,
        tx: mpsc::UnboundedSender<BridgeRequest>,
    ) -> std::io::Result<Self> {
        let directory = tempfile::Builder::new()
            .prefix("concordia-questions-")
            .tempdir()?;
        std::fs::create_dir(directory.path().join(".cursor-plugin"))?;
        std::fs::write(
            directory.path().join(".cursor-plugin/plugin.json"),
            r#"{"name":"concordia-questions","version":"1.0.0"}"#,
        )?;
        let token = format!("{}{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
        let (endpoint, listener) = spawn_listener(token.clone(), tx).await?;
        let plugin = Self {
            directory,
            listener,
        };
        let config = json!({"mcpServers":{"concordia-ask":{
            "command":executable,"args":["ask-mcp"],
            "env":{"CONCORDIA_ASK_ENDPOINT":endpoint,"CONCORDIA_ASK_TOKEN":token,"CONCORDIA_ASK_DEFERRED":"1"}
        }}});
        std::fs::write(plugin.path().join("mcp.json"), config.to_string())?;
        Ok(plugin)
    }

    pub fn path(&self) -> &Path {
        self.directory.path()
    }
}

impl Drop for SessionPlugin {
    fn drop(&mut self) {
        self.listener.abort();
    }
}

struct OpenQuestion {
    answer: oneshot::Receiver<Value>,
    since: std::time::Instant,
}

pub async fn spawn_listener(
    token: String,
    tx: mpsc::UnboundedSender<BridgeRequest>,
) -> std::io::Result<(String, tokio::task::JoinHandle<()>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let endpoint = listener.local_addr()?.to_string();
    let open: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, OpenQuestion>>> =
        Default::default();
    let task = tokio::spawn(async move {
        let mut connections = tokio::task::JoinSet::new();
        loop {
            let stream = tokio::select! {
                accepted = listener.accept(), if connections.len() < MAX_QUESTIONS => {
                    let Ok((stream, _)) = accepted else { break };
                    stream
                }
                _ = connections.join_next(), if !connections.is_empty() => continue,
            };
            let token = token.clone();
            let tx = tx.clone();
            let open = open.clone();
            connections.spawn(async move {
                let (reader, mut writer) = stream.into_split();
                let mut reader = AsyncBufReader::new(reader.take(MAX_REQUEST_BYTES as u64 + 1));
                let mut line = Vec::new();
                if !matches!(
                    tokio::time::timeout(
                        std::time::Duration::from_secs(10),
                        reader.read_until(b'\n', &mut line)
                    )
                    .await,
                    Ok(Ok(_))
                ) || line.len() > MAX_REQUEST_BYTES
                {
                    return;
                }
                let Ok(value) = serde_json::from_slice::<Value>(&line) else {
                    return;
                };
                if value.get("token").and_then(Value::as_str) != Some(token.as_str()) {
                    return;
                }
                let questions = value.get("questions").cloned().unwrap_or(Value::Null);
                if validate_questions(&json!({"questions": questions.clone()})).is_err() {
                    return;
                }
                let key = questions.to_string();
                let reopened = open.lock().ok().and_then(|mut map| map.remove(&key));
                let mut question = match reopened {
                    Some(question) => question,
                    None => {
                        let (answer_tx, answer_rx) = oneshot::channel();
                        if tx
                            .send(BridgeRequest {
                                questions,
                                answer: answer_tx,
                            })
                            .is_err()
                        {
                            return;
                        }
                        OpenQuestion {
                            answer: answer_rx,
                            since: std::time::Instant::now(),
                        }
                    }
                };
                let value = match tokio::time::timeout(CALL_WAIT, &mut question.answer).await {
                    Ok(Ok(value)) => value,
                    Ok(Err(_)) => json!(DISMISSED),
                    Err(_) if question.since.elapsed() >= ANSWER_WAIT => json!(DISMISSED),
                    Err(_) => {
                        if let Ok(mut map) = open.lock() {
                            map.insert(key, question);
                        }
                        json!(STILL_OPEN)
                    }
                };
                let _ = writer.write_all(value.to_string().as_bytes()).await;
                let _ = writer.write_all(b"\n").await;
            });
        }
    });
    Ok((endpoint, task))
}

pub fn validate_questions(args: &Value) -> Result<(), &'static str> {
    let qs = args
        .get("questions")
        .and_then(Value::as_array)
        .ok_or("questions must be an array")?;
    if qs.is_empty() || qs.len() > MAX_QUESTIONS {
        return Err("questions must contain 1 to 4 items");
    }
    for q in qs {
        let text = q
            .get("question")
            .and_then(Value::as_str)
            .ok_or("question must be text")?;
        if text.trim().is_empty() || text.chars().count() > MAX_TEXT {
            return Err("question length is invalid");
        }
        let options = q
            .get("options")
            .and_then(Value::as_array)
            .ok_or("options must be an array")?;
        if options.len() < 2 || options.len() > MAX_OPTIONS {
            return Err("options must contain 2 to 8 items");
        }
        for option in options {
            if option
                .as_str()
                .is_none_or(|s| s.trim().is_empty() || s.chars().count() > MAX_TEXT)
            {
                return Err("option length is invalid");
            }
        }
        if q.get("multiple").is_some_and(|v| !v.is_boolean()) {
            return Err("multiple must be boolean");
        }
    }
    Ok(())
}

pub fn answer_text(questions: &[Value], answer: &Value) -> String {
    let outcome = &answer["outcome"];
    if outcome["outcome"] != "answered" {
        return DISMISSED.into();
    }
    let mut text = String::new();
    for (i, question) in questions.iter().enumerate() {
        let id = format!("question-{i}");
        let selected = outcome["answers"]
            .as_array()
            .and_then(|answers| answers.iter().find(|a| a["questionId"] == id.as_str()))
            .and_then(|a| a["selectedOptionIds"].as_array())
            .map(|ids| {
                ids.iter()
                    .filter_map(|id| {
                        let j: usize = id.as_str()?.rsplit('-').next()?.parse().ok()?;
                        question["options"].get(j)?.as_str()
                    })
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let selected = if selected.is_empty() {
            "(no answer)"
        } else {
            &selected
        };
        text.push_str(&format!(
            "Q: {}\nA: {selected}\n",
            question["question"].as_str().unwrap_or("")
        ));
    }
    text
}
