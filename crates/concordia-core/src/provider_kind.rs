use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Codex,
    Claude,
    #[serde(rename = "grok-build", alias = "cursor", alias = "grok")]
    GrokBuild,
    Opencode,
}

impl ProviderKind {
    pub(crate) fn harness_key(self) -> &'static str {
        match self {
            Self::GrokBuild => "cursor",
            _ => self.as_str(),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
            Self::GrokBuild => "grok-build",
            Self::Opencode => "opencode",
        }
    }
}
