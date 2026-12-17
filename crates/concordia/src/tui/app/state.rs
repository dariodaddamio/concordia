use super::super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::tui) enum MsgRole {
    User,
    Assistant,
    System,
    Command,
    Card,
    Thinking,
    Meta,
}

#[derive(Clone, PartialEq, Eq)]
pub(in crate::tui) enum Phase {
    Waiting,
    Thinking,
    Tool(String),
    Writing,
}

impl Phase {
    pub(in crate::tui) fn frames(&self) -> &'static [&'static str] {
        match self {
            Phase::Waiting => &["\u{2727}", "\u{2726}", "\u{2727}", "\u{2726}"],
            Phase::Thinking => &["\u{25c7}", "\u{25c8}", "\u{25c6}", "\u{25c8}"],
            Phase::Tool(_) => &["\u{203a}", "\u{00bb}", "\u{203a}", "\u{00b7}"],
            Phase::Writing => &[
                "\u{2581}", "\u{2582}", "\u{2583}", "\u{2584}", "\u{2583}", "\u{2582}",
            ],
        }
    }

    pub(in crate::tui) fn frame(&self, tick: u64) -> &'static str {
        if let Phase::Tool(name) = self {
            return crate::provider::stream_cards::ToolKind::of_title(name).icon();
        }
        let f = self.frames();
        f[(tick as usize) % f.len()]
    }

    pub(in crate::tui) fn frame_with_motion(&self, tick: u64, motion: bool) -> &'static str {
        if motion || matches!(self, Phase::Tool(_)) {
            self.frame(tick)
        } else {
            self.frames()[0]
        }
    }
}

#[derive(Clone)]
pub(in crate::tui) struct ChatLine {
    pub(in crate::tui) role: MsgRole,
    pub(in crate::tui) text: String,
    pub(in crate::tui) card: Option<StreamCard>,
    pub(in crate::tui) meta: Option<(ProviderKind, String)>,
}

impl ChatLine {
    pub(in crate::tui) fn is_map(&self) -> bool {
        self.role == MsgRole::System
            && (self.text.starts_with("[concordia map]")
                || self.text.starts_with("Context for this message"))
            && self.text.contains('\n')
    }

    pub(in crate::tui) fn toggles(&self) -> bool {
        match self.role {
            MsgRole::Card => true,
            MsgRole::Thinking => thinking_expandable(&self.text),
            _ => self.is_map(),
        }
    }
}

pub(in crate::tui) type ConnectFn = Box<dyn Fn(&Path, ProviderKind) -> Result<AddResult>>;

pub(in crate::tui) struct PendingLogin {
    pub(in crate::tui) account: String,
    pub(in crate::tui) provider: ProviderKind,
    pub(in crate::tui) label: String,
    pub(in crate::tui) home: PathBuf,
    pub(in crate::tui) ticks: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::tui) enum PickerKind {
    Guided,
    SharedCommand,
    Doctor,
    DoctorConfirm,
    ChatRepair,
    SettingsView,
    FilePreferences,
    Customization,
    Idle,
    Appearance,
    Theme,
    BrandColor,
    BrandCustom,
    ThemeImport,
    ThemeExport,
    CreditDetails,
    Tokens,
    Integrations,
    Related,
    Agents,
    Files,
    FileActions,
    Artifacts,
    ArtifactDetail,
    Resume,
    Trust,
    FullModeConfirm,
    Use,
    Provider,
    Effort,
    GrokBotForm,
    GrokBotActions,
    FallbackModel,
    AddProvider,
    Remove,
    RemoveConfirm,
    Model,
    Usage,
    Continuation,
    HandoffSettings,
    ResumeDeleteConfirm,
    Update,
}

#[derive(Default)]
pub(in crate::tui) struct GrokBotForm {
    pub(in crate::tui) account: String,
    pub(in crate::tui) routine_id: String,
    pub(in crate::tui) name: String,
    pub(in crate::tui) webhook_url: String,
    pub(in crate::tui) key: String,
    pub(in crate::tui) active: usize,
}

pub(in crate::tui) struct Picker {
    pub(in crate::tui) kind: PickerKind,
    pub(in crate::tui) title: String,
    pub(in crate::tui) rows: Vec<PickerRow>,
    pub(in crate::tui) filter: String,
    pub(in crate::tui) filterable: bool,
    pub(in crate::tui) state: PickerState,
    pub(in crate::tui) usage_scroll: usize,
    pub(in crate::tui) usage_cols: usize,
}

#[derive(Clone, Copy, Default)]
pub(in crate::tui) struct PickerState {
    selected: Option<usize>,
    offset: usize,
}

impl PickerState {
    pub(in crate::tui) fn with_offset(selected: Option<usize>, offset: usize) -> Self {
        Self { selected, offset }
    }

    pub(in crate::tui) fn selected(self) -> Option<usize> {
        self.selected
    }

    pub(in crate::tui) fn select(&mut self, selected: Option<usize>) {
        self.selected = selected;
        if selected.is_none() {
            self.offset = 0;
        }
    }

    pub(in crate::tui) fn offset(self) -> usize {
        self.offset
    }

    #[cfg(test)]
    pub(in crate::tui) fn set_offset(&mut self, offset: usize) {
        self.offset = offset;
    }
}

pub(in crate::tui) struct SettingsRow {
    pub(in crate::tui) action: String,
    pub(in crate::tui) label: String,
    pub(in crate::tui) value: String,
    pub(in crate::tui) description: String,
}

pub(in crate::tui) struct SettingsTab {
    pub(in crate::tui) name: String,
    pub(in crate::tui) rows: Vec<SettingsRow>,
}

pub(in crate::tui) struct SettingsView {
    pub(in crate::tui) tabs: Vec<SettingsTab>,
    pub(in crate::tui) active: usize,
    pub(in crate::tui) selected: Vec<usize>,
    pub(in crate::tui) filter: String,
    pub(in crate::tui) filter_selected: usize,
    pub(in crate::tui) stale: bool,
}

pub(in crate::tui) struct DoctorUi {
    pub(in crate::tui) checks: Vec<crate::doctor::Check>,
    pub(in crate::tui) fixes: Vec<crate::doctor::Fix>,
    pub(in crate::tui) fixed: HashMap<usize, String>,
}

pub(in crate::tui) struct ModelRefresh {
    pub(in crate::tui) provider: ProviderKind,
    pub(in crate::tui) account: String,
    pub(in crate::tui) rx: std_mpsc::Receiver<Result<crate::models::RefreshedModels, String>>,
}

pub(in crate::tui) enum PickerLoadPayload {
    Customization(Vec<PickerRow>),
    Resume {
        title: String,
        rows: Vec<PickerRow>,
    },
    Doctor {
        checks: Vec<crate::doctor::Check>,
        fixes: Vec<crate::doctor::Fix>,
    },
}

pub(in crate::tui) struct PickerLoad {
    pub(in crate::tui) generation: u64,
    pub(in crate::tui) kind: PickerKind,
    pub(in crate::tui) rx: std_mpsc::Receiver<PickerLoadPayload>,
}

impl Picker {
    pub(in crate::tui) fn filtered(&self) -> Vec<&PickerRow> {
        let q = self.filter.to_ascii_lowercase();
        if q.is_empty() {
            return self.rows.iter().collect();
        }
        self.rows
            .iter()
            .filter(|r| {
                r.label.to_ascii_lowercase().contains(&q)
                    || r.detail.to_ascii_lowercase().contains(&q)
            })
            .collect()
    }

    pub(in crate::tui) fn select_clamp(&mut self) {
        let n = self.filtered().len();
        if n == 0 {
            self.state.select(None);
            return;
        }
        let i = self.state.selected().unwrap_or(0).min(n - 1);
        self.state.select(Some(i));
    }
}

pub(in crate::tui) struct BusySendConfirmation {
    pub(in crate::tui) prompt: String,
    pub(in crate::tui) conversation: String,
    pub(in crate::tui) turn_started: Option<Instant>,
    pub(in crate::tui) armed: Instant,
}

pub(in crate::tui) struct PendingSteer {
    pub prompt: String,
    pub conversation: String,
    pub response: tokio::sync::oneshot::Receiver<Result<(), String>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::tui) struct TabChip {
    pub(in crate::tui) title: String,
    pub(in crate::tui) provider: ProviderKind,
    pub(in crate::tui) status: icons::TabStatus,
}

