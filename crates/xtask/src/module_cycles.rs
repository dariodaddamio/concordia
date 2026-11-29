use anyhow::{bail, Context, Result};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

pub const PARSER_REVISION: u32 = 2;

const SPACE: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";
const IDENT: &str = "[A-Za-z_][A-Za-z0-9_]*";

fn pattern(template: &str) -> Regex {
    Regex::new(&template.replace("SPACE", SPACE).replace("IDENT", IDENT)).unwrap()
}

static RAW_STRING: LazyLock<Regex> = LazyLock::new(|| pattern(r##"^(?:b|c)?r(#{0,255})""##));
static CHAR_LITERAL: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|[^\n\r\x{2028}\x{2029}])|[^'\\\n])'")
});
static CFG_TEST: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"#SPACE*\[SPACE*cfgSPACE*\(SPACE*testSPACE*\)SPACE*\]"));
static MOD_DECL: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?-u:\b)modSPACE+(IDENT)SPACE*([;{])"));
static PATH_ATTR: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r#"#\[pathSPACE*=SPACE*"([^"]+)"\]SPACE*(?:pub(?:\([^)]*\))?SPACE*)?$"#)
});
static USE_DECL: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?-u:\b)useSPACE+([^;]+);"));
static USE_TOKEN: LazyLock<Regex> = LazyLock::new(|| pattern(r"IDENT|::|[{},*]"));
static PATH_REF: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?-u:\b)(IDENT(?:::IDENT)+)"));
static BASELINE_EDGE: LazyLock<Regex> = LazyLock::new(|| pattern(r"^edge (IDENT -> IDENT): (.*)$"));
static BASELINE_EXEMPTION: LazyLock<Regex> = LazyLock::new(|| pattern(r"^IDENT:"));

fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\x0B' | '\x0C' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

fn blank(text: &mut [u8], start: usize, end: usize) {
    let end = end.min(text.len());
    for byte in &mut text[start.min(end)..end] {
        if *byte != b'\n' {
            *byte = b' ';
        }
    }
}

fn as_str(text: &[u8]) -> &str {
    std::str::from_utf8(text).expect("blanking keeps whole characters")
}

fn skip_spaces(code: &str, mut i: usize) -> usize {
    while let Some(c) = code.get(i..).and_then(|rest| rest.chars().next()) {
        if !is_space(c) {
            break;
        }
        i += c.len_utf8();
    }
    i
}

pub fn production_rust(source: &str) -> Result<String> {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut text = bytes.to_vec();
    let mut i = 0;
    while i < len {
        let start = i;
        let rest = &bytes[i..];
        if rest.starts_with(b"//") {
            i = source[i..].find('\n').map_or(len, |at| i + at);
        } else if rest.starts_with(b"/*") {
            let mut depth = 1;
            i += 2;
            while i < len && depth > 0 {
                if bytes[i..].starts_with(b"/*") {
                    depth += 1;
                    i += 2;
                } else if bytes[i..].starts_with(b"*/") {
                    depth -= 1;
                    i += 2;
                } else {
                    i += 1;
                }
            }
        } else if let Some(raw) = matches!(rest[0], b'b' | b'c' | b'r')
            .then(|| RAW_STRING.captures(&source[i..]))
            .flatten()
        {
            let close = format!("\"{}", &raw[1]);
            let open = i + raw[0].len();
            i = source[open..]
                .find(&close)
                .map_or(len, |at| open + at + close.len());
        } else if rest[0] == b'"' {
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i += 2;
                } else {
                    i += 1;
                    if bytes[i - 1] == b'"' {
                        break;
                    }
                }
            }
        } else if let Some(literal) = (rest[0] == b'\'')
            .then(|| CHAR_LITERAL.find(&source[i..]))
            .flatten()
        {
            i += literal.len();
        } else {
            i += source[i..].chars().next().map_or(1, char::len_utf8);
            continue;
        }
        blank(&mut text, start, i);
        i = i.min(len);
    }
    let mut from = 0;
    loop {
        let code = as_str(&text);
        let Some(found) = CFG_TEST.find_at(code, from) else {
            break;
        };
        let bytes = code.as_bytes();
        let len = bytes.len();
        let mut i = skip_spaces(code, found.end());
        while bytes[i..].starts_with(b"#[") {
            let Some(end) = code[i + 2..].find(']') else {
                bail!("Unterminated Rust attribute");
            };
            i = skip_spaces(code, i + 2 + end + 1);
        }
        while i < len && bytes[i] != b'{' && bytes[i] != b';' {
            i += 1;
        }
        if i < len && bytes[i] == b'{' {
            let mut depth = 1;
            loop {
                i += 1;
                if i >= len || depth == 0 {
                    break;
                }
                match bytes[i] {
                    b'{' => depth += 1,
                    b'}' => depth -= 1,
                    _ => {}
                }
            }
        } else if i < len && bytes[i] == b';' {
            i += 1;
        }
        let start = found.start();
        blank(&mut text, start, i);
        from = i;
    }
    Ok(String::from_utf8(text)?)
}

