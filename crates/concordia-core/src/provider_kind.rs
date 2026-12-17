use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Codex,
    Claude,
    #[serde(rename = "grok-build", alias = "cursor", alias = "grok")]
    GrokBuild,
    Opencode,
    Antigravity,
}

impl ProviderKind {
    pub fn native_key(self, home: Option<&Path>) -> &'static str {
        match self {
            Self::GrokBuild => home.map_or("cursor", crate::provider::grok::home_key),
            _ => self.as_str(),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
            Self::GrokBuild => "grok-build",
            Self::Opencode => "opencode",
            Self::Antigravity => "antigravity",
        }
    }
}
