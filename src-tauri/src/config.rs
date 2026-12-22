// SPDX-License-Identifier: GPL-3.0-or-later
//! Leitura de `config.toml` e `atalhos.toml`, com recarga ao salvar.
//! Mudanças no `hosts.toml` (ver [`crate::hosts`]) também disparam o aviso.
//!
//! Os arquivos ficam na pasta de configuração do usuário:
//! - Windows: `%APPDATA%\HydraShell`
//! - Linux: `~/.config/hydra-shell`
//! - macOS: `~/Library/Application Support/HydraShell`
//!
//! O `atalhos.toml` do usuário só precisa ter o que muda: o resto vem do
//! modelo `config/atalhos.toml`, embutido no app.

use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const DEFAULT_SHORTCUTS: &str = include_str!("../../config/atalhos.toml");
pub const CONFIG_FILE: &str = "config.toml";
pub const SHORTCUTS_FILE: &str = "atalhos.toml";
pub const CHANGED_EVENT: &str = "config://changed";

// ── config.toml ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
#[derive(Default)]
pub struct Config {
    #[serde(rename(deserialize = "aparencia"))]
    pub appearance: Appearance,
    #[serde(rename(deserialize = "terminal"))]
    pub terminal: TerminalConfig,
    #[serde(rename(deserialize = "perfis"))]
    pub profiles: Vec<ProfileConfig>,
    #[serde(rename(deserialize = "gravacao"))]
    pub recording: RecordingConfig,
    #[serde(rename(deserialize = "ia"))]
    pub ai: AiConfig,
    #[serde(rename(deserialize = "http"))]
    pub http: HttpConfig,
}

/// `[http]`: como as Requisições enviam (tempo limite, TLS, proxy, histórico).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct HttpConfig {
    /// Segundos até desistir.
    #[serde(rename(deserialize = "tempo_limite"))]
    pub timeout: u32,
    /// Segue até 10 redirecionamentos.
    #[serde(rename(deserialize = "seguir_redirecionamentos"))]
    pub follow_redirects: bool,
    /// Cookies recebidos voltam nas próximas requisições do mesmo ambiente.
    #[serde(rename(deserialize = "cookies_por_ambiente"))]
    pub cookies: bool,
    /// Vazio é `HydraShell/<versão>`.
    #[serde(rename(deserialize = "user_agent"))]
    pub user_agent: String,
    /// Acima disso o corpo é cortado (e dá para salvar em arquivo).
    #[serde(rename(deserialize = "tamanho_maximo_mb"))]
    pub max_body_mb: u32,
    #[serde(rename(deserialize = "verificar_certificados"))]
    pub verify_tls: bool,
    /// Hosts que podem usar certificado próprio: `localhost`, `*.interno`.
    #[serde(rename(deserialize = "hosts_sem_verificacao"))]
    pub insecure_hosts: Vec<String>,
    /// "sistema", "nenhum" ou "manual".
    #[serde(rename(deserialize = "proxy"))]
    pub proxy: String,
    #[serde(rename(deserialize = "proxy_endereco"))]
    pub proxy_url: String,
    #[serde(rename(deserialize = "sem_proxy_para"))]
    pub no_proxy: Vec<String>,
    /// Envios guardados por coleção (0 = não guarda).
    #[serde(rename(deserialize = "historico_por_colecao"))]
    pub history_per_collection: u32,
    /// Respostas entram na busca (segredos nunca entram).
    #[serde(rename(deserialize = "indexar_respostas"))]
    pub index_responses: bool,
    /// Certificados de cliente (mTLS), cada um para alguns hosts. Só os caminhos: os arquivos
    /// ficam onde a pessoa guardou.
    #[serde(rename(deserialize = "certificados_cliente"))]
    pub client_certs: Vec<ClientCert>,
}

/// `[[http.certificados_cliente]]` (gravado como lista em linha pela tela).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct ClientCert {
    /// `api.interna`, `*.banco.local`.
    #[serde(rename(deserialize = "hosts"))]
    pub hosts: Vec<String>,
    /// PEM com o certificado (e a cadeia); pode trazer a chave junto.
    #[serde(rename(deserialize = "certificado"))]
    pub cert: String,
    /// PEM com a chave privada, se estiver em outro arquivo.
    #[serde(rename(deserialize = "chave"))]
    pub key: String,
}