fn utf16_window_start(source: &str, end: usize, units: usize) -> usize {
    let mut start = end;
    let mut taken = 0;
    for c in source[..end].chars().rev() {
        if taken + c.len_utf16() > units {
            break;
        }
        taken += c.len_utf16();
        start -= c.len_utf8();
    }
    start
}

struct Graph {
    modules: IndexMap<String, String>,
}

impl Graph {
    fn visit(
        &mut self,
        name: String,
        file: &Path,
        inline_source: Option<String>,
        module_directory: Option<PathBuf>,
    ) -> Result<()> {
        let file = std::path::absolute(file)?;
        if self.modules.contains_key(&name) {
            return Ok(());
        }
        let source = match inline_source {
            Some(source) => source,
            None => std::fs::read_to_string(&file)
                .with_context(|| format!("read {}", file.display()))?,
        };
        let mut code = production_rust(&source)?;
        let parent = file.parent().unwrap_or(Path::new("")).to_path_buf();
        let file_name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let directory = module_directory.unwrap_or_else(|| {
            if file_name == "mod.rs" || file_name == "lib.rs" {
                parent.clone()
            } else {
                parent.join(file_name.strip_suffix(".rs").unwrap_or(file_name))
            }
        });
        self.modules.insert(name.clone(), code.clone());
        let mut from = 0;
        while let Some(declaration) = MOD_DECL.captures_at(&code, from) {
            let whole = declaration.get(0).unwrap().range();
            let inline = &declaration[2] == "{";
            let ident = declaration[1].to_string();
            let child_name = if name.is_empty() {
                ident.clone()
            } else {
                format!("{name}::{ident}")
            };
            if inline {
                let start = whole.end;
                let bytes = code.as_bytes();
                let mut depth = 1;
                let mut end = start;
                while end < bytes.len() && depth > 0 {
                    match bytes[end] {
                        b'{' => depth += 1,
                        b'}' => depth -= 1,
                        _ => {}
                    }
                    end += 1;
                }
                if depth > 0 {
                    bail!("Unterminated inline module {child_name}");
                }
                self.visit(
                    child_name,
                    &file,
                    Some(source[start..end - 1].to_string()),
                    Some(directory.join(&ident)),
                )?;
                let mut text = code.into_bytes();
                blank(&mut text, whole.start, end);
                code = String::from_utf8(text)?;
                from = end;
                continue;
            }
            let window = utf16_window_start(&source, whole.start, 512);
            let path = PATH_ATTR
                .captures(&source[window..whole.start])
                .map(|attr| attr[1].to_string());
            let mut child = match &path {
                Some(path) => parent.join(path),
                None => directory.join(format!("{ident}.rs")),
            };
            if path.is_none() && !child.exists() {
                child = directory.join(&ident).join("mod.rs");
            }
            if !child.exists() {
                bail!(
                    "Cannot resolve Rust module {name}::{ident} from {}",
                    file.display()
                );
            }
            from = whole.end;
            self.visit(child_name, &child, None, None)?;
        }
        self.modules.insert(name, code);
        Ok(())
    }

    fn normalize(&self, name: &str, parts: &[String]) -> Vec<String> {
        let mut current: Vec<String> = if name.is_empty() {
            Vec::new()
        } else {
            name.split("::").map(str::to_string).collect()
        };
        let Some(first) = parts.first() else {
            return Vec::new();
        };
        match first.as_str() {
            "crate" => parts[1..].to_vec(),
            "self" => [current, parts[1..].to_vec()].concat(),
            "super" => {
                let mut rest = parts;
                while rest.first().is_some_and(|part| part == "super") {
                    rest = &rest[1..];
                    current.pop();
                }
                [current, rest.to_vec()].concat()
            }
            _ => {
                let mut probe = current.clone();
                probe.push(first.clone());
                if self.modules.contains_key(&probe.join("::")) {
                    [current, parts.to_vec()].concat()
                } else {
                    parts.to_vec()
                }
            }
        }
    }

