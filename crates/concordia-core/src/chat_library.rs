use crate::{accounts, native_memory::Binding, sessions::SessionSummary, store};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub binding: Binding,
    pub summary: SessionSummary,
    pub pinned: bool,
    pub archived: bool,
    pub snoozed_until_ms: u128,
    pub group: Option<PathBuf>,
    pub forked_from: Option<String>,
}

#[derive(Clone)]
pub enum Change {
    Pin(bool),
    Archive,
    Restore,
    SnoozeUntil(u128),
    Move(Option<PathBuf>),
    ForkedFrom(String),
}

pub fn binding(root: &Path, chat: &SessionSummary) -> Result<Binding, String> {
    let account = accounts::get_account(root, &chat.account)
        .filter(|account| account.provider == chat.provider)
        .ok_or("chat account is unavailable")?;
    let home = account.home_path.ok_or("chat account has no native home")?;
    Binding::new(chat.provider, &chat.account, &home, &chat.session_id)
}

pub fn entries(root: &Path) -> Vec<Entry> {
    let accounts = accounts::list_all_accounts(root);
    store::load_store(root)
        .chat_library
        .into_iter()
        .filter(|entry| {
            entry.summary.provider == entry.binding.provider
                && entry.summary.account == entry.binding.account
                && entry.summary.session_id == entry.binding.session_id
                && accounts.iter().any(|account| {
                    account.account == entry.binding.account
                        && account.provider == entry.binding.provider
                        && account.home_path.as_ref().is_some_and(|home| {
                            Binding::new(
                                account.provider,
                                &account.account,
                                home,
                                &entry.binding.session_id,
                            )
                            .is_ok_and(|binding| binding == entry.binding)
                        })
                })
        })
        .collect()
}

pub fn fork_parent(root: &Path, binding: &Binding) -> Option<String> {
    store::load_store(root)
        .chat_library
        .into_iter()
        .find(|entry| entry.binding == *binding)
        .and_then(|entry| entry.forked_from)
}

pub fn change(
    root: &Path,
    expected: &Binding,
    summary: &SessionSummary,
    change: Change,
) -> Result<(), String> {
    if binding(root, summary)? != *expected {
        return Err("the chat account or native home changed".into());
    }
    store::modify_store(root, |store| {
        let index = store
            .chat_library
            .iter()
            .position(|entry| entry.binding == *expected);
        let mut entry = index
            .map(|index| store.chat_library[index].clone())
            .unwrap_or_else(|| Entry {
                binding: expected.clone(),
                summary: summary.clone(),
                pinned: false,
                archived: false,
                snoozed_until_ms: 0,
                group: None,
                forked_from: None,
            });
        entry.summary = summary.clone();
        match change {
            Change::Pin(pinned) => entry.pinned = pinned,
            Change::Archive => {
                entry.archived = true;
                entry.snoozed_until_ms = 0;
            }
            Change::Restore => {
                entry.archived = false;
                entry.snoozed_until_ms = 0;
            }
            Change::SnoozeUntil(until) => {
                anyhow::ensure!(
                    !entry.archived,
                    "the chat was archived before it could be snoozed"
                );
                entry.snoozed_until_ms = until;
            }
            Change::Move(group) => entry.group = group,
            Change::ForkedFrom(parent) => entry.forked_from = Some(parent),
        }
        if let Some(index) = index {
            store.chat_library[index] = entry;
        } else {
            store.chat_library.push(entry);
        }
        Ok(())
    })
    .map_err(|error| error.to_string())
}