pub(crate) struct App {
    pub(in crate::tui) chat_ownership_error: Option<String>,
    pub(in crate::tui) local_terminal: local_terminal::State,
    pub(in crate::tui) appearance: appearance::State,
    pub(in crate::tui) continuation: continuation::State,
    pub(in crate::tui) native_owner: Option<crate::provider::interaction::InteractionOwner>,
    pub(in crate::tui) native_usage_model: Option<String>,
    pub(in crate::tui) native_usage_session: Option<String>,
    pub(in crate::tui) native_accounting_owner:
        Option<crate::provider::interaction::InteractionOwner>,
    pub(in crate::tui) scopes: workspace_scope::State,
    pub(in crate::tui) managed_workspaces: managed_workspaces::State,
    pub(in crate::tui) file_action_target: Option<(crate::file_links::ResolvedFile, PathBuf)>,
    pub(in crate::tui) continuation_target: Option<String>,
    pub(in crate::tui) state_root: PathBuf,
    pub(in crate::tui) cwd: PathBuf,
    pub(in crate::tui) account_names: std::collections::BTreeMap<String, String>,
    pub(in crate::tui) store_warning: Option<String>,
    pub(in crate::tui) account_changes_blocked: bool,
    pub(in crate::tui) account_email: Option<String>,
    pub(in crate::tui) header_email_revealed: bool,
    pub(in crate::tui) header_dropdown: Option<PickerKind>,
    pub(in crate::tui) messages: Vec<ChatLine>,
    pub(in crate::tui) idle_notice: Option<ProviderKind>,
    pub(in crate::tui) handoff_after_cancel: bool,
    pub(in crate::tui) editor: Editor,
    pub(in crate::tui) submitted_prompt: Option<String>,
    pub(in crate::tui) expanded_activity: bool,
    pub(in crate::tui) activity: activity::Activity,
    pub(in crate::tui) palette: Palette,
    pub(in crate::tui) key_sheet: bool,
    pub(in crate::tui) key_sheet_scroll: usize,
    pub(in crate::tui) chatref: chatref::ChatRef,
    pub(in crate::tui) related_files: related_files::State,
    pub(in crate::tui) questions: questions::State,
    pub(in crate::tui) restored_attention: bool,
    pub(in crate::tui) images: images::State,
    pub(in crate::tui) raster: raster::State,
    pub(in crate::tui) history: Vec<String>,
    pub(in crate::tui) hist_pos: Option<usize>,
    pub(in crate::tui) hist_draft: String,
    pub(in crate::tui) parked_draft: Option<String>,
    pub(in crate::tui) fresh_draft: bool,
    pub(in crate::tui) tab_request: Option<tabs::TabAction>,
    pub(in crate::tui) quit_armed: Option<Instant>,
    pub(in crate::tui) busy_send_confirmation: Option<BusySendConfirmation>,
    pub(in crate::tui) pending_steer: Option<PendingSteer>,
    pub(in crate::tui) full_mode_confirmed: bool,
    pub(in crate::tui) input_scroll: usize,
    pub(in crate::tui) input_scroll_anchor: Option<(u64, usize, usize, usize)>,
    pub(in crate::tui) view: TranscriptView,
    pub(in crate::tui) file_jobs: Vec<mpsc::UnboundedReceiver<String>>,
    #[cfg(not(test))]
    pub(in crate::tui) video_launches: std::sync::Arc<std::sync::Mutex<Vec<tempfile::TempDir>>>,
    pub(in crate::tui) workspace: workspace::Workspace,
    #[cfg(test)]
    pub(in crate::tui) last_file_open: Option<crate::file_links::ResolvedFile>,
    pub(in crate::tui) flash: Option<(String, Instant)>,
    pub(in crate::tui) busy: bool,
    pub(in crate::tui) pulse_on: bool,
    pub(in crate::tui) cancel_requested: bool,
    pub(in crate::tui) tick_count: u64,
    model_label_cache: Option<(ProviderKind, String, String, String)>,
    pub(in crate::tui) should_quit: bool,
    pub(in crate::tui) provider: ProviderKind,
    pub(in crate::tui) account: String,
    pub(in crate::tui) home_path: Option<PathBuf>,
    pub(in crate::tui) model: String,
    pub(in crate::tui) effort: Option<String>,
    pub(in crate::tui) fast: bool,
    effort_fallback_notice: Option<(String, String)>,
    pub(in crate::tui) trust: TrustMode,
    pub(in crate::tui) native_session_id: Option<String>,
    pub(in crate::tui) task_id: Option<String>,
    pub(in crate::tui) pending_repair_map: Option<String>,
    pub(in crate::tui) session_chip: Option<String>,
    pub(in crate::tui) session_ui: session_ui::State,
    pub(in crate::tui) native_agents: native_agents::State,
    pub(in crate::tui) footer_left: String,
    pub(in crate::tui) picker: Option<Picker>,
    pub(in crate::tui) settings_view: Option<SettingsView>,
    pub(in crate::tui) inbox_view: Option<inbox_ui::InboxView>,
    pub(in crate::tui) inbox_chat_jump: Option<String>,
    pub(in crate::tui) inbox_live_reply: Option<inbox_ui::LiveReply>,
    pub(in crate::tui) inbox_chat_owned: bool,
    pub(in crate::tui) inbox_live_tabs: Vec<crate::needs_you::Item>,
    pub(in crate::tui) inbox_paused_items: Vec<String>,
    pub(in crate::tui) inbox_open_chats: Vec<String>,
    pub(in crate::tui) inbox_polled: Option<Instant>,
    pub(in crate::tui) inbox_index: crate::inbox::Index,
    pub(in crate::tui) inbox_badge: usize,
    pub(in crate::tui) repair_task: Option<String>,
    pub(in crate::tui) doctor: Option<DoctorUi>,
    pub(in crate::tui) doctor_applier: Box<dyn crate::doctor::FixApplier>,
    pub(in crate::tui) model_refresh: Option<ModelRefresh>,
    pub(in crate::tui) picker_load: Option<PickerLoad>,
    pub(in crate::tui) picker_load_generation: u64,
    pub(in crate::tui) effort_model: Option<String>,
    pub(in crate::tui) token_reads: tokens::State,
    pub(in crate::tui) integrations: integrations::State,
    pub(in crate::tui) artifacts: artifacts::State,
    pub(in crate::tui) landing: Option<landing::Landing>,
    pub(in crate::tui) update_preview: Option<UpdatePreview>,
    pub(in crate::tui) update_details: bool,
    pub(in crate::tui) ready_update_path: Option<PathBuf>,
    pub(in crate::tui) background_update: bool,
    pub(in crate::tui) background_update_checks: bool,
    pub(in crate::tui) install_update_on_launch: bool,
    pub(in crate::tui) restart_when_idle: bool,
    pub(in crate::tui) cancel_handle: Option<Arc<RunningTurn>>,
    pub(in crate::tui) preparing_cancel: Option<Arc<std::sync::atomic::AtomicBool>>,
    pub(in crate::tui) native_sources: Vec<crate::native_memory::Binding>,
    pub(in crate::tui) prior_provider: ProviderKind,
    pub(in crate::tui) prior_account: String,
    pub(in crate::tui) prior_home: Option<String>,
    pub(in crate::tui) need_context_pack: bool,
    pub(in crate::tui) thread: Option<crate::threads::ThreadLog>,
    pub(in crate::tui) thread_meta_done: bool,
    pub(in crate::tui) reference_journal: reference_journal::State,
    pub(in crate::tui) usage_summary: String,
    pub(in crate::tui) usage_credits: String,
    pub(in crate::tui) usage_reset: Option<String>,
    pub(in crate::tui) usage_tone: UsageTone,
    pub(in crate::tui) usage_warning: Option<String>,
    pub(in crate::tui) usage_fetcher: UsageFetcher,
    pub(in crate::tui) usage_block: Option<usize>,
    pub(in crate::tui) stats: Option<crate::sysstats::StatsHandle>,
    pub(in crate::tui) compat_rx: Option<compat_ui::CompatRx>,
    pub(in crate::tui) picker_tones: HashMap<String, UsageTone>,
    pub(in crate::tui) live_cards: Vec<StreamCard>,
    pub(in crate::tui) live_text: String,
    pub(in crate::tui) streamed_text_committed: bool,
    pub(in crate::tui) live_thinking: String,
    pub(in crate::tui) phase: Phase,
    pub(in crate::tui) job: Option<Job>,
    pub(in crate::tui) no_color: bool,
    pub(in crate::tui) turn_started: Option<Instant>,
    pub(in crate::tui) turn_usage: crate::provider::stream_cards::TurnUsage,
    pub(in crate::tui) session_input: u64,
    pub(in crate::tui) session_output: u64,
    pub(in crate::tui) session_cost: f64,
    pub(in crate::tui) idle_ticks: u64,
    pub(in crate::tui) tip_seed: u64,
    pub(in crate::tui) pending_login: Option<PendingLogin>,
    pub(in crate::tui) connect: ConnectFn,
    pub(in crate::tui) cli_missing: fn(ProviderKind) -> bool,
    pub(in crate::tui) reexec_path: Option<PathBuf>,
    pub(in crate::tui) deleg: workers::Panel,
    pub(in crate::tui) worker_panel_open: bool,
    pub(in crate::tui) worker_panel_explicit: Option<bool>,
    pub(in crate::tui) tab_strip: Vec<TabChip>,
    pub(in crate::tui) tab_index: usize,
    pub(in crate::tui) tab_outcome: Option<bool>,
    pub(in crate::tui) tool_started: HashMap<String, Instant>,
    pub(in crate::tui) rename_editor: Option<Editor>,
    pub(in crate::tui) mcp_add_editor: bool,
    pub(in crate::tui) mcp_add_preview: Option<(String, String, Vec<String>)>,
    pub(in crate::tui) mcp_import_entries: Option<Vec<crate::mcp_registry::ImportEntry>>,
    pub(in crate::tui) user_cmds: Vec<crate::user_commands::UserCommand>,
    pub(in crate::tui) queue: queue::Queue,
    pub(in crate::tui) last_sent: Option<String>,
    pub(in crate::tui) keep: persist::Keep,
    pub(in crate::tui) signed_out_confirmation: Option<(String, String)>,
    pub(in crate::tui) signed_out_overrides: HashSet<String>,
    pub(in crate::tui) needs_you: crate::needs_you::Queue,
    pub(in crate::tui) grok_bot_form: Option<GrokBotForm>,
    pub(in crate::tui) fallback_role: Option<String>,
    pub(in crate::tui) role_editing: Option<String>,
    pub(in crate::tui) shared_command: Option<String>,
    pub(in crate::tui) provider_command: Option<String>,
    pub(in crate::tui) provider_commands: Option<palette::SessionCommands>,
}