    fn module_of(&self, mut parts: Vec<String>) -> String {
        while !parts.is_empty() && !self.modules.contains_key(&parts.join("::")) {
            parts.pop();
        }
        parts.join("::")
    }

    fn edges(&self) -> IndexMap<String, IndexSet<String>> {
        let mut edges = IndexMap::new();
        for (name, code) in &self.modules {
            if name.is_empty() {
                continue;
            }
            let mut references = References {
                graph: self,
                name,
                targets: IndexSet::new(),
                aliases: HashMap::new(),
            };
            for declaration in USE_DECL.captures_iter(code) {
                let tokens: Vec<&str> = USE_TOKEN
                    .find_iter(&declaration[1])
                    .map(|token| token.as_str())
                    .collect();
                let mut index = 0;
                references.tree(&tokens, &mut index, &[]);
            }
            for reference in PATH_REF.find_iter(code) {
                let parts: Vec<String> =
                    reference.as_str().split("::").map(str::to_string).collect();
                let absolute = match references.aliases.get(&parts[0]) {
                    Some(alias) => [alias.clone(), parts[1..].to_vec()].concat(),
                    None => self.normalize(name, &parts),
                };
                references.add(absolute);
            }
            edges.insert(name.clone(), references.targets);
        }
        edges
    }
}

struct References<'a> {
    graph: &'a Graph,
    name: &'a str,
    targets: IndexSet<String>,
    aliases: HashMap<String, Vec<String>>,
}

impl References<'_> {
    fn add(&mut self, parts: Vec<String>) {
        let target = self.graph.module_of(parts);
        if !target.is_empty() && target != self.name {
            self.targets.insert(target);
        }
    }

    fn bind(&mut self, alias: Option<&str>, path: &[String]) {
        let absolute = self.graph.normalize(self.name, path);
        if let Some(alias) = alias {
            self.aliases.insert(alias.to_string(), absolute.clone());
        }
        self.add(absolute);
    }

    fn tree(&mut self, tokens: &[&str], index: &mut usize, prefix: &[String]) {
        let mut path = prefix.to_vec();
        while *index < tokens.len() {
            let token = tokens[*index];
            *index += 1;
            match token {
                "::" => continue,
                "{" => {
                    while *index < tokens.len() && tokens[*index] != "}" {
                        self.tree(tokens, index, &path);
                        if tokens.get(*index) == Some(&",") {
                            *index += 1;
                        }
                    }
                    if tokens.get(*index) == Some(&"}") {
                        *index += 1;
                    }
                    return;
                }
                "," | "}" => {
                    *index -= 1;
                    break;
                }
                "as" => {
                    let alias = tokens.get(*index).copied();
                    *index += 1;
                    self.bind(alias, &path);
                    return;
                }
                "self" if !path.is_empty() => break,
                "*" => {}
                _ => path.push(token.to_string()),
            }
        }
        let last = path.last().cloned();
        self.bind(last.as_deref(), &path);
    }
}

fn ownership_edges(
    edges: &IndexMap<String, IndexSet<String>>,
) -> IndexMap<String, IndexSet<String>> {
    let mut owners: IndexMap<String, IndexSet<String>> = IndexMap::new();
    for (name, targets) in edges {
        let owner = name.split("::").next().unwrap_or("").to_string();
        let entry = owners.entry(owner.clone()).or_default();
        for target in targets {
            let other = target.split("::").next().unwrap_or("");
            if other != owner {
                entry.insert(other.to_string());
            }
        }
    }
    owners
}

fn cycle_edges(edges: &IndexMap<String, IndexSet<String>>) -> Vec<(String, String)> {
    let reaches = |start: &str, goal: &str| {
        let mut seen = HashSet::from([start.to_string()]);
        let mut queue = VecDeque::from([start.to_string()]);
        while let Some(current) = queue.pop_front() {
            for next in edges.get(&current).into_iter().flatten() {
                if next == goal {
                    return true;
                }
                if seen.insert(next.clone()) {
                    queue.push_back(next.clone());
                }
            }
        }
        false
    };
    edges
        .iter()
        .flat_map(|(from, targets)| {
            targets
                .iter()
                .filter(|to| reaches(to, from))
                .map(|to| (from.clone(), to.clone()))
                .collect::<Vec<_>>()
        })
        .collect()
}

