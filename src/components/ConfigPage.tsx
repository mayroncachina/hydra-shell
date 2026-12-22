// SPDX-License-Identifier: GPL-3.0-or-later
// Configurações: tela inteira com o menu lateral, como em docs/telas/Config*.webp.
// O que muda aqui vai para o config.toml (a recarga do arquivo atualiza o app).
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import {
  aiCheck,
  aiSetKey,
  aiStatus,
  openConfigFolder,
  setConfigValue,
  setTheme,
  type Host,
  type PluginInfo,
  type Settings,
  type ShellProfile,
} from "../core";
import type { Theme } from "../theme/themes";
import { PluginsPanel } from "./PluginsPanel";
import "./Frame.css";

export type ConfigSection =
  | "aparencia"
  | "terminal"
  | "perfis"
  | "ssh"
  | "abas"
  | "atalhos"
  | "plugins"
  | "sync"
  | "http"
  | "ia"
  | "dados"
  | "sobre";

const SECTIONS: { id: ConfigSection; label: string }[] = [
  { id: "aparencia", label: "Aparência e temas" },
  { id: "terminal", label: "Terminal" },
  { id: "perfis", label: "Perfis locais" },
  { id: "ssh", label: "Conexões SSH" },
  { id: "abas", label: "Ícones e abas" },
  { id: "atalhos", label: "Atalhos de teclado" },
  { id: "plugins", label: "Plugins" },
  { id: "sync", label: "Sincronização" },
  { id: "http", label: "Requisições HTTP" },
  { id: "ia", label: "IA" },
  { id: "dados", label: "Dados e busca" },
];

const FONTS = [
  "JetBrains Mono",
  "Cascadia Mono",
  "Cascadia Code",
  "Consolas",
  "Fira Code",
  "Source Code Pro",
  "Ubuntu Mono",
];

/** Nome que aparece na tela para cada ação de atalho. */
const ACTION_GROUP = (action: string) => action.split(".")[0];

interface Props {
  section: ConfigSection;
  settings: Settings | null;
  themes: Theme[];
  currentTheme: string;
  shells: ShellProfile[];
  hosts: Host[];
  plugins: PluginInfo[];
  onSection: (s: ConfigSection) => void;
  onPluginsChanged: () => void;
  onNewHost: () => void;
  onEditHost: (h: Host) => void;
  onClose: () => void;
}

export function ConfigPage(props: Props) {
  const { section, settings, onSection, onClose } = props;
  const [error, setError] = useState<string | null>(null);
  const save = (s: "aparencia" | "terminal" | "ia", key: string, value: string | number | boolean) =>
    void setConfigValue(s, key, value)
      .then(() => setError(null))
      .catch((e) => setError(String(e)));

  return (
    <div
      className="config"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="config__top">
        <span className="config__logo" aria-hidden="true">
          {">_"}
        </span>
        <b>Configurações</b>
        <span className="config__app">· Hydra Shell</span>
        <span className="config__saved">
          Salvo automaticamente em <code>config.toml</code>
        </span>
        <button className="config__close" aria-label="Fechar as configurações" onClick={onClose} autoFocus>
          ×
        </button>
      </header>
      <div className="config__body">
        <nav className="config__nav" aria-label="Seções">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              className={`config__navitem${s.id === section ? " is-current" : ""}`}
              aria-current={s.id === section ? "page" : undefined}
              onClick={() => onSection(s.id)}
            >
              {s.label}
            </button>
          ))}
          <button
            className={`config__navitem config__navitem--about${section === "sobre" ? " is-current" : ""}`}
            onClick={() => onSection("sobre")}
          >
            Sobre o Hydra Shell
          </button>
        </nav>
        <main className="config__main">
          {error && <p className="req__error">{error}</p>}
          {section === "aparencia" && <Appearance {...props} save={save} setError={setError} />}
          {section === "terminal" && <TerminalSection {...props} save={save} />}
          {section === "perfis" && <Profiles shells={props.shells} />}
          {section === "ssh" && (
            <SshSection hosts={props.hosts} onNewHost={props.onNewHost} onEditHost={props.onEditHost} />
          )}
          {section === "atalhos" && <Shortcuts settings={settings} />}
          {section === "plugins" && (
            <PluginsPanel plugins={props.plugins} onChanged={props.onPluginsChanged} onClose={onClose} />
          )}
          {section === "abas" && (
            <Soon
              title="Ícones e abas"
              text="Nome, ícone e cor de cada aba (como “vermelho para produção”) estão no plano da Fase 1b."
            />
          )}
          {section === "sync" && (
            <Soon
              title="Sincronização"
              text="Sincronizar conexões, temas e atalhos entre computadores, cifrado de ponta a ponta. Está no plano da Fase 5."
            />
          )}
          {section === "http" && (
            <Soon
              title="Requisições HTTP"
              text="Tempo limite, redirecionamentos, cookies por ambiente e verificação TLS. Hoje vale o padrão: 30 s, segue redirecionamentos, verifica TLS."
            />
          )}
          {section === "ia" && <AiSection settings={settings} save={save} />}
          {section === "dados" && (
            <Soon
              title="Dados e busca"
              text="O histórico e as respostas HTTP ficam cifrados no seu computador. Para ligar ou desligar a busca por significado e apagar os dados, use a Busca inteligente."
            />
          )}
          {section === "sobre" && <About settings={settings} />}
        </main>
      </div>
    </div>
  );
}