impl App {
    pub(in crate::tui) fn continuity_home(&self) -> Option<String> {
        self.home_path
            .as_ref()
            .and_then(|home| home.canonicalize().ok())
            .map(|home| home.to_string_lossy().into_owned())
    }
    pub(in crate::tui) fn refresh_store_warning(&mut self) -> bool {
        let warning = crate::store::store_read_error(&self.state_root).map(|error| {
            format!("Account and chat index unavailable: {error}. Original state kept; run concordia doctor.")
        });
        let changed = warning != self.store_warning;
        if changed {
            if let Some(message) = &warning {
                self.push_system(message.clone());
            }
            self.store_warning = warning;
        }
        changed
    }

    pub(in crate::tui) fn refresh_binding(&mut self) {
        self.refresh_store_warning();
        self.account_names = crate::store::load_store(&self.state_root).account_nicknames;
        if let Some(sel) = get_use_selection(&self.state_root) {
            if self.account != sel.account
                || self.provider != sel.provider
                || self
                    .home_path
                    .as_ref()
                    .map(|p| p.to_string_lossy().into_owned())
                    != sel.home_path
            {
                self.session_ui.invalidate();
                self.provider_commands = None;
                self.header_email_revealed = false;
            }
            self.provider = sel.provider;
            self.account = sel.account.clone();
            self.fast = sel.fast && crate::provider::turn_options::supports_fast(sel.provider);
            self.home_path = sel.home_path.as_ref().map(PathBuf::from);
            let stored = sel
                .model
                .as_deref()
                .filter(|m| !m.trim().is_empty())
                .map(str::to_owned);
            let inspected = self
                .home_path
                .as_ref()
                .and_then(|h| inspect_provider(self.provider, h).model)
                .filter(|m| !m.trim().is_empty());
            let catalog =
                crate::models::available_at(&self.state_root, self.provider, &self.account);
            if catalog.is_empty() {
                self.model = stored.or(inspected).unwrap_or_else(|| "?".into());
                self.effort = sel.effort.clone();
                self.effort_fallback_notice = None;
            } else {
                let claude_alias = |candidate: &str| {
                    (sel.provider == ProviderKind::Claude
                        && ["opus", "sonnet", "haiku", "fable"]
                            .contains(&candidate.to_ascii_lowercase().as_str()))
                    .then(|| format!("claude-{}-", candidate.to_ascii_lowercase()))
                };
                let offered = |candidate: &str| {
                    catalog
                        .iter()
                        .find(|entry| {
                            entry.id.eq_ignore_ascii_case(candidate)
                                || entry.display_name.eq_ignore_ascii_case(candidate)
                        })
                        .or_else(|| {
                            let prefix = claude_alias(candidate)?;
                            catalog
                                .iter()
                                .find(|entry| entry.id.to_ascii_lowercase().starts_with(&prefix))
                        })
                        .map(|entry| entry.id.clone())
                };
                self.model = [stored, inspected]
                    .into_iter()
                    .flatten()
                    .find_map(|candidate| offered(&candidate))
                    .unwrap_or_else(|| "?".into());
                let entry = catalog.iter().find(|entry| entry.id == self.model);
                let preferred = sel.effort.clone();
                self.effort = match entry {
                    Some(model) if !model.efforts.is_empty() => {
                        model.effort_for_preference(preferred.as_deref())
                    }
                    _ => None,
                };
                let want_model = (self.model != "?").then(|| self.model.clone());
                if sel.model != want_model {
                    let mut fixed = sel.clone();
                    fixed.model = want_model;
                    fixed.updated_at = now_stamp();
                    let _ = set_use_selection(&self.state_root, fixed);
                }
                if let (Some(wanted), Some(using), Some(model)) =
                    (preferred.as_deref(), self.effort.as_deref(), entry)
                {
                    if wanted != using {
                        let key = (self.model.clone(), wanted.to_owned());
                        if self.effort_fallback_notice.as_ref() != Some(&key) {
                            self.effort_fallback_notice = Some(key);
                            self.flash(format!(
                                "{} has no {wanted} effort; using {using}",
                                model.display_name
                            ));
                        }
                    } else {
                        self.effort_fallback_notice = None;
                    }
                } else {
                    self.effort_fallback_notice = None;
                }
            }
        }
        self.refresh_account_email();
        self.trust = get_settings(&self.state_root).trust;
        self.refresh_usage();
    }

    pub(in crate::tui) fn model_label(&self) -> String {
        if self.model == "?" {
            return "choose model".into();
        }
        if let Some((provider, account, model, label)) = self.model_label_cache.as_ref() {
            if *provider == self.provider && *account == self.account && *model == self.model {
                return label.clone();
            }
        }
        crate::models::find_at(&self.state_root, self.provider, &self.account, &self.model)
            .map(|entry| entry.display_name)
            .unwrap_or_else(|| self.model.clone())
    }

    pub(in crate::tui) fn refresh_model_label(&mut self) {
        let label = if self.model == "?" {
            "choose model".into()
        } else {
            crate::models::find_at(&self.state_root, self.provider, &self.account, &self.model)
                .map(|entry| entry.display_name)
                .unwrap_or_else(|| self.model.clone())
        };
        self.model_label_cache = Some((
            self.provider,
            self.account.clone(),
            self.model.clone(),
            label.clone(),
        ));
    }

    pub(in crate::tui) fn refresh_account_email(&mut self) {
        let email = self
            .home_path
            .as_ref()
            .and_then(|h| inspect_provider(self.provider, h).login)
            .filter(|login| login.contains('@'))
            .map(|email| email.chars().filter(|c| !c.is_control()).collect());
        if self.account_email != email {
            self.header_email_revealed = false;
        }
        self.account_email = email;
    }

    pub(in crate::tui) fn tab_label(&self) -> String {
        let title = self
            .session_ui
            .title
            .as_deref()
            .or_else(|| self.landing.as_ref().map(|_| "Home"))
            .unwrap_or("New chat");
        title
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .filter(|c| !c.is_control())
            .collect()
    }

    pub(in crate::tui) fn tab_status(&self) -> icons::TabStatus {
        if self.questions.waiting() || (self.queue.paused && !self.queue.items.is_empty()) {
            icons::TabStatus::Waiting
        } else if self.busy || self.deleg.d.any_active() {
            icons::TabStatus::Running
        } else {
            match self.tab_outcome {
                Some(true) => icons::TabStatus::Done,
                Some(false) => icons::TabStatus::Failed,
                None => icons::TabStatus::Idle,
            }
        }
    }

    pub(in crate::tui) fn tab_chip(&self) -> TabChip {
        TabChip {
            title: self.tab_label(),
            provider: self.provider,
            status: self.tab_status(),
        }
    }