fn allowed_edges(baseline: &str) -> Result<HashSet<String>> {
    if !baseline.contains(&format!("parser revision {PARSER_REVISION}.")) {
        bail!("Cycle baseline parser revision mismatch");
    }
    let lines: Vec<&str> = baseline
        .split(['\n', '\r', '\u{2028}', '\u{2029}'])
        .collect();
    let allowed: HashSet<String> = lines
        .iter()
        .filter_map(|line| BASELINE_EDGE.captures(line))
        .filter(|edge| {
            let reason = &edge[2];
            reason.chars().count() >= 2 && reason.chars().next().is_some_and(|c| !is_space(c))
        })
        .map(|edge| edge[1].to_string())
        .collect();
    let exemption = lines
        .iter()
        .any(|line| BASELINE_EXEMPTION.is_match(line.trim_start_matches(is_space)));
    if allowed.is_empty() || exemption {
        bail!("Cycle baseline must contain exact named edges, not module exemptions");
    }
    Ok(allowed)
}

pub fn check(source_root: &Path, baseline_file: &Path) -> Result<bool> {
    let baseline = std::fs::read_to_string(baseline_file)
        .with_context(|| format!("read {}", baseline_file.display()))?;
    let allowed = allowed_edges(&baseline)?;
    let mut graph = Graph {
        modules: IndexMap::new(),
    };
    graph.visit(String::new(), &source_root.join("lib.rs"), None, None)?;
    let cyclic: Vec<String> = cycle_edges(&ownership_edges(&graph.edges()))
        .into_iter()
        .map(|(from, to)| format!("{from} -> {to}"))
        .collect();
    let violations: Vec<&String> = cyclic
        .iter()
        .filter(|edge| !allowed.contains(*edge))
        .collect();
    if !violations.is_empty() {
        let listed: Vec<&str> = violations.iter().map(|edge| edge.as_str()).collect();
        eprint!(
            "Unapproved static ownership cycle edges:\n{}\n",
            listed.join("\n")
        );
        eprintln!("Static source-reference cycle gate failed; inspect the exact edge diff before changing its baseline.");
        return Ok(false);
    }
    println!(
        "Static source-reference cycle gate passed: {} modules, {} historical cyclic edges. Macro expansion, feature evaluation and compiler name resolution are outside this gate.",
        graph.modules.len(),
        cyclic.len()
    );
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn production_code_drops_comments_strings_and_test_items() {
        let source = "use crate::a::B;\n// crate::c::D\nconst S: &str = \"crate::e::F\";\n#[cfg(test)]\n#[allow(dead_code)]\nmod tests { fn x() { crate::g::H; } }\nfn y() {}\n";
        let code = production_rust(source).unwrap();
        assert_eq!(code.len(), source.len());
        assert!(code.contains("use crate::a::B;"));
        assert!(!code.contains("crate::c"));
        assert!(!code.contains("crate::e"));
        assert!(!code.contains("crate::g"));
        assert!(code.contains("fn y() {}"));
    }

    #[test]
    fn use_trees_resolve_aliases_and_nested_groups() {
        let mut graph = Graph {
            modules: IndexMap::new(),
        };
        for name in ["", "a", "a::inner", "b", "c", "d"] {
            graph.modules.insert(name.to_string(), String::new());
        }
        graph.modules.insert(
            "a".to_string(),
            "use crate::{b::X, c::{self, Y as Z}};\nuse super::d as dee;\nfn f() { dee::run(); inner::go(); }".to_string(),
        );
        let edges = graph.edges();
        let targets: Vec<&String> = edges["a"].iter().collect();
        assert_eq!(targets, ["b", "c", "d", "a::inner"]);
    }

    #[test]
    fn cycle_edges_ignore_one_way_dependencies() {
        let mut edges: IndexMap<String, IndexSet<String>> = IndexMap::new();
        edges.insert("a".into(), IndexSet::from(["b".to_string()]));
        edges.insert(
            "b".into(),
            IndexSet::from(["a".to_string(), "c".to_string()]),
        );
        edges.insert("c".into(), IndexSet::new());
        let cyclic = cycle_edges(&edges);
        assert_eq!(
            cyclic,
            [
                ("a".to_string(), "b".to_string()),
                ("b".to_string(), "a".to_string())
            ]
        );
    }

    #[test]
    fn baseline_rejects_module_exemptions() {
        let good = "# parser revision 2.\nedge a -> b: reviewed\n";
        assert!(allowed_edges(good).unwrap().contains("a -> b"));
        assert!(allowed_edges("# parser revision 2.\nedge a -> b: ok\nprovider: all\n").is_err());
        assert!(allowed_edges("# parser revision 1.\nedge a -> b: ok\n").is_err());
    }
}