/// O que a tela manda para gravar um certificado de cliente.
#[derive(Debug, Deserialize)]
pub struct ClientCertInput {
    pub hosts: Vec<String>,
    pub cert: String,
    pub key: String,
}

const MAX_CLIENT_CERTS: usize = 10;

fn valid_cert_path(p: &str) -> bool {
    p.len() <= 400 && !p.contains(['\n', '\r', '\0'])
}

/// Grava a lista inteira em `[http] certificados_cliente`.
#[tauri::command]
pub fn set_client_certs(certs: Vec<ClientCertInput>) -> Result<(), String> {
    if certs.len() > MAX_CLIENT_CERTS {
        return Err(format!("No máximo {MAX_CLIENT_CERTS} certificados."));
    }
    let mut items = Vec::new();
    for c in certs {
        let hosts: Vec<String> = c
            .hosts
            .iter()
            .map(|h| h.trim().to_lowercase())
            .filter(|h| !h.is_empty())
            .collect();
        if hosts.is_empty() || hosts.len() > 20 {
            return Err("Cada certificado precisa de pelo menos um host.".into());
        }
        if let Some(bad) = hosts.iter().find(|h| {
            h.len() > 60
                || !h
                    .trim_start_matches("*.")
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
        }) {
            return Err(format!("Host inválido: {bad}"));
        }
        let (cert, key) = (c.cert.trim().to_string(), c.key.trim().to_string());
        if cert.is_empty() || !valid_cert_path(&cert) || !valid_cert_path(&key) {
            return Err("Escolha o arquivo do certificado.".into());
        }
        let mut table = toml::map::Map::new();
        table.insert(
            "hosts".into(),
            toml::Value::Array(hosts.into_iter().map(toml::Value::String).collect()),
        );
        table.insert("certificado".into(), toml::Value::String(cert));
        if !key.is_empty() {
            table.insert("chave".into(), toml::Value::String(key));
        }
        items.push(toml::Value::Table(table));
    }
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(CONFIG_FILE);
    let text = read_optional(&path)?.unwrap_or_default();
    let updated = upsert(
        &text,
        "http",
        "certificados_cliente",
        &toml::Value::Array(items),
    );
    parse_config(&updated)?;
    std::fs::write(&path, updated).map_err(|e| format!("{}: {e}", path.display()))
}

impl Default for HttpConfig {
    fn default() -> Self {
        Self {
            timeout: 30,
            follow_redirects: true,
            cookies: true,
            user_agent: String::new(),
            max_body_mb: 20,
            verify_tls: true,
            insecure_hosts: vec!["localhost".into()],
            proxy: "sistema".into(),
            proxy_url: String::new(),
            no_proxy: vec!["localhost".into(), "127.0.0.1".into()],
            history_per_collection: 500,
            index_responses: true,
            client_certs: Vec::new(),
        }
    }
}

/// `[ia]`: a IA opcional (explicar comando, sugerir comando). Começa desligada.
/// A chave da API da Claude não fica aqui: vai para o cofre do sistema.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct AiConfig {
    /// "desligada", "ollama" (no computador) ou "claude" (na nuvem).
    #[serde(rename(deserialize = "provedor"))]
    pub provider: String,
    #[serde(rename(deserialize = "modelo_ollama"))]
    pub ollama_model: String,
    #[serde(rename(deserialize = "endereco_ollama"))]
    pub ollama_url: String,
    #[serde(rename(deserialize = "modelo_claude"))]
    pub claude_model: String,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: "desligada".into(),
            ollama_model: "qwen2.5-coder:7b".into(),
            ollama_url: "http://127.0.0.1:11434".into(),
            claude_model: "claude-opus-5-5".into(),
        }
    }
}

