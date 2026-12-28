//! What a program is doing, told from its command line without keeping any of it.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Activity {
    Tests,
    Build,
    Check,
    Install,
    DevServer,
    Browser,
    Search,
    Git,
}

const SHELLS: &[&str] = &[
    "sh",
    "bash",
    "zsh",
    "dash",
    "fish",
    "cmd",
    "pwsh",
    "powershell",
];
const BROWSERS: &[&str] = &[
    "chrome",
    "chromium",
    "msedge",
    "firefox",
    "headless_shell",
    "chrome-headless-shell",
    // Linux cuts names after 15 letters.
    "chrome-headless",
    "chrome-headless-",
];
/// They run a script or a tool that is named in the next words.
const RUNNERS: &[&str] = &[
    "node",
    "bun",
    "bunx",
    "deno",
    "npm",
    "npm-cli",
    "npx",
    "npx-cli",
    "pnpm",
    "yarn",
    "corepack",
    "vp",
    "vpr",
    "vite-plus",
    "turbo",
    "nx",
    "cargo",
    "go",
    "dotnet",
    "python",
    "python3",
    "py",
    "uv",
    "poetry",
    "mvn",
    "gradle",
    "gradlew",
    "make",
    "just",
    "rake",
    "bundle",
    "php",
    "ruby",
];

/// The last part of a path, without the endings that scripts and Windows programs have.
fn base_name(word: &str) -> &str {
    let name = word.rsplit(['/', '\\']).next().unwrap_or(word);
    [".exe", ".cmd", ".mjs", ".cjs", ".js", ".ts"]
        .iter()
        .find_map(|ending| name.strip_suffix(ending))
        .unwrap_or(name)
}

fn tool(name: &str) -> Option<Activity> {
    Some(match name {
        "vitest" | "jest" | "mocha" | "ava" | "pytest" | "playwright" | "cypress" | "phpunit"
        | "rspec" | "ctest" | "nextest" | "tox" => Activity::Tests,
        "webpack" | "rollup" | "rolldown" | "esbuild" | "ninja" | "cc1" | "cc1plus" | "gcc"
        | "g++" | "clang" | "clang++" | "cl" | "link" | "rustc" | "msbuild" | "javac"
        | "swiftc" | "tsup" | "tsdown" | "electron-builder" => Activity::Build,
        "tsc" | "tsgo" | "eslint" | "oxlint" | "oxfmt" | "prettier" | "biome" | "ruff" | "mypy"
        | "clippy-driver" | "rustfmt" | "knip" => Activity::Check,
        "pip" | "pip3" => Activity::Install,
        "nodemon" | "webpack-dev-server" | "http-server" => Activity::DevServer,
        "rg" | "grep" | "fd" | "find" | "findstr" => Activity::Search,
        "git" => Activity::Git,
        _ => return None,
    })
}

/// A script or subcommand, such as `test:unit`, `build` or `dev`.
fn task(word: &str) -> Option<Activity> {
    Some(match word.split([':', '-']).next().unwrap_or(word) {
        "test" | "tests" | "t" | "e2e" => Activity::Tests,
        "build" | "compile" | "package" => Activity::Build,
        "lint" | "check" | "typecheck" | "fmt" | "format" | "clippy" | "vet" => Activity::Check,
        "install" | "i" | "ci" | "add" | "restore" | "sync" => Activity::Install,
        "dev" | "serve" | "start" | "preview" | "watch" => Activity::DevServer,
        _ => return None,
    })
}

pub fn classify(name: &str, args: &[String]) -> Option<Activity> {
    let name = name.to_ascii_lowercase();
    let name = base_name(&name);
    if BROWSERS.contains(&name) || name.starts_with("google chrome") {
        return Some(Activity::Browser);
    }
    // What a shell runs shows as its own program below it.
    if SHELLS.contains(&name) {
        return None;
    }
    if let Some(activity) = tool(name) {
        return Some(activity);
    }
    // Only the first words name the command; later ones can be a file or a prompt.
    let words = args
        .iter()
        .skip(1)
        .filter(|word| !word.starts_with('-') && !word.contains(char::is_whitespace))
        .take(4)
        .map(|word| word.to_ascii_lowercase())
        .collect::<Vec<_>>();
    if name == "vite" {
        return words
            .first()
            .and_then(|word| task(word))
            .or(Some(Activity::DevServer));
    }
    if !RUNNERS.contains(&name) {
        return None;
    }
    let mut runner = name != "node";
    for word in &words {
        let is_path = word.contains(['/', '\\']);
        let base = base_name(word);
        if base == "vite" || word.contains("/vite/bin/") || word.contains("\\vite\\bin\\") {
            let next = words.iter().skip_while(|other| *other != word).nth(1);
            return next
                .and_then(|word| task(word))
                .or(Some(Activity::DevServer));
        }
        if let Some(activity) = tool(base) {
            return Some(activity);
        }
        if RUNNERS.contains(&base) {
            runner = true;
        } else if runner && !is_path {
            if let Some(activity) = task(word) {
                return Some(activity);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_what_common_commands_do() {
        let cases = [
            (
                "node node_modules/vitest/vitest.mjs run",
                Some(Activity::Tests),
            ),
            (
                "node.exe C:\\p\\node_modules\\npm\\bin\\npm-cli.js run test:unit",
                Some(Activity::Tests),
            ),
            ("cargo test --locked", Some(Activity::Tests)),
            ("pnpm install --frozen-lockfile", Some(Activity::Install)),
            (
                "node /p/node_modules/vite/bin/vite.js build",
                Some(Activity::Build),
            ),
            (
                "node /p/node_modules/vite/bin/vite.js",
                Some(Activity::DevServer),
            ),
            ("npm run dev", Some(Activity::DevServer)),
            ("node node_modules/.bin/tsc --noEmit", Some(Activity::Check)),
            ("rg.exe secret", Some(Activity::Search)),
            ("chrome --type=renderer", Some(Activity::Browser)),
            // Neither a file called like a task nor words of a prompt say what a program does.
            ("node test", None),
            ("claude test", None),
            ("bash -c test", None),
        ];
        for (line, expected) in cases {
            let args = line.split(' ').map(str::to_owned).collect::<Vec<_>>();
            assert_eq!(classify(&args[0], &args), expected, "{line}");
        }
    }
}