    pub(in crate::tui) fn window_title(&self) -> String {
        let status = if self.job.as_ref().is_some_and(|j| j.kind == JobKind::Update) {
            Some("Updating".to_owned())
        } else if self.cancel_requested && self.busy {
            Some("Stopping".to_owned())
        } else if worker_input::active(self) || (self.busy && self.questions.waiting()) {
            Some("Needs input".to_owned())
        } else if self.busy {
            Some(match &self.phase {
                Phase::Thinking => "Thinking".into(),
                Phase::Writing => "Writing".into(),
                Phase::Waiting => "Working".into(),
                Phase::Tool(name) => {
                    let name = name.to_ascii_lowercase();
                    if name.contains("patch") || name.contains("edit") || name.contains("write") {
                        "Editing"
                    } else if name.contains("web") {
                        "Searching the web"
                    } else if name.contains("search") || name.contains("find") {
                        "Searching"
                    } else if name.contains("read") {
                        "Reading"
                    } else if name.contains("shell")
                        || name.contains("exec")
                        || name.contains("command")
                    {
                        "Running command"
                    } else {
                        "Working"
                    }
                    .into()
                }
            })
        } else if self.continuation.waiting() {
            Some("Paused".to_owned())
        } else if self.deleg.d.any_active() {
            Some("Workers running".to_owned())
        } else {
            None
        };
        let project = self
            .cwd
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "New chat".into());
        let task = if self.landing.is_some() {
            "Home"
        } else {
            self.session_ui.title.as_deref().unwrap_or(&project)
        };
        let clean = |value: &str, max: usize| -> String {
            value
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .replace(['\u{2014}', '\u{2013}'], "-")
                .chars()
                .filter(|c| !c.is_control())
                .take(max)
                .collect()
        };
        let task = clean(task, 40);
        let task = if task.chars().count() == 40 {
            format!("{}…", task.trim_end())
        } else {
            task
        };
        match status {
            Some(status) => format!("Concordia | {} | {task}", clean(&status, 24)),
            None => format!("Concordia | {task}"),
        }
    }

    pub(in crate::tui) fn run_status_label(&self) -> String {
        if self.cancel_requested {
            return if self.queue.dispatch.is_explicit() {
                "Stopping to send the queued message\u{2026}".into()
            } else {
                "Stopping this turn\u{2026}".into()
            };
        }
        if self.questions.waiting() {
            return format!("{} · waiting for your answer", self.account_label());
        }
        match &self.phase {
            Phase::Waiting if self.live_cards.is_empty() => {
                format!("{} \u{b7} starting the turn", self.account_label())
            }
            Phase::Waiting => "Reviewing the latest tool results".into(),
            Phase::Thinking => "Working through the next step".into(),
            Phase::Writing => "Putting the answer together".into(),
            Phase::Tool(_) => format!("{} · running a tool", self.account_label()),
        }
    }

    pub(in crate::tui) fn palette_entries(&self) -> Vec<palette::Entry> {
        if self.editor.text().starts_with("/open ") {
            return Vec::new();
        }
        if self.palette.dismissed || self.picker.is_some() || self.hist_pos.is_some() {
            return Vec::new();
        }
        let input = self.editor.text();
        let lower = input.to_ascii_lowercase();
        if palette::has_argument_menu(&input) {
            let accounts = if lower.starts_with("/use") {
                accounts_with_auth(&self.state_root)
                    .into_iter()
                    .map(|a| (a.account.clone(), a.label))
                    .collect()
            } else {
                Vec::new()
            };
            let models = if lower.starts_with("/model") {
                self.home_path
                    .as_deref()
                    .map(|h| {
                        crate::models::ids_at(&self.state_root, self.provider, &self.account, h)
                    })
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            return palette::matching_arguments(&input, &accounts, &models);
        }
        palette::matching_for_session(
            &input,
            &self.user_cmds,
            Some(self.provider),
            self.available_provider_commands(),
        )
    }

    pub(in crate::tui) fn available_provider_commands(
        &self,
    ) -> Option<&[crate::provider::AvailableCommand]> {
        self.provider_commands
            .as_ref()
            .filter(|catalog| {
                catalog.owner.provider == self.provider
                    && catalog.owner.account == self.account
                    && catalog.home_path == self.home_path
                    && catalog.cwd == self.cwd
                    && catalog.owner.conversation_id == self.deleg.d.conversation_id()
                    && self.native_session_id.as_deref() == Some(catalog.session_id.as_str())
            })
            .map(|catalog| catalog.commands.as_slice())
    }

    fn expand_user_command(&self, line: &str) -> Result<Option<String>, String> {
        let name = line.split_whitespace().next().unwrap_or_default();
        if self.available_provider_commands().is_some_and(|commands| {
            commands
                .iter()
                .any(|command| command.name.eq_ignore_ascii_case(name))
        }) {
            return Ok(None);
        }
        crate::user_commands::expand(&self.user_cmds, line)
    }

    pub(in crate::tui) fn complete_palette(&mut self, entry: palette::Entry) {
        if entry.disabled {
            self.flash("provider command unavailable: Concordia uses the provider's print/exec mode; type it to send it as a provider prompt");
            return;
        }
        let complete_branch = self.editor.text().eq_ignore_ascii_case(&entry.command)
            && palette::is_branch(&entry.command);
        self.editor.set_text(&if complete_branch {
            format!("{} ", entry.command)
        } else {
            entry.command
        });
        self.palette.reset();
    }

    pub(in crate::tui) fn tab_complete_slash(&mut self) {
        let entries = self.palette_entries();
        if let Some(e) = entries.get(self.palette.selected.min(entries.len().saturating_sub(1))) {
            let e = e.clone();
            self.complete_palette(e);
        }
    }

    pub(in crate::tui) fn remember_prompt(&mut self, line: &str) {
        self.hist_pos = None;
        self.push_history(line);
    }

    pub(in crate::tui) fn history_prev(&mut self) {
        if self.hist_pos.is_none() && self.fresh_draft {
            let draft = self
                .parked_draft
                .replace(self.composer_value())
                .unwrap_or_default();
            self.restore_composer(&draft);
            self.fresh_draft = false;
            return;
        }
        if self.history.is_empty() {
            return;
        }
        let pos = match self.hist_pos {
            None => {
                self.hist_draft = self.composer_value();
                self.history.len() - 1
            }
            Some(0) => 0,
            Some(i) => i - 1,
        };
        self.hist_pos = Some(pos);
        self.restore_composer(&self.history[pos].clone());
    }

    pub(in crate::tui) fn history_next(&mut self) {
        let Some(i) = self.hist_pos else {
            if !self.fresh_draft
                && (!self.editor.text().is_empty()
                    || self.parked_draft.as_ref().is_some_and(|s| !s.is_empty()))
            {
                let next = self
                    .parked_draft
                    .replace(self.composer_value())
                    .unwrap_or_default();
                self.restore_composer(&next);
                self.fresh_draft = true;
                self.flash("Fresh prompt; Up on the first row returns to your draft");
            }
            return;
        };
        if i + 1 < self.history.len() {
            self.hist_pos = Some(i + 1);
            self.restore_composer(&self.history[i + 1].clone());
        } else {
            self.hist_pos = None;
            let draft = std::mem::take(&mut self.hist_draft);
            self.restore_composer(&draft);
        }
    }

    pub(in crate::tui) fn paste_clipboard(&mut self) {
        if !cfg!(test)
            && clipboard::has_attachment()
            && self.picker.is_none()
            && self.workspace.focused.is_none()
            && !self.questions.focused
            && self.activity.detail.is_none()
            && !worker_input::active(self)
        {
            self.start_image_import(None, true);
            return;
        }
        match clipboard::get_text() {
            Ok(t) if !t.is_empty() => self.paste_text(&t),
            Ok(_) => {}
            Err(e) => self.flash(format!("paste failed — {e}")),
        }
    }

    pub(in crate::tui) fn copy(&mut self, fall_back_to_reply: bool) -> bool {
        let text = self.selected_text().or_else(|| {
            fall_back_to_reply
                .then(|| self.last_assistant_text())
                .flatten()
        });
        match text {
            Some(t) => self.write_clipboard(&t),
            None => {
                self.flash("nothing to copy — drag to select, or /copy for the last reply");
                false
            }
        }
    }

    pub(in crate::tui) fn push_system(&mut self, text: impl Into<String>) {
        let mut text = text.into();
        if text.len() > crate::provider::turn::VISIBLE_TEXT_MAX {
            let full = std::mem::take(&mut text);
            crate::provider::turn::append_visible_text(&mut text, &full);
        }
        if self
            .messages
            .last()
            .is_some_and(|m| m.role == MsgRole::System && m.text.trim() == text.trim())
        {
            return;
        }
        self.messages.push(ChatLine {
            role: MsgRole::System,
            text,
            card: None,
            meta: None,
        });
    }

    pub(in crate::tui) fn clear_idle_notice(&mut self) {
        if self.idle_notice.take().is_some() {
            if let Some(index) = self.messages.iter().position(|line| {
                line.meta
                    .as_ref()
                    .is_some_and(|(_, label)| label == "__concordia_idle_notice__")
            }) {
                self.messages[index] = ChatLine {
                    role: MsgRole::System,
                    text: String::new(),
                    card: None,
                    meta: None,
                };
            }
        }
    }

    pub(in crate::tui) fn idle_handoff(&mut self) {
        let has_other = accounts_with_auth(&self.state_root)
            .iter()
            .any(|a| a.account != self.account && a.home_path.is_some());
        if !has_other {
            self.push_system("hand off disabled: no other signed-in account");
            return;
        }
        let Some(prompt) = self
            .submitted_prompt
            .clone()
            .or_else(|| self.last_sent.clone())
        else {
            self.push_system("hand off unavailable: the original request is not available");
            return;
        };
        self.continuation.prepare_manual_handoff(prompt);
        self.handoff_after_cancel = true;
        self.request_cancel();
    }

    pub(in crate::tui) fn open_idle_picker(&mut self) {
        let has_other = accounts_with_auth(&self.state_root)
            .iter()
            .any(|a| a.account != self.account && a.home_path.is_some());
        self.show_picker(
            PickerKind::Idle,
            "turn is quiet".into(),
            vec![
                PickerRow {
                    id: "idle:wait".into(),
                    label: "keep waiting".into(),
                    detail: "leave the notice and continue waiting".into(),
                },
                PickerRow {
                    id: "idle:cancel".into(),
                    label: "cancel".into(),
                    detail: "stop this turn".into(),
                },
                PickerRow {
                    id: "idle:handoff".into(),
                    label: "hand off".into(),
                    detail: if has_other {
                        "choose another account".into()
                    } else {
                        "disabled: no other signed-in account".into()
                    },
                },
            ],
            false,
        );
    }

    pub(in crate::tui) fn needs_you_session(&self) -> String {
        self.questions
            .native_session_id()
            .or_else(|| self.native_session_id.clone())
            .or_else(|| self.task_id.clone())
            .unwrap_or_else(|| "chat".into())
    }

    pub(in crate::tui) fn sync_needs_you(&mut self) {
        use crate::needs_you::{Item, ItemKind};
        use sha2::{Digest, Sha256};
        self.questions.refresh_native();
        self.deleg.d.refresh_native_inputs();
        let previous: std::collections::HashMap<_, _> = self
            .needs_you
            .items()
            .map(|item| {
                (
                    item.id.clone(),
                    (item.created, item.source == "conversation"),
                )
            })
            .collect();
        for (id, (_, conversation)) in &previous {
            if *conversation {
                self.needs_you.remove(id);
                crate::needs_you::withdraw(id);
            }
        }
        let created = |id: &str| {
            previous
                .get(id)
                .map_or_else(std::time::Instant::now, |(at, _)| *at)
        };
        let session = self.needs_you_session();
        let project = self.cwd.file_name().map_or_else(
            || "project".into(),
            |name| name.to_string_lossy().into_owned(),
        );
        let chat = self
            .session_ui
            .title
            .clone()
            .unwrap_or_else(|| "New chat".into());
        let turn_identity = self
            .submitted_prompt
            .as_deref()
            .or_else(|| self.continuation.prompt_text())
            .or_else(|| {
                self.messages
                    .iter()
                    .rev()
                    .find(|message| message.role == MsgRole::User)
                    .map(|message| message.text.as_str())
            })
            .map(|prompt| format!("turn:{:x}", Sha256::digest(prompt.as_bytes())))
            .unwrap_or_else(|| format!("turn:{}", self.continuation.run_id()));
        let approval = self.questions.native_approval_waiting();
        let decision_id = |key: &str, suffix: &str| {
            let conversation = self.deleg.d.conversation_id();
            let binding = Sha256::digest(format!("{conversation}\0{key}").as_bytes());
            format!("{session}:request:{binding:x}:{suffix}:{turn_identity}:{suffix}")
        };
        let current = [
            (
                "question",
                self.questions.waiting() && !approval,
                ItemKind::Question,
                "answer provider question",
            ),
            (
                "approval",
                approval,
                ItemKind::Approval,
                "answer permission request",
            ),
            (
                "paused-queue",
                self.queue.paused && !self.queue.items.is_empty(),
                ItemKind::PausedQueue,
                "resume paused prompt queue",
            ),
            (
                "interrupted",
                self.continuation.waiting()
                    && self.restored_attention
                    && self
                        .messages
                        .iter()
                        .rev()
                        .find(|message| !matches!(message.role, MsgRole::System | MsgRole::Meta))
                        .is_some_and(|message| message.role == MsgRole::User),
                ItemKind::InterruptedRequest,
                "review interrupted request",
            ),
            (
                "idle",
                self.idle_notice.is_some(),
                ItemKind::IdleNotice,
                "turn is quiet",
            ),
            (
                "signed-out",
                self.signed_out_confirmation.is_some(),
                ItemKind::SignedOut,
                "confirm signed-out account",
            ),
        ];
        for (suffix, present, kind, title) in current {
            for id in self
                .needs_you
                .remove_prefix(&format!("{session}:{suffix}:"))
            {
                crate::needs_you::withdraw(&id);
            }
            let legacy_id = format!("{session}:{suffix}");
            self.needs_you.remove(&legacy_id);
            crate::needs_you::withdraw(&legacy_id);
            let identity = match suffix {
                "question" => format!("{turn_identity}:question"),
                "approval" => format!("{turn_identity}:approval"),
                "paused-queue" => format!(
                    "queue:{:x}",
                    Sha256::digest(self.queue.items.join("\0").as_bytes())
                ),
                "interrupted" => format!("{turn_identity}:question"),
                "signed-out" => self
                    .signed_out_confirmation
                    .as_ref()
                    .map(|value| format!("signed-out:{value:?}"))
                    .unwrap_or_else(|| suffix.into()),
                _ => suffix.into(),
            };
            if present {
                let attention = matches!(kind, ItemKind::Question | ItemKind::Approval)
                    .then(|| {
                        self.questions.attention(
                            self.messages
                                .iter()
                                .rev()
                                .take_while(|message| message.role != MsgRole::User)
                                .filter_map(|message| message.card.as_ref()),
                        )
                    })
                    .flatten();
                let id = match &attention {
                    Some((request_id, _, _)) => decision_id(request_id, suffix),
                    None => format!("{session}:{suffix}:{identity}"),
                };
                let item = Item {
                    id: id.clone(),
                    session_id: session.clone(),
                    title: title.into(),
                    kind,
                    project: project.clone(),
                    chat: chat.clone(),
                    agent: self.provider.as_str().into(),
                    request: attention
                        .as_ref()
                        .map_or_else(|| suffix.into(), |(_, prompt, _)| prompt.clone()),
                    context: if matches!(suffix, "question" | "approval") {
                        self.questions
                            .origin_session_id()
                            .map_or_else(String::new, |id| format!("Full session ID: {id}"))
                    } else {
                        String::new()
                    },
                    decision: attention.map(|(_, _, decision)| decision),
                    source: "conversation".into(),
                    created: created(&id),
                };
                crate::needs_you::publish(item.clone());
                self.needs_you.add(item);
            }
        }
        for (key, kind, request, decision) in self.questions.queued_attention() {
            let (suffix, title) = if kind == ItemKind::Approval {
                ("approval", "queued provider approval")
            } else {
                ("question", "queued provider question")
            };
            let id = decision_id(&key, suffix);
            self.needs_you.add(Item {
                created: created(&id),
                id,
                session_id: session.clone(),
                title: title.into(),
                kind,
                project: project.clone(),
                chat: chat.clone(),
                agent: self.provider.as_str().into(),
                request,
                context: String::new(),
                decision: Some(decision),
                source: "conversation".into(),
            });
        }
        self.needs_you.remove_kind(ItemKind::WorkerResult);
        for id in self.needs_you.remove_prefix("worker-native:") {
            crate::needs_you::withdraw(&id);
        }
        for job in &self.deleg.d.jobs {
            let id = format!("worker:{}", job.id);
            if job.state == crate::delegate::WorkerState::Done && !job.collected {
                self.needs_you.add(Item {
                    created: created(&id),
                    id,
                    session_id: job.session_id.clone().unwrap_or_else(|| job.id.to_string()),
                    title: format!("worker {} finished", job.id),
                    kind: ItemKind::WorkerResult,
                    project: project.clone(),
                    chat: chat.clone(),
                    agent: format!("worker #{}", job.id),
                    request: "result".into(),
                    context: job.snippet.clone(),
                    decision: None,
                    source: "worker conversation".into(),
                });
            } else {
                self.needs_you.remove(&id);
            }
            for request in job.native_inputs() {
                let id =
                    worker_input::attention_id(self.deleg.d.conversation_id(), job.id, &request);
                let approval = matches!(
                    request.kind(),
                    crate::provider::interaction::NativeInteraction::Permission { .. }
                        | crate::provider::interaction::NativeInteraction::CodexPermission { .. }
                        | crate::provider::interaction::NativeInteraction::PlanApproval { .. }
                );
                let item = Item {
                    id: id.clone(),
                    session_id: request.envelope().native_session_id.clone(),
                    title: if approval {
                        "worker approval"
                    } else {
                        "worker question"
                    }
                    .into(),
                    kind: if approval {
                        ItemKind::Approval
                    } else {
                        ItemKind::Question
                    },
                    project: project.clone(),
                    chat: chat.clone(),
                    agent: format!("worker #{}", job.id),
                    request: questions::native_questions(&request)
                        .iter()
                        .map(|(prompt, options)| questions::describe_question(prompt, options))
                        .collect::<Vec<_>>()
                        .join("\n\n"),
                    context: format!("Full session ID: {}", request.envelope().native_session_id),
                    decision: Some(questions::native_decision(
                        &request,
                        approval,
                        job.cards.iter().rev(),
                    )),
                    source: "worker conversation".into(),
                    created: created(&id),
                };
                crate::needs_you::publish(item.clone());
                self.needs_you.add(item);
            }
        }
    }

    pub(in crate::tui) fn focus_needs_you_item(&mut self, item_id: &str) {
        self.sync_needs_you();
        let Some(item) = self
            .needs_you
            .items()
            .find(|item| item.id == item_id)
            .cloned()
        else {
            return;
        };
        if item
            .decision
            .as_ref()
            .is_some_and(|decision| decision.queued)
        {
            self.flash("Answer the earlier request in this chat first.");
            return;
        }
        landing::close(self);
        self.activity.detail = None;
        match item.kind {
            crate::needs_you::ItemKind::Question | crate::needs_you::ItemKind::Approval => {
                if let Some((job, request)) = worker_input::for_attention(self, &item.id) {
                    worker_input::open_request(self, job, request);
                } else {
                    self.queue.focused = false;
                    self.questions.focused = true;
                }
            }
            crate::needs_you::ItemKind::PausedQueue
            | crate::needs_you::ItemKind::InterruptedRequest => {
                self.queue.focused = true;
                self.questions.focused = false;
            }
            crate::needs_you::ItemKind::WorkerResult => {
                if let Some(id) = item
                    .id
                    .strip_prefix("worker:")
                    .and_then(|id| id.parse().ok())
                {
                    self.inspect_worker(id);
                }
            }
            crate::needs_you::ItemKind::IdleNotice => self.open_idle_picker(),
            crate::needs_you::ItemKind::SignedOut => self.open_use_picker(),
        }
    }

    pub(in crate::tui) fn idle_provider_name(provider: ProviderKind) -> &'static str {
        match provider {
            ProviderKind::Codex => "Codex",
            ProviderKind::Claude => "Claude Code",
            ProviderKind::GrokBuild => "Grok Build",
            ProviderKind::Opencode => "opencode",
        }
    }

    pub(in crate::tui) fn poll_model_refresh(&mut self) -> bool {
        let Some(refresh) = self.model_refresh.as_ref() else {
            return false;
        };
        let result = match refresh.rx.try_recv() {
            Ok(result) => result,
            Err(std_mpsc::TryRecvError::Empty) => return false,
            Err(std_mpsc::TryRecvError::Disconnected) => {
                Err("native metadata worker stopped without a result".into())
            }
        };
        let provider = refresh.provider;
        let account = refresh.account.clone();
        self.model_refresh = None;
        if self.provider != provider || self.account != account {
            return false;
        }
        let models = match result {
            Ok(result)
                if self
                    .home_path
                    .as_ref()
                    .and_then(|home| home.canonicalize().ok())
                    .as_ref()
                    == Some(&result.home)
                    && get_account(&self.state_root, &account)
                        .and_then(|account| account.home_path)
                        .and_then(|home| home.canonicalize().ok())
                        .as_ref()
                        == Some(&result.home) =>
            {
                result.models
            }
            Ok(_) => {
                if let Some(picker) = self
                    .picker
                    .as_mut()
                    .filter(|picker| picker.kind == PickerKind::Model)
                {
                    picker.title = "model · refresh withheld; previous observations".into();
                }
                self.footer_left = "model account changed; reopen the model picker".into();
                self.push_system(
                    "Model refresh withheld: account/home changed; previous observations retained",
                );
                return true;
            }
            Err(error) => {
                if let Some(picker) = self
                    .picker
                    .as_mut()
                    .filter(|picker| picker.kind == PickerKind::Model)
                {
                    picker.rows = vec![PickerRow {
                        id: "model:unavailable".into(),
                        label: "No models to show".into(),
                        detail: "R tries again".into(),
                    }];
                    picker.state.select(None);
                    picker.title = "model · refresh unavailable".into();
                }
                self.push_system(format!(
                    "Model refresh unavailable: {error}. No provider model choices are available."
                ));
                self.footer_left = "Model refresh failed · R retry · Esc close".into();
                return true;
            }
        };
        let Some(picker) = self.picker.as_mut().filter(|p| p.kind == PickerKind::Model) else {
            return false;
        };
        let filter = picker.filter.clone();
        let selected = picker.state.selected().unwrap_or(0);
        let role_chosen = self.role_editing.as_ref().and_then(|role| {
            crate::store::get_settings(&self.state_root)
                .roles
                .get(role)
                .and_then(|role| role.model.clone())
        });
        let chosen = role_chosen
            .as_deref()
            .or_else(|| Some(self.model.trim()).filter(|m| !m.is_empty() && *m != "?"));
        picker.rows = model_picker_rows(models, chosen);
        picker.title = if provider == ProviderKind::Codex {
            "model · native cache read"
        } else {
            "model · native list refreshed"
        }
        .into();
        picker.filter = filter;
        picker.state.select(Some(selected));
        picker.select_clamp();
        self.footer_left = "↑↓ move · Enter select · R refresh · type to filter · Esc close".into();
        true
    }

    pub(in crate::tui) fn update_running(&self) -> bool {
        self.job.as_ref().is_some_and(|j| j.kind == JobKind::Update)
    }

    pub(in crate::tui) fn update_blocked_by_work(&self) -> bool {
        self.busy
            || self.deleg.d.any_active()
            || self.deleg.has_pending_prompt()
            || self.workspace.has_unsaved()
    }

    pub(in crate::tui) fn start_job(&mut self, kind: JobKind) {
        if self.job.is_some() {
            self.push_system("an update is already running · Esc cancels it");
            return;
        }
        if kind == JobKind::Update && !self.background_update && self.update_blocked_by_work() {
            self.push_system("Cannot update while work or unsaved file edits remain. Finish or cancel chat/workers and save or close edited files, then press Enter again. The update has not been queued.");
            return;
        }
        crate::logging::info(&format!("job-start {kind:?}"));
        self.update_details = false;
        self.job = Some(match kind {
            JobKind::Update => start_update(self.cwd.clone()),
            JobKind::Check => start_check(self.cwd.clone()),
        });
    }

    pub(in crate::tui) fn start_background_update(&mut self) {
        self.background_update = true;
        self.start_job(JobKind::Update);
    }

    pub(in crate::tui) fn restart_blocked_by_work(&self) -> bool {
        self.busy
            || self.deleg.d.any_active()
            || self.deleg.has_pending_prompt()
            || self.questions.waiting()
            || self.workspace.has_unsaved()
    }

    pub(in crate::tui) fn queue_update_restart(&mut self, path: PathBuf) {
        if self.ready_update_path.as_ref() == Some(&path) {
            return;
        }
        self.ready_update_path = Some(path);
        self.restart_when_idle = true;
        if self.restart_blocked_by_work() {
            self.push_system("Update installed; it will load when the current work finishes.");
        }
    }

    pub(in crate::tui) fn open_update_preview(&mut self) {
        self.update_preview = None;
        self.show_picker(PickerKind::Update, "update".into(), Vec::new(), false);
        self.start_job(JobKind::Check);
    }

    pub(in crate::tui) fn poll_job(&mut self) -> bool {
        let Some(result) = self.job.as_ref().and_then(Job::poll) else {
            return false;
        };
        let cancelled = self.job.as_ref().is_some_and(Job::is_cancelled);
        let snapshot = self.job.as_ref().map(Job::snapshot).unwrap_or_default();
        let showing_update = self
            .picker
            .as_ref()
            .is_some_and(|picker| picker.kind == PickerKind::Update);
        for diagnostic in &snapshot.diagnostics {
            crate::logging::warn(&format!(
                "update {}: {}\n{}",
                diagnostic.severity, diagnostic.message, diagnostic.detail
            ));
        }
        self.job = None;
        if matches!(result, JobResult::Update(_)) {
            self.close_update_screen();
        }
        match result {
            JobResult::Update(Ok(UpdateOutcome::Installed(result))) if self.background_update => {
                self.background_update = false;
                self.queue_update_restart(result.install_path);
            }
            JobResult::Update(Ok(UpdateOutcome::Installed(result))) => {
                crate::logging::info(&format!(
                    "update-installed {}",
                    result.install_path.display()
                ));
                let summary = if result.summary.is_empty() {
                    "Concordia update installed".into()
                } else {
                    result.summary
                };
                self.push_system(format!(
                    "{summary} · restarting{}",
                    if snapshot.warning_count > 0 {
                        format!(
                            " · {} build warnings recorded in concordia.log",
                            snapshot.warning_count
                        )
                    } else {
                        String::new()
                    }
                ));
                if self.restart_blocked_by_work() {
                    self.queue_update_restart(result.install_path);
                } else {
                    self.reexec_path = Some(result.install_path);
                    self.should_quit = true;
                }
            }
            JobResult::Update(Ok(UpdateOutcome::UpToDate(msg))) => {
                self.background_update = false;
                self.push_system(msg);
            }
            JobResult::Update(Err(e)) if cancelled || e.to_string() == "cancelled" => {
                self.background_update = false;
                crate::logging::info("update-cancelled");
                self.push_system("update cancelled");
            }
            JobResult::Update(Err(e)) => {
                self.background_update = false;
                crate::logging::error(&format!("update-failed {e:#}"));
                self.push_system(format!("update failed · {e:#}"));
                if showing_update {
                    self.show_picker(PickerKind::Update, "update".into(), Vec::new(), false);
                    self.update_preview = Some(update_ui::failed(&snapshot, &format!("{e:#}")));
                    self.footer_left = "Esc returns to your chat".into();
                }
            }
            JobResult::Check(Ok(preview)) => {
                if preview.install_available
                    && self.background_update_checks
                    && !self
                        .picker
                        .as_ref()
                        .is_some_and(|picker| picker.kind == PickerKind::Update)
                {
                    if self.install_update_on_launch {
                        self.push_system(
                            "A Concordia update is available. It will install on the next launch.",
                        );
                    } else {
                        self.push_system("A Concordia update is available. Preparing it in the background; actions will appear when it is ready.");
                        self.start_background_update();
                    }
                }
                if showing_update {
                    self.footer_left = if preview.install_available {
                        "Enter installs \u{b7} \u{2191}\u{2193} scroll \u{b7} Esc close"
                    } else {
                        "\u{2191}\u{2193} scroll \u{b7} Esc close"
                    }
                    .into();
                }
                self.update_preview = Some(preview);
            }
            JobResult::Check(Err(e)) => {
                let message = format!("update check failed · {e:#}");
                crate::logging::error(&format!("update-check-failed {e:#}"));
                self.update_preview = Some(UpdatePreview {
                    history: Vec::new(),
                    history_expanded: false,
                    lines: vec![crate::update::PreviewLine::Text(message)],
                    install_available: false,
                    release_url: None,
                });
                if self
                    .picker
                    .as_ref()
                    .is_some_and(|p| p.kind == PickerKind::Update)
                {
                    self.footer_left = "Esc close".into();
                }
            }
        }
        true
    }

    pub(in crate::tui) fn submit_input(&mut self, turn_tx: &mpsc::UnboundedSender<String>) {
        if self.pending_steer.is_some() {
            self.flash("Waiting for Codex to confirm steering; your draft is kept");
            return;
        }
        if self.images.importing() {
            self.flash("Wait for the attachment to finish importing");
            return;
        }
        let original_prompt = self.composer_value();
        let mut line = self.editor.text();
        if line.trim_start().starts_with('/') && !line.contains('\n') {
            line = line.trim().to_owned();
        }
        if line.trim().is_empty() && self.images.count() > 0 {
            line = self.images.default_prompt().into();
        }
        if line.trim().is_empty() {
            return;
        }
        let provider_passthrough = crate::commands::is_provider_passthrough(&line);
        let user_prompt = match self.expand_user_command(&line) {
            Ok(prompt) => prompt,
            Err(error) => {
                self.flash(error);
                return;
            }
        };
        if self.session_ui.loading() && (!line.starts_with('/') || user_prompt.is_some()) {
            self.flash("recent messages are loading; your draft is kept");
            return;
        }
        if self.can_steer_draft() {
            let confirmed = self.busy_send_confirmation.take().is_some_and(|armed| {
                armed.prompt == original_prompt
                    && armed.conversation == self.deleg.d.conversation_id()
                    && armed.turn_started == self.turn_started
                    && armed.armed.elapsed() <= Duration::from_secs(5)
            });
            if !confirmed {
                self.busy_send_confirmation = Some(BusySendConfirmation {
                    prompt: original_prompt,
                    conversation: self.deleg.d.conversation_id().to_owned(),
                    turn_started: self.turn_started,
                    armed: Instant::now(),
                });
                self.flash("Enter again steers this turn; Tab queues the message");
                return;
            }
            match self.cancel_handle.as_ref().unwrap().steer(line) {
                Ok(response) => {
                    self.pending_steer = Some(PendingSteer {
                        prompt: original_prompt,
                        conversation: self.deleg.d.conversation_id().to_owned(),
                        response,
                    })
                }
                Err(error) => self.flash(format!("{error}; your draft is kept")),
            }
            return;
        }
        if self.busy
            && (!line.starts_with('/') || user_prompt.is_some())
            && !provider_passthrough
            && !line.starts_with("/use")
        {
            let queued = crate::attachments::Message {
                text: line,
                attachments: std::mem::take(&mut self.images.draft),
                invalid: None,
            }
            .encode();
            self.editor.clear();
            self.clear_selections();
            self.queue.items.push(queued);
            self.queue_changed();
            self.flash(
                "Queued while the active turn runs; Up focuses it for edit or Del removes it.",
            );
            return;
        }
        if self.busy && provider_passthrough {
            let confirmed = self.busy_send_confirmation.take().is_some_and(|armed| {
                armed.prompt == original_prompt
                    && armed.conversation == self.deleg.d.conversation_id()
                    && armed.turn_started == self.turn_started
                    && armed.armed.elapsed() <= Duration::from_secs(5)
            });
            if !confirmed {
                self.busy_send_confirmation = Some(BusySendConfirmation {
                    prompt: original_prompt,
                    conversation: self.deleg.d.conversation_id().to_owned(),
                    turn_started: self.turn_started,
                    armed: Instant::now(),
                });
                self.flash("Enter again to interrupt and send this message; Tab queues it.");
                return;
            }
            if line.starts_with('/') {
                self.editor.clear();
                self.clear_selections();
                self.persist_draft_now();
            }
            if self.queue.dispatch.is_explicit() {
                self.flash("Stopping the active turn before sending the pending message…");
                return;
            }
            let index = self.queue.items.len();
            let mut followup = crate::attachments::Message::decode(&original_prompt);
            followup.text = line;
            self.queue.items.push(followup.encode());
            let notice = self.force_queued(index);
            if self.queue.dispatch.is_explicit() {
                self.editor.clear();
                self.images.draft.clear();
                self.clear_selections();
                self.persist_draft_now();
            } else {
                self.queue.items.remove(index);
            }
            self.flash(notice);
            return;
        }
        self.busy_send_confirmation = None;
        if !self.busy {
            self.cancel_requested = false;
        }
        if self.job.as_ref().is_some_and(|j| j.kind == JobKind::Update)
            && !self.background_update
            && !line.starts_with('/')
        {
            self.push_system("an update is in progress · Esc cancels it, or wait for it to finish");
            return;
        }
        if !self.busy
            && (!line.starts_with('/') || user_prompt.is_some() || provider_passthrough)
            && self.reference_journal.backlogged()
        {
            self.flash("Finishing history references; your draft is kept.");
            return;
        }
        let dispatch = if line.starts_with('/') && user_prompt.is_none() {
            line.clone()
        } else {
            crate::attachments::Message {
                text: line.clone(),
                attachments: std::mem::take(&mut self.images.draft),
                invalid: None,
            }
            .encode()
        };
        self.remember_prompt(&dispatch);
        self.editor.clear();
        self.clear_selections();
        let was_busy = self.busy;
        if line != "/config" && !line.starts_with("/config ") {
            landing::close(self);
        }
        self.run_line(dispatch, turn_tx);
        self.persist_draft_now();
        if !was_busy && self.busy && self.submitted_prompt.is_some() {
            self.submitted_prompt = Some(original_prompt);
        }
    }

    pub(in crate::tui) fn run_line(
        &mut self,
        line: String,
        turn_tx: &mpsc::UnboundedSender<String>,
    ) {
        let original_line = line;
        let incoming = crate::attachments::Message::decode(&original_line);
        if let Err(error) = incoming.validate() {
            self.restore_composer(&original_line);
            self.persist_draft_now();
            self.flash(error);
            return;
        }
        if incoming.text.starts_with('/') && !incoming.attachments.is_empty() {
            self.restore_composer(&original_line);
            self.persist_draft_now();
            self.flash("Keep attachments with a message; commands leave the draft intact");
            return;
        }
        if incoming.has_pdfs() && self.provider != ProviderKind::Claude {
            self.restore_composer(&original_line);
            self.persist_draft_now();
            self.flash("Native PDF attachments require Claude; select Claude before sending. The draft is retained");
            return;
        }
        let line = incoming.text.clone();
        if let Some(arg) = line
            .strip_prefix("/attach")
            .filter(|arg| arg.is_empty() || arg.starts_with(' '))
        {
            self.image_command(arg);
            return;
        }
        if self.session_ui.loading() && !line.starts_with('/') {
            self.flash("recent messages are loading; wait before sending");
            if self.editor.text().is_empty() {
                self.editor.set_text(&line);
            }
            return;
        }
        self.view.follow_tail();
        let mut send = line.clone();
        match self.expand_user_command(&line) {
            Ok(Some(prompt)) => send = prompt,
            Ok(None) => {
                if self.handle_slash(&line) {
                    self.flush_delegate_prompt(turn_tx);
                    return;
                }
            }
            Err(error) => {
                self.restore_composer(&original_line);
                self.persist_draft_now();
                self.flash(error);
                return;
            }
        }
        if self.account.is_empty() {
            self.restore_composer(&original_line);
            self.persist_draft_now();
            self.flash("No account selected. Use /use to connect an account; your draft is kept.");
            return;
        }
        if let Some(error) = self.chat_ownership_error.clone() {
            self.restore_composer(&original_line);
            self.persist_draft_now();
            self.flash(format!("Cannot send: {error}"));
            return;
        }
        let selected_account = get_use_selection(&self.state_root).is_some_and(|selection| {
            selection.provider == self.provider && selection.account == self.account
        });
        let signed_out_key = format!("{}:{}", self.provider.as_str(), self.account);
        if !line.starts_with('/')
            && selected_account
            && self
                .home_path
                .as_ref()
                .is_some_and(|home| !is_logged_in(self.provider, home))
            && !self.signed_out_overrides.contains(&signed_out_key)
        {
            let confirmed = self
                .signed_out_confirmation
                .as_ref()
                .is_some_and(|(key, prompt)| key == &signed_out_key && prompt == &original_line);
            if !confirmed {
                self.signed_out_confirmation = Some((signed_out_key, original_line.clone()));
                self.push_system(format!(
                    "{} looks signed out. Use /use to sign in, or press Enter again to send anyway.",
                    self.account_label()
                ));
                self.restore_composer(&original_line);
                self.persist_draft_now();
                return;
            }
            self.signed_out_confirmation = None;
            self.signed_out_overrides.insert(signed_out_key);
        } else if !line.starts_with('/') {
            self.signed_out_confirmation = None;
        }
        let handoff = self.continuation.dispatch_request().is_some();
        let request = self
            .continuation
            .dispatch_request()
            .unwrap_or(&original_line)
            .to_owned();
        self.submitted_prompt = Some(request.clone());
        self.continuation
            .begin(&self.account, &self.model, &original_line);
        if let Err(error) = self.bind_main_scope() {
            self.push_system(format!(
                "workspace scope not approved: {error}; request kept"
            ));
            self.restore_composer(&request);
            self.submitted_prompt = None;
            return;
        }
        self.last_sent = Some(request.clone());
        self.ensure_session_title(&line);
        if !line.starts_with('/') && self.task_id.is_none() {
            self.task_id = Some(uuid::Uuid::new_v4().to_string());
        }
        if !self.save_turn_checkpoint(false) {
            self.restore_composer(&request);
            self.submitted_prompt = None;
            self.persist_draft_now();
            return;
        }
        if !handoff {
            self.push_user(incoming.display());
        }
        self.turn_started = Some(Instant::now());
        self.phase = Phase::Waiting;
        self.live_thinking.clear();
        self.busy = true;
        self.pulse_on = true;
        let _ = turn_tx.send(
            crate::attachments::Message {
                text: send,
                attachments: incoming.attachments,
                invalid: None,
            }
            .encode(),
        );
    }

    pub(in crate::tui) fn request_cancel(&mut self) {
        if self.editor.text().starts_with('/') {
            self.busy_send_confirmation = None;
            self.editor.clear();
            self.clear_selections();
            self.persist_draft_now();
        }
        self.questions.cancel_native();
        self.native_owner = None;
        if self.cancel_requested {
            return;
        }
        self.cancel_requested |= self.submitted_prompt.is_some();
        self.submitted_prompt = None;
        self.pause_queue();
        if let Some(cancel) = &self.preparing_cancel {
            cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        if let Some(h) = &self.cancel_handle {
            h.cancel();
            self.push_system("cancelling…");
        } else if self.cancel_requested {
            self.push_system("cancelling…");
        } else {
            self.busy = false;
            self.push_system("cancelled");
        }
    }

    pub(in crate::tui) fn accept_cancel_handle(&mut self, handle: Arc<RunningTurn>) {
        if self.cancel_requested {
            handle.cancel();
        }
        self.cancel_handle = Some(handle);
    }

    pub(in crate::tui) fn discard_cancelled_pending_turn(&mut self) -> bool {
        if !self.cancel_requested {
            return false;
        }
        self.finalize_turn(TurnOutcome {
            cancelled: true,
            ..Default::default()
        });
        self.native_accounting_owner = None;
        self.busy = false;
        self.pulse_on = false;
        self.cancel_handle = None;
        self.cancel_requested = false;
        true
    }
}
impl App {
    pub(in crate::tui) fn new(state_root: PathBuf, cwd: PathBuf) -> App {
        let related_files = related_files::State::new(&state_root, &cwd);
        let state_root_for_usage = state_root.clone();
        let state_root_for_cmds = state_root.clone();
        App {
            inbox_index: crate::inbox::Index::new(&state_root),
            chat_ownership_error: None,
            local_terminal: local_terminal::State::default(),
            appearance: appearance::State::load(&state_root),
            continuation: continuation::State::new(&state_root),
            continuation_target: None,
            state_root,
            cwd,
            account_names: Default::default(),
            store_warning: None,
            account_changes_blocked: false,
            account_email: None,
            header_email_revealed: false,
            header_dropdown: None,
            messages: Vec::new(),
            idle_notice: None,
            handoff_after_cancel: false,
            editor: Editor::default(),
            submitted_prompt: None,
            expanded_activity: false,
            activity: activity::Activity::default(),
            palette: Palette::default(),
            key_sheet: false,
            key_sheet_scroll: 0,
            chatref: chatref::ChatRef::default(),
            related_files,
            questions: questions::State::default(),
            restored_attention: false,
            native_owner: None,
            native_usage_model: None,
            native_usage_session: None,
            native_accounting_owner: None,
            scopes: workspace_scope::State::default(),
            managed_workspaces: managed_workspaces::State::default(),
            file_action_target: None,
            images: images::State::default(),
            raster: raster::State::default(),
            history: Vec::new(),
            hist_pos: None,
            hist_draft: String::new(),
            parked_draft: None,
            fresh_draft: false,
            tab_request: None,
            quit_armed: None,
            busy_send_confirmation: None,
            pending_steer: None,
            full_mode_confirmed: false,
            input_scroll: 0,
            input_scroll_anchor: None,
            view: TranscriptView::default(),
            file_jobs: Vec::new(),
            #[cfg(not(test))]
            video_launches: Default::default(),
            workspace: workspace::Workspace::default(),
            #[cfg(test)]
            last_file_open: None,
            flash: None,
            busy: false,
            pulse_on: false,
            cancel_requested: false,
            tick_count: 0,
            model_label_cache: None,
            should_quit: false,
            provider: ProviderKind::Codex,
            account: "codex".into(),
            home_path: None,
            model: "?".into(),
            effort: None,
            fast: false,
            effort_fallback_notice: None,
            trust: TrustMode::Edit,
            native_session_id: None,
            task_id: None,
            pending_repair_map: None,
            session_chip: None,
            session_ui: session_ui::State::default(),
            native_agents: native_agents::State::default(),
            footer_left: FOOTER_HINT.into(),
            picker: None,
            settings_view: None,
            inbox_view: None,
            inbox_chat_jump: None,
            inbox_live_reply: None,
            inbox_chat_owned: false,
            inbox_live_tabs: Vec::new(),
            inbox_paused_items: Vec::new(),
            inbox_open_chats: Vec::new(),
            inbox_polled: None,
            inbox_badge: 0,
            repair_task: None,
            doctor: None,
            doctor_applier: Box::new(crate::doctor::DoctorAppliers),
            model_refresh: None,
            picker_load: None,
            picker_load_generation: 0,
            effort_model: None,
            token_reads: tokens::State::default(),
            integrations: integrations::State::default(),
            artifacts: artifacts::State::default(),
            landing: None,
            update_preview: None,
            update_details: false,
            ready_update_path: None,
            background_update: false,
            background_update_checks: false,
            install_update_on_launch: false,
            restart_when_idle: false,
            cancel_handle: None,
            preparing_cancel: None,
            native_sources: Vec::new(),
            prior_provider: ProviderKind::Codex,
            prior_account: String::new(),
            prior_home: None,
            need_context_pack: false,
            thread: crate::threads::start(&state_root_for_usage),
            reference_journal: reference_journal::State::default(),
            thread_meta_done: false,
            usage_summary: "limits unknown".into(),
            usage_credits: "Credits: not reported".into(),
            usage_reset: None,
            usage_tone: UsageTone::Mute,
            usage_warning: None,
            usage_fetcher: UsageFetcher::new(state_root_for_usage.clone()),
            usage_block: None,
            stats: appearance::State::load(&state_root_for_usage)
                .ui
                .stats
                .then(crate::sysstats::StatsHandle::start),
            compat_rx: None,
            picker_tones: HashMap::new(),
            live_cards: Vec::new(),
            live_text: String::new(),
            streamed_text_committed: false,
            live_thinking: String::new(),
            phase: Phase::Waiting,
            job: None,
            no_color: crate::tui::theme::env_no_color(),
            turn_started: None,
            turn_usage: Default::default(),
            session_input: 0,
            session_output: 0,
            session_cost: 0.0,
            idle_ticks: 0,
            tip_seed: tips::launch_seed(),
            pending_login: None,
            connect: Box::new(add_account),
            cli_missing: crate::connect::cli_missing,
            reexec_path: None,
            deleg: workers::Panel::default(),
            worker_panel_open: false,
            worker_panel_explicit: crate::store::get_settings(&state_root_for_cmds)
                .worker_panel_open,
            tab_strip: Vec::new(),
            tab_index: 0,
            tab_outcome: None,
            tool_started: HashMap::new(),
            rename_editor: None,
            mcp_add_editor: false,
            mcp_add_preview: None,
            mcp_import_entries: None,
            user_cmds: crate::user_commands::scan(&state_root_for_cmds).commands,
            queue: queue::Queue::default(),
            last_sent: None,
            keep: persist::Keep::new(&state_root_for_cmds),
            signed_out_confirmation: None,
            signed_out_overrides: HashSet::new(),
            needs_you: crate::needs_you::Queue::default(),
            grok_bot_form: None,
            fallback_role: None,
            role_editing: None,
            shared_command: None,
            provider_command: None,
            provider_commands: None,
        }
    }
}
pub(in crate::tui) fn select_account(state_root: &Path, account_id: &str) -> anyhow::Result<()> {
    let Some(acct) = get_account(state_root, account_id) else {
        anyhow::bail!("unknown account {account_id}");
    };
    let prior = get_use_selection(state_root).filter(|selection| {
        selection.account == acct.account && selection.provider == acct.provider
    });
    set_use_selection(
        state_root,
        UseSelection {
            provider: acct.provider,
            account: acct.account,
            home_path: acct
                .home_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            model: prior.as_ref().and_then(|selection| selection.model.clone()),
            fast: prior.as_ref().is_some_and(|selection| selection.fast),
            effort: prior.and_then(|selection| selection.effort),
            updated_at: now_stamp(),
        },
    )
}