/// `[gravacao]`: quais conexões gravam sozinhas e por quanto tempo as gravações ficam.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct RecordingConfig {
    /// Grupos de conexões salvas gravados assim que conectam.
    #[serde(rename(deserialize = "grupos"))]
    pub groups: Vec<String>,
    /// Gravações mais velhas que isso são apagadas (0 = nunca).
    #[serde(rename(deserialize = "dias"))]
    pub days: u32,
}

impl Default for RecordingConfig {
    fn default() -> Self {
        Self {
            groups: vec!["Produção".into()],
            days: 30,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct Appearance {
    #[serde(rename(deserialize = "fonte"))]
    pub font: String,
    #[serde(rename(deserialize = "tamanho_fonte"))]
    pub font_size: f32,
    /// "bloco", "barra" ou "sublinhado".
    #[serde(rename(deserialize = "cursor"))]
    pub cursor: String,
    /// Id do tema (ver `src/theme/themes.ts`).
    #[serde(rename(deserialize = "tema"))]
    pub theme: String,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            font: "JetBrains Mono".into(),
            font_size: 13.0,
            cursor: "bloco".into(),
            theme: "hydra".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all(serialize = "camelCase"))]
pub struct TerminalConfig {
    #[serde(rename(deserialize = "perfil_padrao"))]
    pub default_profile: Option<String>,
    #[serde(rename(deserialize = "scrollback"))]
    pub scrollback: u32,
    /// "ativa" (só com programa rodando), "sempre" ou "nunca".
    #[serde(rename(deserialize = "confirmar_fechar"))]
    pub confirm_close: String,
    /// Reabrir as abas e painéis da última vez (`sessoes.json`).
    #[serde(rename(deserialize = "restaurar_sessoes"))]
    pub restore_sessions: bool,
    /// Cartão de boas-vindas com o logo na primeira aba.
    #[serde(rename(deserialize = "boas_vindas"))]
    pub welcome: bool,
}

impl Default for TerminalConfig {
    fn default() -> Self {
        Self {
            default_profile: None,
            scrollback: 10_000,
            confirm_close: "ativa".into(),
            restore_sessions: true,
            welcome: true,
        }
    }
}

/// Perfil local criado pelo usuário em `[[perfis]]`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct ProfileConfig {
    pub id: String,
    #[serde(rename(deserialize = "nome"))]
    pub name: String,
    #[serde(rename(deserialize = "comando"))]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default, rename(deserialize = "icone"))]
    pub icon: Option<String>,
}

// ── atalhos.toml ───────────────────────────────────────────────────────────

#[derive(Debug, Default, Deserialize)]
struct ShortcutsFile {
    #[serde(default)]
    atalhos: toml::Table,
    #[serde(default, rename = "macro")]
    macros: Vec<Macro>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Macro {
    #[serde(rename(deserialize = "teclas"))]
    pub keys: String,
    #[serde(default, rename(deserialize = "nome"))]
    pub name: String,
    #[serde(rename(deserialize = "enviar"))]
    pub send: String,
    /// Limita a macro a perfis ou hosts: `"perfil:wsl"`, `"host:prod-api-01"`.
    #[serde(default, rename(deserialize = "so_em"))]
    pub only_in: Vec<String>,
}

/// Tudo o que a interface precisa, já com os padrões aplicados.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub config: Config,
    /// Ação → combinações (vazio = sem atalho).
    pub shortcuts: BTreeMap<String, Vec<String>>,
    pub macros: Vec<Macro>,
    /// Ações que o atalhos.toml do usuário muda (o resto vem do modelo).
    pub custom: Vec<String>,
    pub dir: String,
    /// Problemas ao ler os arquivos. A parte com erro fica no padrão.
    pub errors: Vec<String>,
}

pub struct SettingsState(pub Mutex<Settings>);

pub fn config_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    if cfg!(any(windows, target_os = "macos")) {
        base.join("HydraShell")
    } else {
        base.join("hydra-shell")
    }
}

fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Um valor de atalho pode ser texto ("Mod+T") ou lista (["Mod+W", "Ctrl+F4"]).
fn combos(value: &toml::Value) -> Option<Vec<String>> {
    match value {
        toml::Value::String(s) if s.is_empty() => Some(Vec::new()),
        toml::Value::String(s) => Some(vec![s.clone()]),
        toml::Value::Array(items) => Some(
            items
                .iter()
                .filter_map(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect(),
        ),
        _ => None,
    }
}

fn apply_shortcuts(target: &mut BTreeMap<String, Vec<String>>, table: &toml::Table) {
    for (action, value) in table {
        if let Some(list) = combos(value) {
            target.insert(action.clone(), list);
        }
    }
    if cfg!(target_os = "macos")
        && let Some(toml::Value::Table(mac)) = table.get("macos")
    {
        apply_shortcuts(target, mac);
    }
}

pub fn parse_config(text: &str) -> Result<Config, String> {
    toml::from_str(text).map_err(|e| e.to_string())
}

/// Junta os atalhos do modelo com os do usuário.
pub fn merge_shortcuts(
    user: Option<&str>,
) -> (BTreeMap<String, Vec<String>>, Vec<Macro>, Option<String>) {
    let defaults: ShortcutsFile =
        toml::from_str(DEFAULT_SHORTCUTS).expect("config/atalhos.toml do repositório é inválido");
    let mut shortcuts = BTreeMap::new();
    apply_shortcuts(&mut shortcuts, &defaults.atalhos);
    // As macros do modelo são só exemplos: valem apenas as do arquivo do usuário.
    let mut macros = Vec::new();
    let mut error = None;

    if let Some(text) = user {
        match toml::from_str::<ShortcutsFile>(text) {
            Ok(file) => {
                apply_shortcuts(&mut shortcuts, &file.atalhos);
                macros = file.macros;
            }
            Err(e) => error = Some(e.to_string()),
        }
    }
    (shortcuts, macros, error)
}

pub fn load() -> Settings {
    let dir = config_dir();
    let mut errors = Vec::new();

    let config_path = dir.join(CONFIG_FILE);
    let config = match read_optional(&config_path) {
        Ok(Some(text)) => parse_config(&text).unwrap_or_else(|e| {
            errors.push(format!("{}: {e}", file_name(&config_path)));
            Config::default()
        }),
        Ok(None) => Config::default(),
        Err(e) => {
            errors.push(e);
            Config::default()
        }
    };

    let shortcuts_path = dir.join(SHORTCUTS_FILE);
    let user_shortcuts = match read_optional(&shortcuts_path) {
        Ok(t) => t,
        Err(e) => {
            errors.push(e);
            None
        }
    };
    let (shortcuts, macros, error) = merge_shortcuts(user_shortcuts.as_deref());
    let custom = user_shortcuts
        .as_deref()
        .map(custom_actions)
        .unwrap_or_default();
    if let Some(e) = error {
        errors.push(format!("{}: {e}", file_name(&shortcuts_path)));
    }

    Settings {
        config,
        shortcuts,
        macros,
        custom,
        dir: dir.to_string_lossy().into_owned(),
        errors,
    }
}

/// Observa a pasta de configuração e avisa a interface quando um dos arquivos muda.
pub fn watch(app: AppHandle) {
    let dir = config_dir();
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("não foi possível criar {}: {e}", dir.display());
        return;
    }
    std::thread::spawn(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut watcher = match notify::recommended_watcher(tx) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("recarga da configuração desligada: {e}");
                return;
            }
        };
        if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
            eprintln!("recarga da configuração desligada: {e}");
            return;
        }
        let relevant = |event: &notify::Event| {
            event.paths.iter().any(|p| {
                let name = file_name(p);
                name == CONFIG_FILE || name == SHORTCUTS_FILE || name == crate::hosts::HOSTS_FILE
            })
        };
        while let Ok(result) = rx.recv() {
            let Ok(event) = result else { continue };
            if !relevant(&event) {
                continue;
            }
            // Editores salvam em várias etapas; espera assentar e descarta o resto.
            std::thread::sleep(Duration::from_millis(150));
            while rx.try_recv().is_ok() {}
            let settings = load();
            *app.state::<SettingsState>().0.lock().unwrap() = settings.clone();
            let _ = app.emit(CHANGED_EVENT, settings);
        }
    });
}