type Save = (s: "aparencia" | "terminal" | "ia", key: string, value: string | number | boolean) => void;

function Head({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="config__head">
      <div>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {children}
    </div>
  );
}

function Appearance({
  settings,
  themes,
  currentTheme,
  save,
  setError,
}: Props & { save: Save; setError: (e: string | null) => void }) {
  const look = settings?.config.appearance;
  const [size, setSize] = useState(String(look?.fontSize ?? 13));
  useEffect(() => setSize(String(look?.fontSize ?? 13)), [look?.fontSize]);
  return (
    <>
      <Head title="Aparência e temas" text="Tema, fontes e cursor do terminal. A mudança aparece na hora.">
        <button className="row-btn" onClick={() => void openConfigFolder()}>
          Abrir pasta de configuração
        </button>
      </Head>
      <section className="config__card">
        <h3>Tema</h3>
        <div className="config__themes">
          {themes.map((t) => (
            <button
              key={t.id}
              className={`theme-card${t.id === currentTheme ? " is-current" : ""}`}
              onClick={() =>
                void setTheme(t.id)
                  .then(() => setError(null))
                  .catch((e) => setError(String(e)))
              }
            >
              <span
                className="theme-card__preview"
                style={{
                  background: t.terminal.background,
                  color: t.terminal.foreground,
                  borderTopColor: t.terminal.cursor ?? t.ui["brand-red"],
                }}
              >
                <span style={{ color: t.terminal.cyan }}>~/api</span> $ git status
                <br />
                <span style={{ color: t.terminal.red }}>M</span>{" "}
                <span style={{ color: t.terminal.red }}>src/ssh.rs</span>
                <br />$
              </span>
              <span className="theme-card__name">{t.name}</span>
              {t.id === currentTheme && <span className="theme-card__tag">● em uso</span>}
            </button>
          ))}
        </div>
        <p className="config__hint">
          Temas de plugins aparecem aqui quando o plugin está ligado (Configurações › Plugins).
        </p>
      </section>
      <div className="config__cols">
        <section className="config__card">
          <h3>Fonte</h3>
          <label className="config__row">
            <span>
              Família
              <small>Fontes monoespaçadas</small>
            </span>
            <select value={look?.font ?? "JetBrains Mono"} onChange={(e) => save("aparencia", "fonte", e.target.value)}>
              {[...new Set([look?.font ?? "JetBrains Mono", ...FONTS])].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="config__row">
            <span>Tamanho</span>
            <input
              type="number"
              min={6}
              max={40}
              value={size}
              onChange={(e) => setSize(e.target.value)}
              onBlur={() => {
                const n = Number(size);
                if (n >= 6 && n <= 40) save("aparencia", "tamanho_fonte", n);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
        </section>
        <section className="config__card">
          <h3>Cursor</h3>
          <div className="config__segmented" role="radiogroup" aria-label="Cursor">
            {(["bloco", "barra", "sublinhado"] as const).map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={(look?.cursor ?? "bloco") === c}
                className={(look?.cursor ?? "bloco") === c ? "is-on" : ""}
                onClick={() => save("aparencia", "cursor", c)}
              >
                {c[0].toUpperCase() + c.slice(1)}
              </button>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

function TerminalSection({ settings, shells, save }: Props & { save: Save }) {
  const term = settings?.config.terminal;
  const [scroll, setScroll] = useState(String(term?.scrollback ?? 10000));
  useEffect(() => setScroll(String(term?.scrollback ?? 10000)), [term?.scrollback]);
  return (
    <>
      <Head title="Terminal" text="Shell padrão, histórico de rolagem e o que fazer ao fechar." />
      <section className="config__card">
        <label className="config__row">
          <span>
            Perfil padrão
            <small>O que abre numa aba nova</small>
          </span>
          <select
            value={term?.defaultProfile ?? ""}
            onChange={(e) => save("terminal", "perfil_padrao", e.target.value)}
          >
            <option value="">Automático</option>
            {shells.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="config__row">
          <span>
            Linhas de rolagem
            <small>Quanto do que saiu fica guardado em cada aba</small>
          </span>
          <input
            type="number"
            min={100}
            max={200000}
            step={1000}
            value={scroll}
            onChange={(e) => setScroll(e.target.value)}
            onBlur={() => {
              const n = Math.round(Number(scroll));
              if (n >= 100 && n <= 200000) save("terminal", "scrollback", n);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </label>
        <label className="config__row">
          <span>
            Confirmar ao fechar
            <small>“Ativa”: só quando tem algo rodando ou conexão aberta</small>
          </span>
          <select
            value={term?.confirmClose ?? "ativa"}
            onChange={(e) => save("terminal", "confirmar_fechar", e.target.value)}
          >
            <option value="ativa">Ativa</option>
            <option value="sempre">Sempre</option>
            <option value="nunca">Nunca</option>
          </select>
        </label>
        <div className="config__row">
          <span>
            Reabrir as abas da última vez
            <small>Containers não voltam</small>
          </span>
          <button
            role="switch"
            aria-checked={!!term?.restoreSessions}
            aria-label="Reabrir as abas da última vez"
            className={`switch${term?.restoreSessions ? " is-on" : ""}`}
            onClick={() => save("terminal", "restaurar_sessoes", !term?.restoreSessions)}
          >
            <span />
          </button>
        </div>
      </section>
    </>
  );
}

function AiSection({ settings, save }: { settings: Settings | null; save: Save }) {
  const ai = settings?.config.ai;
  const provider = ai?.provider ?? "desligada";
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void aiStatus().then((s) => setHasKey(s.hasKey));
  }, []);
  useEffect(() => setCheck(null), [provider]);

  const test = () => {
    setBusy(true);
    setCheck(null);
    aiCheck()
      .then((text) => setCheck({ ok: true, text }))
      .catch((e) => setCheck({ ok: false, text: String(e) }))
      .finally(() => setBusy(false));
  };
  const saveKey = (value: string) =>
    aiSetKey(value)
      .then(() => {
        setHasKey(!!value.trim());
        setKey("");
        setCheck({ ok: true, text: value.trim() ? "Chave guardada no cofre do sistema." : "Chave apagada do cofre." });
      })
      .catch((e) => setCheck({ ok: false, text: String(e) }));

  return (
    <>
      <Head
        title="IA"
        text="Explicar o último comando e sugerir um comando a partir do que você quer fazer. Só roda quando você pede, pela paleta de comandos."
      />
      <section className="config__card">
        <label className="config__row">
          <span>
            Provedor
            <small>Começa desligada</small>
          </span>
          <select value={provider} onChange={(e) => save("ia", "provedor", e.target.value)}>
            <option value="desligada">Desligada</option>
            <option value="ollama">Ollama (no seu computador)</option>
            <option value="claude">Claude (na nuvem)</option>
          </select>
        </label>
        {provider === "ollama" && (
          <>
            <TextRow
              label="Modelo"
              hint="Baixe antes com: ollama pull <modelo>"
              value={ai?.ollamaModel ?? ""}
              onSave={(v) => save("ia", "modelo_ollama", v)}
            />
            <TextRow
              label="Endereço do Ollama"
              hint="O padrão é este computador"
              value={ai?.ollamaUrl ?? ""}
              onSave={(v) => save("ia", "endereco_ollama", v)}
            />
          </>
        )}
        {provider === "claude" && (
          <>
            <div className="config__row">
              <span>
                Chave da API
                <small>
                  {hasKey ? "Guardada no cofre do sistema" : "Crie no console da Anthropic (platform.claude.com)"}
                </small>
              </span>
              <span className="config__inline">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={hasKey ? "•••••••• (trocar)" : "sk-ant-…"}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && key.trim() && void saveKey(key)}
                />
                <button className="row-btn" disabled={!key.trim()} onClick={() => void saveKey(key)}>
                  Guardar
                </button>
                {hasKey && (
                  <button className="row-btn" onClick={() => void saveKey("")}>
                    Apagar
                  </button>
                )}
              </span>
            </div>
            <TextRow
              label="Modelo"
              hint="O padrão é claude-opus-5-5"
              value={ai?.claudeModel ?? ""}
              onSave={(v) => save("ia", "modelo_claude", v)}
            />
          </>
        )}
        {provider !== "desligada" && (
          <div className="config__row">
            <span>
              Testar
              <small>
                {provider === "ollama" ? "Vê se o Ollama responde e tem o modelo" : "Vê se a chave está guardada"}
              </small>
            </span>
            <button className="row-btn" disabled={busy} onClick={test}>
              {busy ? "Testando…" : "Testar"}
            </button>
          </div>
        )}
      </section>
      {check && <p className={check.ok ? "config__hint" : "req__error"}>{check.text}</p>}
      <p className="config__hint">
        {provider === "claude"
          ? "Com a Claude, o comando e o que ele mostrou vão para a API da Anthropic, só quando você pede. Não mande saídas com senhas ou dados sigilosos."
          : "Com o Ollama, nada sai do seu computador. Um comando sugerido só roda depois que você aperta Enter no terminal."}
      </p>
    </>
  );
}

/** Uma linha de texto que grava ao sair do campo ou apertar Enter. */
function TextRow({
  label,
  hint,
  value,
  onSave,
}: {
  label: string;
  hint: string;
  value: string;
  onSave: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="config__row">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <input
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() && text.trim() !== value && onSave(text.trim())}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

function Profiles({ shells }: { shells: ShellProfile[] }) {
  return (
    <>
      <Head
        title="Perfis locais"
        text="Shells encontrados neste computador e os que você criou em [[perfis]] no config.toml."
      >
        <button className="row-btn" onClick={() => void openConfigFolder()}>
          Abrir pasta de configuração
        </button>
      </Head>
      <section className="config__card">
        {shells.map((s) => (
          <div key={s.id} className="config__row">
            <span>
              {s.name}
              <small>
                <code>{s.id}</code>
              </small>
            </span>
          </div>
        ))}
      </section>
    </>
  );
}

function SshSection({
  hosts,
  onNewHost,
  onEditHost,
}: {
  hosts: Host[];
  onNewHost: () => void;
  onEditHost: (h: Host) => void;
}) {
  return (
    <>
      <Head
        title="Conexões SSH"
        text="Conexões salvas em hosts.toml (sem segredos: senhas ficam no cofre do sistema) e as lidas do ~/.ssh/config."
      >
        <button className="row-btn" onClick={onNewHost}>
          Nova conexão
        </button>
      </Head>
      <section className="config__card">
        {hosts.length === 0 && <p className="config__hint">Nenhuma conexão ainda.</p>}
        {hosts.map((h) => (
          <div key={h.id} className="config__row">
            <span>
              {h.name}
              <small>
                {h.user ? `${h.user}@` : ""}
                {h.address}
                {h.port ? `:${h.port}` : ""}
                {h.group ? ` · ${h.group}` : ""}
                {h.source === "ssh_config" ? " · ~/.ssh/config" : ""}
              </small>
            </span>
            {h.source === "hydra" && (
              <button className="row-btn" onClick={() => onEditHost(h)}>
                Editar
              </button>
            )}
          </div>
        ))}
      </section>
    </>
  );
}

function Shortcuts({ settings }: { settings: Settings | null }) {
  const [q, setQ] = useState("");
  const entries = Object.entries(settings?.shortcuts ?? {})
    .filter(([a, keys]) => !q || a.includes(q.toLowerCase()) || keys.join(" ").toLowerCase().includes(q.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <Head
        title="Atalhos de teclado"
        text="Os atalhos vêm de atalhos.toml. Mudar pela tela ainda não dá: abra o arquivo na pasta de configuração."
      >
        <button className="row-btn" onClick={() => void openConfigFolder()}>
          Abrir pasta de configuração
        </button>
      </Head>
      <section className="config__card">
        <input
          className="config__search"
          placeholder="Buscar atalho…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {entries.map(([action, keys], i) => (
          <div key={action} className="config__row">
            <span>
              {action}
              {(i === 0 || ACTION_GROUP(entries[i - 1][0]) !== ACTION_GROUP(action)) && (
                <small>{ACTION_GROUP(action)}</small>
              )}
            </span>
            <span className="config__keys">
              {keys.length === 0 ? <small>sem atalho</small> : keys.map((k) => <kbd key={k}>{k}</kbd>)}
            </span>
          </div>
        ))}
      </section>
    </>
  );
}

function About({ settings }: { settings: Settings | null }) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);
  return (
    <>
      <Head
        title="Sobre o Hydra Shell"
        text="Terminal multiplataforma com abas, painéis, SSH, Docker e requisições HTTP."
      />
      <section className="config__card">
        <div className="config__row">
          <span>Versão</span>
          <span>{version}</span>
        </div>
        <div className="config__row">
          <span>Base</span>
          <span>Tauri 2 · Rust · WebView do sistema</span>
        </div>
        <div className="config__row">
          <span>Pasta de configuração</span>
          <button className="row-btn" onClick={() => void openConfigFolder()}>
            {settings?.dir ?? "abrir"}
          </button>
        </div>
        <div className="config__row">
          <span>Licença</span>
          <span>GPL-3.0-or-later</span>
        </div>
      </section>
    </>
  );
}

function Soon({ title, text }: { title: string; text: string }) {
  return (
    <>
      <Head title={title} text={text} />
      <section className="config__card">
        <p className="config__hint">Esta seção ainda não tem opções na tela.</p>
      </section>
    </>
  );
}