pub(in crate::tui) fn model_picker_rows(
    models: Vec<crate::models::ModelEntry>,
    chosen: Option<&str>,
) -> Vec<PickerRow> {
    let mut models = models;
    models.sort_by_key(|model| model.display_name.to_ascii_lowercase());
    models
        .into_iter()
        .map(|model| {
            let current = chosen.is_some_and(|chosen| {
                chosen == model.id
                    || model
                        .efforts
                        .iter()
                        .any(|effort| effort.model_id.as_deref() == Some(chosen))
            });
            let efforts = model.effort_names().join(", ");
            PickerRow {
                id: format!("model:{}", model.id),
                label: {
                    if current {
                        format!("{} · current", model.display_name)
                    } else {
                        model.display_name
                    }
                },
                detail: if model.efforts.is_empty() {
                    model.id
                } else {
                    format!("{} · Effort: {efforts}", model.id)
                },
            }
        })
        .collect()
}

pub(in crate::tui) fn valid_model_id(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 100
        && !model.contains("..")
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-:/[]".contains(c))
}

pub(in crate::tui) fn set_model(state_root: &Path, model: &str) -> anyhow::Result<()> {
    let mut sel = get_use_selection(state_root).ok_or_else(|| anyhow::anyhow!("no selection"))?;
    sel.model = Some(model.to_string()).filter(|m| !m.is_empty());
    sel.updated_at = now_stamp();
    set_use_selection(state_root, sel)
}

pub(in crate::tui) fn now_stamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format!("{}.{:03}Z", dur.as_secs(), dur.subsec_millis())
}