#[tauri::command]
pub fn get_settings(state: tauri::State<'_, SettingsState>) -> Settings {
    state.0.lock().unwrap().clone()
}

/// Grava `chave = valor` numa seção do config.toml sem mexer no resto (comentários incluídos).
pub fn upsert(text: &str, section: &str, key: &str, value: &toml::Value) -> String {
    let header = format!("[{section}]");
    let line = format!("{key} = {value}");
    let mut lines: Vec<String> = text.lines().map(String::from).collect();
    let Some(start) = lines.iter().position(|l| l.trim() == header) else {
        let mut out = text.trim_end().to_string();
        if !out.is_empty() {
            out.push_str("\n\n");
        }
        out.push_str(&format!("{header}\n{line}\n"));
        return out;
    };
    let end = lines[start + 1..]
        .iter()
        .position(|l| l.trim_start().starts_with('['))
        .map_or(lines.len(), |i| start + 1 + i);
    let is_key = |l: &str| {
        l.trim_start()
            .strip_prefix(key)
            .is_some_and(|rest| rest.trim_start().starts_with('='))
    };
    if let Some(i) = (start + 1..end).find(|&i| is_key(&lines[i])) {
        lines[i] = line;
    } else {
        let last = (start..end)
            .rev()
            .find(|&i| !lines[i].trim().is_empty())
            .unwrap_or(start);
        lines.insert(last + 1, line);
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

/// Troca o tema no config.toml. A recarga do arquivo avisa a interface.
#[tauri::command]
pub fn set_theme(theme: String) -> Result<(), String> {
    if theme.is_empty() || !theme.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("tema inválido".into());
    }
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(CONFIG_FILE);
    let text = read_optional(&path)?.unwrap_or_default();
    let updated = upsert(&text, "aparencia", "tema", &toml::Value::String(theme));
    parse_config(&updated)?;
    std::fs::write(&path, updated).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_only_the_shortcut_line() {
        let text = "# meus atalhos\nversao = 1\n\n[atalhos]\n# abas\n\"aba.nova\" = \"Mod+T\"  # nova\n\n[[macro]]\nteclas = \"Ctrl+Alt+1\"\nenviar = \"ls\"\n";
        let changed = edit_shortcut(text, "aba.nova", Some("Ctrl+T"));
        assert!(changed.contains("\"aba.nova\" = \"Ctrl+T\"\n"));
        assert!(changed.contains("# abas\n") && changed.contains("[[macro]]"));
        let added = edit_shortcut(&changed, "aba.fechar", Some(""));
        assert!(added.contains("\"aba.nova\" = \"Ctrl+T\"\n\"aba.fechar\" = \"\"\n\n[[macro]]"));
        let (shortcuts, macros, err) = merge_shortcuts(Some(&added));
        assert!(err.is_none());
        assert_eq!(shortcuts["aba.nova"], vec!["Ctrl+T"]);
        assert!(shortcuts["aba.fechar"].is_empty());
        assert_eq!(macros.len(), 1);
        assert_eq!(custom_actions(&added), vec!["aba.fechar", "aba.nova"]);
        let back = edit_shortcut(&added, "aba.nova", None);
        assert!(!back.contains("aba.nova"));
        let reset = reset_shortcut_lines(&added);
        assert!(!reset.contains("aba.") && reset.contains("# abas") && reset.contains("teclas"));
        let fresh = edit_shortcut("versao = 1\n", "app.atalhos", Some("Mod+K"));
        assert!(fresh.ends_with("[atalhos]\n\"app.atalhos\" = \"Mod+K\"\n"));
        assert!(valid_combo("Ctrl+Shift+=") && !valid_combo("Ctrl+\"x"));
    }

    #[test]
    fn repository_model_has_tab_shortcuts() {
        let (shortcuts, macros, error) = merge_shortcuts(None);
        assert!(error.is_none());
        assert_eq!(shortcuts["aba.nova"], vec!["Mod+T"]);
        assert_eq!(shortcuts["aba.fechar"], vec!["Ctrl+W"]);
        assert!(shortcuts["app.sobre"].is_empty());
        assert!(!shortcuts.contains_key("macos"));
        assert!(macros.is_empty(), "exemplos do modelo não viram macros");
    }

    #[test]
    fn user_file_only_overrides_what_it_names() {
        let user = r#"
            [atalhos]
            "aba.fechar" = ["Mod+W", "Ctrl+F4"]
        "#;
        let (shortcuts, _, error) = merge_shortcuts(Some(user));
        assert!(error.is_none());
        assert_eq!(shortcuts["aba.fechar"], vec!["Mod+W", "Ctrl+F4"]);
        assert_eq!(shortcuts["aba.nova"], vec!["Mod+T"]);
    }

    #[test]
    fn invalid_user_file_keeps_defaults() {
        let (shortcuts, _, error) = merge_shortcuts(Some("[atalhos\n"));
        assert!(error.is_some());
        assert_eq!(shortcuts["aba.nova"], vec!["Mod+T"]);
    }

    #[test]
    fn upsert_keeps_comments_and_other_keys() {
        let theme = toml::Value::String("oceano".into());
        assert_eq!(
            upsert("", "aparencia", "tema", &theme),
            "[aparencia]\ntema = \"oceano\"\n"
        );
        let text = "# meu arquivo\n[aparencia]\nfonte = \"Fira\" # gosto\ntema = \"hydra\"\n\n[terminal]\nscrollback = 5\n";
        let out = upsert(text, "aparencia", "tema", &theme);
        assert!(out.contains("# meu arquivo") && out.contains("# gosto"));
        assert!(out.contains("tema = \"oceano\"") && !out.contains("hydra"));
        let added = upsert(
            "[aparencia]\nfonte = \"Fira\"\n\n[terminal]\nscrollback = 5\n",
            "aparencia",
            "tema",
            &theme,
        );
        assert_eq!(parse_config(&added).unwrap().appearance.theme, "oceano");
        assert_eq!(parse_config(&added).unwrap().terminal.scrollback, 5);
        let tema_like = upsert(
            "[aparencia]\ntemas_extra = 1\n",
            "aparencia",
            "tema",
            &theme,
        );
        assert!(tema_like.contains("temas_extra = 1") && tema_like.contains("tema = \"oceano\""));
    }

    #[test]
    fn reads_config_in_portuguese() {
        let config = parse_config(
            r#"
            [aparencia]
            tamanho_fonte = 15

            [terminal]
            perfil_padrao = "wsl"
            confirmar_fechar = "sempre"

            [[perfis]]
            id = "node"
            nome = "Node REPL"
            comando = "node.exe"
            "#,
        )
        .unwrap();
        assert_eq!(config.appearance.font_size, 15.0);
        assert_eq!(config.appearance.font, "JetBrains Mono");
        assert_eq!(config.terminal.default_profile.as_deref(), Some("wsl"));
        assert_eq!(config.terminal.confirm_close, "sempre");
        assert_eq!(config.profiles[0].name, "Node REPL");
    }
}

/// Chaves que a tela de Configurações pode mudar, e o tipo de cada uma.
const EDITABLE: [(&str, &str, &str); 26] = [
    ("aparencia", "fonte", "texto"),
    ("aparencia", "tamanho_fonte", "numero"),
    ("aparencia", "cursor", "texto"),
    ("terminal", "perfil_padrao", "texto"),
    ("terminal", "scrollback", "inteiro"),
    ("terminal", "confirmar_fechar", "texto"),
    ("terminal", "restaurar_sessoes", "booleano"),
    ("terminal", "boas_vindas", "booleano"),
    ("gravacao", "grupos", "lista"),
    ("gravacao", "dias", "inteiro"),
    ("ia", "provedor", "texto"),
    ("ia", "modelo_ollama", "texto"),
    ("ia", "endereco_ollama", "texto"),
    ("ia", "modelo_claude", "texto"),
    ("http", "tempo_limite", "inteiro"),
    ("http", "seguir_redirecionamentos", "booleano"),
    ("http", "cookies_por_ambiente", "booleano"),
    ("http", "user_agent", "texto"),
    ("http", "tamanho_maximo_mb", "inteiro"),
    ("http", "verificar_certificados", "booleano"),
    ("http", "hosts_sem_verificacao", "lista"),
    ("http", "proxy", "texto"),
    ("http", "proxy_endereco", "texto"),
    ("http", "sem_proxy_para", "lista"),
    ("http", "historico_por_colecao", "inteiro"),
    ("http", "indexar_respostas", "booleano"),
];

/// Grava uma opção da tela de Configurações no config.toml (comentários ficam).
/// A recarga do arquivo avisa a interface.
#[tauri::command]
pub fn set_config_value(
    section: String,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let Some((_, _, kind)) = EDITABLE.iter().find(|(s, k, _)| *s == section && *k == key) else {
        return Err("opção que a tela não pode mudar".into());
    };
    let value = match (*kind, &value) {
        ("texto", serde_json::Value::String(s)) if s.len() <= 200 && !s.contains(['\n', '\r']) => {
            toml::Value::String(s.clone())
        }
        ("numero", serde_json::Value::Number(n)) => toml::Value::Float(n.as_f64().unwrap_or(13.0)),
        ("inteiro", serde_json::Value::Number(n)) if n.as_i64().is_some() => {
            toml::Value::Integer(n.as_i64().unwrap_or(0))
        }
        ("booleano", serde_json::Value::Bool(b)) => toml::Value::Boolean(*b),
        ("lista", serde_json::Value::Array(items))
            if items.len() <= 20
                && items.iter().all(|i| {
                    i.as_str().is_some_and(|s| {
                        !s.is_empty() && s.len() <= 60 && !s.contains(['\n', '\r'])
                    })
                }) =>
        {
            toml::Value::Array(
                items
                    .iter()
                    .filter_map(|i| i.as_str().map(|s| toml::Value::String(s.into())))
                    .collect(),
            )
        }
        _ => return Err(format!("valor inválido para {key}")),
    };
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(CONFIG_FILE);
    let text = read_optional(&path)?.unwrap_or_default();
    let updated = upsert(&text, &section, &key, &value);
    parse_config(&updated)?;
    std::fs::write(&path, updated).map_err(|e| format!("{}: {e}", path.display()))
}

// ── Atalhos pela tela ──────────────────────────────────────────────────────
// A tela grava só as diferenças no atalhos.toml do usuário e mexe só na linha
// da ação: comentários e o resto do arquivo ficam como estão.

const NEW_SHORTCUTS_FILE: &str = "# Atalhos do Hydra Shell. Aqui ficam só os que você mudou;\n\
# o resto vem do padrão. Veja todas as ações em Configurações › Atalhos de teclado.\n\
versao = 1\n\n[atalhos]\n";

/// Ações definidas em [atalhos] (e em [atalhos.macos], no Mac).
fn custom_actions(text: &str) -> Vec<String> {
    let Ok(file) = toml::from_str::<ShortcutsFile>(text) else {
        return Vec::new();
    };
    let mut out: Vec<String> = file
        .atalhos
        .iter()
        .filter(|(_, v)| !v.is_table())
        .map(|(k, _)| k.clone())
        .collect();
    if cfg!(target_os = "macos")
        && let Some(toml::Value::Table(mac)) = file.atalhos.get("macos")
    {
        out.extend(mac.keys().cloned());
    }
    out.sort();
    out.dedup();
    out
}

/// Faixa de linhas de uma seção ("[atalhos]"): do cabeçalho até a próxima seção.
fn section_range(lines: &[String], header: &str) -> Option<(usize, usize)> {
    let start = lines.iter().position(|l| l.trim() == header)?;
    let end = lines[start + 1..]
        .iter()
        .position(|l| l.trim_start().starts_with('['))
        .map_or(lines.len(), |i| start + 1 + i);
    Some((start, end))
}

/// A linha define esta ação? Aceita a chave com ou sem aspas.
fn line_key(line: &str) -> Option<String> {
    let t = line.trim_start();
    let (key, rest) = if let Some(r) = t.strip_prefix('"') {
        let end = r.find('"')?;
        (&r[..end], &r[end + 1..])
    } else {
        let end = t.find(|c: char| c == '=' || c.is_whitespace())?;
        (&t[..end], &t[end..])
    };
    rest.trim_start().starts_with('=').then(|| key.to_string())
}

/// Troca (ou tira, com `None`) a linha de uma ação em [atalhos].
pub fn edit_shortcut(text: &str, action: &str, combo: Option<&str>) -> String {
    let mut lines: Vec<String> = text.lines().map(String::from).collect();
    let range = section_range(&lines, "[atalhos]");
    let found = range
        .and_then(|(s, e)| (s + 1..e).find(|&i| line_key(&lines[i]).as_deref() == Some(action)));
    let new_line = combo.map(|c| {
        format!(
            "{} = {}",
            toml::Value::String(action.into()),
            toml::Value::String(c.into())
        )
    });
    match (found, new_line) {
        (Some(i), Some(line)) => lines[i] = line,
        (Some(i), None) => {
            lines.remove(i);
        }
        (None, Some(line)) => match range {
            Some((s, e)) => {
                let last = (s..e)
                    .rev()
                    .find(|&i| !lines[i].trim().is_empty())
                    .unwrap_or(s);
                lines.insert(last + 1, line);
            }
            None => {
                while lines.last().is_some_and(|l| l.trim().is_empty()) {
                    lines.pop();
                }
                if !lines.is_empty() {
                    lines.push(String::new());
                }
                lines.push("[atalhos]".into());
                lines.push(line);
            }
        },
        (None, None) => {}
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

/// Tira todas as ações de [atalhos], mantendo comentários, macros e o resto.
pub fn reset_shortcut_lines(text: &str) -> String {
    let mut lines: Vec<String> = text.lines().map(String::from).collect();
    if let Some((s, e)) = section_range(&lines, "[atalhos]") {
        let mut i = e;
        while i > s + 1 {
            i -= 1;
            if line_key(&lines[i]).is_some() {
                lines.remove(i);
            }
        }
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn valid_combo(combo: &str) -> bool {
    combo.len() <= 40
        && combo
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || r"+=-,./;'[]\`…".contains(c))
}

fn write_shortcuts(change: impl FnOnce(&str) -> String) -> Result<(), String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(SHORTCUTS_FILE);
    let text = read_optional(&path)?.unwrap_or_else(|| NEW_SHORTCUTS_FILE.into());
    let updated = change(&text);
    if let (_, _, Some(e)) = merge_shortcuts(Some(&updated)) {
        return Err(e);
    }
    std::fs::write(&path, updated).map_err(|e| format!("{}: {e}", path.display()))
}

/// Muda o atalho de uma ação. `combo` vazio = sem atalho; `None` = volta ao padrão.
#[tauri::command]
pub fn set_shortcut(action: String, combo: Option<String>) -> Result<(), String> {
    let (defaults, _, _) = merge_shortcuts(None);
    if !defaults.contains_key(&action) {
        return Err(format!("ação desconhecida: {action}"));
    }
    if let Some(c) = &combo
        && !valid_combo(c)
    {
        return Err(format!("combinação inválida: {c}"));
    }
    write_shortcuts(|text| edit_shortcut(text, &action, combo.as_deref()))
}

/// Volta todos os atalhos ao padrão.
#[tauri::command]
pub fn reset_shortcuts() -> Result<(), String> {
    let path = config_dir().join(SHORTCUTS_FILE);
    if !path.exists() {
        return Ok(());
    }
    write_shortcuts(reset_shortcut_lines)
}

/// Abre o atalhos.toml do usuário no editor do sistema (cria se não existir).
#[tauri::command]
pub fn open_shortcuts_file() -> Result<(), String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(SHORTCUTS_FILE);
    if !path.exists() {
        std::fs::write(&path, NEW_SHORTCUTS_FILE).map_err(|e| e.to_string())?;
    }
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

/// Abre a pasta de configuração no explorador de arquivos.
#[tauri::command]
pub fn open_config_folder() -> Result<(), String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    tauri_plugin_opener::open_path(&dir, None::<&str>).map_err(|e| e.to_string())
}
