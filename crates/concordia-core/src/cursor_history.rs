use super::{Binding, Source};
use serde_json::{json, Value};
use std::{io::Cursor, process::Stdio, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout};

const WIRE_LIMIT: usize = 8 * 1024 * 1024;
const FRAME_LIMIT: usize = 1024 * 1024;

pub const PRINT_MODE_HISTORY: &str = "Earlier messages stay in the original Grok Build chat.";

struct Replay {
    child: Child,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
    session: String,
    wire_bytes: usize,
    records: Vec<u8>,
}

impl Drop for Replay {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            if let Some(pid) = self.child.id() {
                crate::provider::turn::kill_process_tree(pid);
            }
            let _ = self.child.start_kill();
        }
    }
}

impl Replay {
    async fn write(&mut self, value: Value) -> Result<(), String> {
        let input = self.input.as_mut().ok_or("Grok Build history input closed")?;
        input
            .write_all(format!("{value}\n").as_bytes())
            .await
            .map_err(|_| "Grok Build history input closed")?;
        input
            .flush()
            .await
            .map_err(|_| "Grok Build history input closed".into())
    }

    async fn rpc(&mut self, id: u64, method: &str, params: Value) -> Result<Value, String> {
        self.write(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
            .await?;
        loop {
            let mut raw = Vec::new();
            let count = (&mut self.output)
                .take((FRAME_LIMIT + 1) as u64)
                .read_until(b'\n', &mut raw)
                .await
                .map_err(|_| "Grok Build history output could not be read")?;
            if count == 0 {
                return Err("Grok Build closed before completing native history replay".into());
            }
            self.wire_bytes += count;
            if count > FRAME_LIMIT || self.wire_bytes > WIRE_LIMIT {
                return Err("Grok Build native history exceeds the bounded replay budget".into());
            }
            let value: Value = serde_json::from_slice(&raw)
                .map_err(|_| "Grok Build history returned invalid JSON/UTF-8")?;
            if value["jsonrpc"] != "2.0" {
                return Err("Grok Build history protocol version mismatch".into());
            }
            if value.get("method").is_some() {
                if value.get("id").is_some() {
                    self.write(json!({"jsonrpc":"2.0","id":value["id"],"error":{"code":-32601,"message":"Read-only history client does not execute tools"}})).await?;
                    return Err("Grok Build history replay requested a tool/client action; no action was executed".into());
                }
                if value["method"] == "session/update" {
                    if value.pointer("/params/sessionId").and_then(Value::as_str)
                        != Some(&self.session)
                    {
                        return Err(
                            "Grok Build history replay returned another session identity".into()
                        );
                    }
                    if super::message_role(
                        &value,
                        crate::store::ProviderKind::GrokBuild,
                        &self.session,
                    )
                    .is_some()
                    {
                        self.records.extend_from_slice(&raw);
                        if !raw.ends_with(b"\n") {
                            self.records.push(b'\n');
                        }
                    }
                }
                continue;
            }
            if value["id"] != id {
                return Err("Grok Build history response identity mismatch".into());
            }
            if value.get("error").is_some() {
                let code = value["error"]["code"].as_i64().unwrap_or(-1);
                if code == -32602 {
                    return Err(PRINT_MODE_HISTORY.into());
                }
                return Err(format!(
                    "Grok Build native history request failed (code {code})"
                ));
            }
            return value
                .get("result")
                .cloned()
                .ok_or_else(|| "Grok Build history response has no result".into());
        }
    }
}

pub(super) fn open(root: &std::path::Path, binding: &Binding) -> Result<Source, String> {
    if crate::provider::grok::uses_grok_home(&binding.home) {
        return Err("The grok CLI has no supported history replay for this account".into());
    }
    #[cfg(test)]
    if crate::process_lifetime::bin_override("CONCORDIA_AGENT_BIN").is_none() {
        return Err("Grok Build history unit tests require an explicit fake provider".into());
    }
    let home = binding.account_home(root)?;
    let (session, _) = crate::sessions::find_native_record(
        root,
        &binding.account,
        Some(crate::store::ProviderKind::GrokBuild),
        &binding.session_id,
    )?
    .ok_or("explicit Grok Build session metadata is unavailable")?;
    let cwd = session
        .cwd
        .ok_or("Grok Build session has no explicit workspace")?;
    let cwd = crate::workspace_paths::display_path(
        &std::fs::canonicalize(cwd).map_err(|_| "Grok Build history workspace is unavailable")?,
    );
    let sid = binding.session_id.clone();
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()
            .map_err(|_|"Grok Build history runtime could not start")?;
        runtime.block_on(async move {
            let command = crate::provider::cursor::find_agent_bin()?;
            let plan = crate::provider::PlannedTurn {
                command, argv: vec!["acp".into()], env: Vec::new(), env_remove: Vec::new(), cwd: cwd.to_string_lossy().into_owned(),
                prompt: "acp".into(), new_session_id: None, provider: crate::store::ProviderKind::GrokBuild, standing_context: None,
            };
            let launch = crate::provider::launch::prepare(&plan).map_err(|e|e.to_string())?;
        let mut command = crate::process_ui::tokio_command(&launch.program);
            crate::process_ui::background(&mut command);
            command.args(&launch.args).envs(launch.env)
                .env("CURSOR_CONFIG_DIR", &home)
                .env_remove("CURSOR_API_KEY").env_remove("CURSOR_AUTH_TOKEN")
                .current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped())
                .stderr(Stdio::null()).kill_on_drop(true);
            #[cfg(unix)]
            command.process_group(0);
            let mut child = command.spawn().map_err(|_|"could not start the native Grok Build history interface")?;
            let _tree = crate::process_lifetime::own_tokio_process(&child)?;
            let input = child.stdin.take().ok_or("Grok Build history input unavailable")?;
            let output = BufReader::new(child.stdout.take().ok_or("Grok Build history output unavailable")?);
            let mut replay = Replay { child, input: Some(input), output, session: sid.clone(), wire_bytes: 0, records: Vec::new() };
            let run = async {
                let init = replay.rpc(1,"initialize", json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"concordia-history","version":crate::version::VERSION}})).await?;
                if init["protocolVersion"] != 1 || init.pointer("/agentCapabilities/loadSession").and_then(Value::as_bool) != Some(true) {
                    return Err("installed cursor-agent does not advertise native history loading".into());
                }
                let loaded = replay.rpc(2,"session/load",json!({"sessionId":sid,"cwd":cwd,"mcpServers":[]})).await?;
                if loaded.get("sessionId").is_some_and(|id| id != &Value::String(sid.clone())) {
                    return Err("Grok Build loaded another session identity".into());
                }
                Ok::<(),String>(())
            };
            tokio::time::timeout(Duration::from_secs(25), run).await
                .map_err(|_|"Grok Build history replay timed out; no prompt was sent")??;
            let records = std::mem::take(&mut replay.records);
            if let Some(mut input) = replay.input.take() {
                let _ = input.shutdown().await;
                drop(input);
            }
            let _ = tokio::time::timeout(Duration::from_secs(2), replay.child.wait()).await;
            Ok(Source::Replay(Cursor::new(records)))
        })
    }).join().map_err(|_|"Grok Build history worker stopped unexpectedly")?
}
