use crate::store::ProviderKind;
use anyhow::Result;
use serde_json::{json, Value};

pub const CLAUDE_FAST_SETTINGS: &str = r#"{"fastMode":true}"#;
pub const CODEX_FAST_TIER: &str = "priority";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TurnOptions<'a> {
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub fast: bool,
}

impl<'a> TurnOptions<'a> {
    pub fn model(&self) -> Option<&'a str> {
        self.model.map(str::trim).filter(|model| !model.is_empty())
    }

    pub fn effort(&self) -> Result<Option<&'a str>> {
        let Some(effort) = self
            .effort
            .map(str::trim)
            .filter(|effort| !effort.is_empty())
        else {
            return Ok(None);
        };
        anyhow::ensure!(
            crate::text_safe::valid_effort(effort),
            "unsupported effort value"
        );
        Ok(Some(effort))
    }
}

pub fn supports_fast(provider: ProviderKind) -> bool {
    matches!(provider, ProviderKind::Claude | ProviderKind::Codex)
}

pub fn fast_unavailable(provider: ProviderKind) -> String {
    match provider {
        ProviderKind::GrokBuild => format!(
            "{} has no fast mode switch; pick a fast model with /model instead",
            crate::accounts::display_provider_name(provider)
        ),
        _ => format!(
            "{} has no fast mode",
            crate::accounts::display_provider_name(provider)
        ),
    }
}

pub fn cli_args(provider: ProviderKind, options: &TurnOptions<'_>) -> Result<Vec<String>> {
    anyhow::ensure!(
        !options.fast || supports_fast(provider),
        "{}",
        fast_unavailable(provider)
    );
    let effort = options.effort()?;
    let mut argv = Vec::new();
    match provider {
        ProviderKind::Claude => {
            if let Some(model) = options.model() {
                argv.extend(["--model".into(), model.to_owned()]);
            }
            if let Some(effort) = effort {
                argv.extend(["--effort".into(), effort.to_owned()]);
            }
            if options.fast {
                argv.extend(["--settings".into(), CLAUDE_FAST_SETTINGS.into()]);
            }
        }
        ProviderKind::Codex => {
            if let Some(model) = options.model() {
                argv.extend(["-m".into(), model.to_owned()]);
            }
            if let Some(effort) = effort {
                argv.extend(["-c".into(), format!("model_reasoning_effort={effort}")]);
            }
            if options.fast {
                argv.extend(["-c".into(), format!("service_tier=\"{CODEX_FAST_TIER}\"")]);
            }
        }
        ProviderKind::GrokBuild | ProviderKind::Antigravity => {
            if let Some(model) = options.model() {
                argv.extend(["--model".into(), model.to_owned()]);
            }
            if let Some(effort) = effort.filter(|_| provider == ProviderKind::Antigravity) {
                anyhow::ensure!(
                    super::antigravity::EFFORTS.contains(&effort),
                    "unsupported Antigravity effort"
                );
                argv.extend(["--effort".into(), effort.to_owned()]);
            }
        }
        ProviderKind::Opencode => {}
    }
    Ok(argv)
}

pub fn codex_turn_params(options: &TurnOptions<'_>, params: &mut Value) -> Result<()> {
    if let Some(model) = options.model() {
        params["model"] = json!(model);
    }
    if let Some(effort) = options.effort()? {
        params["effort"] = json!(effort);
    }
    if options.fast {
        params["serviceTier"] = json!(CODEX_FAST_TIER);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROVIDERS: [ProviderKind; 5] = [
        ProviderKind::Claude,
        ProviderKind::Codex,
        ProviderKind::GrokBuild,
        ProviderKind::Opencode,
        ProviderKind::Antigravity,
    ];

    fn expected(
        provider: ProviderKind,
        model: bool,
        effort: bool,
        fast: bool,
    ) -> Vec<&'static str> {
        let mut argv = Vec::new();
        match provider {
            ProviderKind::Claude => {
                if model {
                    argv.extend(["--model", "m1"]);
                }
                if effort {
                    argv.extend(["--effort", "high"]);
                }
                if fast {
                    argv.extend(["--settings", r#"{"fastMode":true}"#]);
                }
            }
            ProviderKind::Codex => {
                if model {
                    argv.extend(["-m", "m1"]);
                }
                if effort {
                    argv.extend(["-c", "model_reasoning_effort=high"]);
                }
                if fast {
                    argv.extend(["-c", "service_tier=\"priority\""]);
                }
            }
            ProviderKind::GrokBuild | ProviderKind::Antigravity => {
                if model {
                    argv.extend(["--model", "m1"]);
                }
                if effort && provider == ProviderKind::Antigravity {
                    argv.extend(["--effort", "high"]);
                }
            }
            ProviderKind::Opencode => {}
        }
        argv
    }

    #[test]
    fn every_provider_and_option_combination_builds_the_providers_own_flags() {
        for provider in PROVIDERS {
            for bits in 0..8u8 {
                let (model, effort, fast) = (bits & 1 != 0, bits & 2 != 0, bits & 4 != 0);
                let options = TurnOptions {
                    model: model.then_some(" m1 "),
                    effort: effort.then_some("high"),
                    fast,
                };
                let built = cli_args(provider, &options);
                if fast && !supports_fast(provider) {
                    let error = built.unwrap_err().to_string();
                    assert!(error.contains("fast"), "{provider:?}: {error}");
                    continue;
                }
                assert_eq!(
                    built.unwrap(),
                    expected(provider, model, effort, fast),
                    "{provider:?} model={model} effort={effort} fast={fast}"
                );
            }
        }
    }

    #[test]
    fn blank_values_send_nothing_and_unsafe_effort_is_refused() {
        for provider in PROVIDERS {
            let blank = TurnOptions {
                model: Some("  "),
                effort: Some(""),
                fast: false,
            };
            assert!(
                cli_args(provider, &blank).unwrap().is_empty(),
                "{provider:?}"
            );
            let unsafe_effort = TurnOptions {
                model: None,
                effort: Some("high --dangerously-skip-permissions"),
                fast: false,
            };
            assert!(cli_args(provider, &unsafe_effort).is_err(), "{provider:?}");
        }
    }

    #[test]
    fn codex_app_server_turn_params_carry_model_effort_and_tier() {
        for bits in 0..8u8 {
            let (model, effort, fast) = (bits & 1 != 0, bits & 2 != 0, bits & 4 != 0);
            let mut params = json!({"threadId": "t"});
            codex_turn_params(
                &TurnOptions {
                    model: model.then_some("m1"),
                    effort: effort.then_some("high"),
                    fast,
                },
                &mut params,
            )
            .unwrap();
            assert_eq!(params.get("model").is_some(), model);
            assert_eq!(params.get("effort").is_some(), effort);
            assert_eq!(params["serviceTier"] == json!("priority"), fast);
            assert_eq!(params.get("serviceTier").is_some(), fast);
        }
    }
}
