// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";
import logo from "../assets/brand/hydra-shell-term.svg";
import wordmark from "../assets/brand/hydra-shell-wordmark.svg";
import { core, system, type AppInfo } from "../core";
import { tabTitle } from "../lib/text";
import { useApp, type Dialog } from "../store/app";
import { Icon, OS_NAMES } from "../theme/icons";
import { HostDialog } from "./HostDialog";
import { CommandPalette, QuickConnect, Shortcuts } from "./Palette";
import { Check, Field, Modal, run } from "./ui";

function Confirm({ dialog }: { dialog: Extract<Dialog, { type: "confirm" }> }) {
  const show = useApp((s) => s.show);
  return (
    <Modal title={dialog.title} onClose={() => show(null)} footer={<>
      <div className="grow" />
      <button className="button" autoFocus onClick={() => show(null)}>Cancelar</button>
      <button className={`button ${dialog.danger ? "primary" : ""}`} onClick={() => { show(null); dialog.onConfirm(); }}>{dialog.action}</button>
    </>}>
      <p className="pre">{dialog.message}</p>
    </Modal>
  );
}

function Prompt({ dialog }: { dialog: Extract<Dialog, { type: "prompt" }> }) {
  const show = useApp((s) => s.show);
  const [value, setValue] = useState(dialog.initial ?? "");
  const submit = () => { show(null); dialog.onSubmit(value); };
  return (
    <Modal title={dialog.title} onClose={() => show(null)} footer={<>
      <div className="grow" />
      <button className="button" onClick={() => show(null)}>Cancelar</button>
      <button className="button primary" disabled={!value} onClick={submit}>Ok</button>
    </>}>
      <Field label={dialog.label}>
        <input id="prompt-value" autoFocus type={dialog.secret ? "password" : "text"} value={value}
          onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && value && submit()} />
      </Field>
    </Modal>
  );
}

const COLORS = [["", "Padrão"], ["#ff4132", "Vermelho"], ["#e3b341", "Amarelo"], ["#3fb950", "Verde"], ["#79c0ff", "Azul"], ["#d2a8ff", "Roxo"]];

function Customize({ id }: { id: string }) {
  const tab = useApp((s) => s.tabs.find((t) => t.id === id));
  const session = useApp((s) => (tab ? s.sessions[tab.focus] : undefined));
  const hosts = useApp((s) => s.hosts);
  const { show, updateTab } = useApp.getState();
  const host = session?.target.kind === "ssh" ? hosts.find((h) => h.id === (session.target as { host: string }).host) : undefined;
  const [name, setName] = useState(host?.nome_aba || tab?.title || "");
  const [icon, setIcon] = useState(tab?.icon ?? "");
  const [color, setColor] = useState(tab?.color ?? "");
  const [scope, setScope] = useState<"tab" | "host" | "group">("tab");
  const [osc, setOsc] = useState(localStorage.getItem(`osc-title:${id}`) === "1");
  if (!tab || !session) return null;
  const title = tabTitle(name, {
    usuario: host?.usuario ?? "", host: host?.endereco ?? "local", programa: session.title, so: session.version || session.icon, pasta: session.cwd || "~",
  }) || session.title;

  const save = () => run(async () => {
    updateTab(id, { title, icon, color });
    localStorage.setItem(`osc-title:${id}`, osc ? "1" : "0");
    if (host && scope !== "tab") {
      const targets = scope === "host" ? [host] : hosts.filter((h) => h.grupo === host.grupo);
      for (const h of targets) {
        useApp.setState({ hosts: await core.saveHost({ ...h, cor: color, icone: icon, nome_aba: scope === "host" ? name : h.nome_aba }) });
      }
    }
    show(null);
  });

  return (
    <Modal title="Personalizar sessão" onClose={() => show(null)} footer={<>
      <button className="button" onClick={() => { updateTab(id, { title: session.title, icon: session.icon, color: "" }); show(null); }}>Restaurar padrão</button>
      <div className="grow" />
      <button className="button" onClick={() => show(null)}>Cancelar</button>
      <button className="button primary" onClick={save}>Salvar</button>
    </>}>
      <div className="preview-tab" style={{ borderTopColor: color || "var(--accent)" }}><Icon name={icon || session.icon} />{title}</div>
      <Field label="Nome" hint="Variáveis: {usuario} {host} {pasta} {programa} {so}">
        <input id="tab-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Check label="Deixar o programa mudar o título" checked={osc} onChange={setOsc} />
      <fieldset>
        <legend>Ícone</legend>
        <div className="icon-grid">
          {["", ...OS_NAMES, "terminal", "server", "database", "cloud", "router"].map((n) => (
            <button key={n} className="chip" aria-pressed={icon === n} title={n || "automático"} onClick={() => setIcon(n)}>
              {n ? <Icon name={n} /> : "Auto"}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Cor da aba</legend>
        <div className="row-gap">
          {COLORS.map(([value, label]) => (
            <button key={label} className="chip" aria-pressed={color === value} onClick={() => setColor(value)}>
              <i className="swatch" style={{ background: value || "var(--line)" }} />{label}
            </button>
          ))}
        </div>
      </fieldset>
      {host && (
        <Field label="Aplicar a">
          <select id="tab-scope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="tab">Só esta aba</option><option value="host">Sempre para este host</option>
            <option value="group">Todo o grupo {host.grupo}</option>
          </select>
        </Field>
      )}
    </Modal>
  );
}

function About() {
  const show = useApp((s) => s.show);
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => { core.appInfo().then(setInfo).catch(() => {}); }, []);
  const rows = info && [
    ["Versão", `${info.version} (desenvolvimento)`], ["Sistema", `${info.os} ${info.os_version}`],
    ["Base", `Tauri · Rust · WebView ${info.webview}`], ["Configuração", info.config_dir], ["Licença", "GPL-3.0-or-later"],
  ];
  return (
    <Modal title="Sobre o Hydra Shell" onClose={() => show(null)} footer={<>
      <button className="button" onClick={() => run(() => system.copy(rows!.map((r) => r.join(": ")).join("\n")), "Copiado")} disabled={!rows}>
        Copiar informações de diagnóstico
      </button>
      <div className="grow" />
      <button className="button" onClick={() => run(() => system.openUrl("https://github.com/mayroncachina/hydra-shell"))}>Código-fonte</button>
      <button className="button" onClick={() => run(() => system.openUrl("https://github.com/mayroncachina/hydra-shell/issues"))}>Relatar problema</button>
    </>}>
      <img src={logo} alt="Hydra Shell" className="about-logo" />
      <dl>{rows?.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="muted">Feito com Tauri, xterm.js, russh, portable-pty, bollard, SQLite e sqlite-vec. Ícones do Simple Icons (CC0). Fontes Inter e JetBrains Mono.</p>
    </Modal>
  );
}

const STEPS = [
  ["Bem-vindo ao Hydra Shell", "Terminal, SSH e Docker na mesma janela."],
  ["Abas e painéis", "Ctrl+Shift+T abre uma aba. Alt+Shift+= divide o painel."],
  ["Servidores", "Salve conexões em grupos ou importe do ~/.ssh/config. Senhas ficam no cofre do sistema."],
  ["Containers e requisições", "Veja logs e abra shells em containers, locais ou remotos, e rode coleções HTTP."],
  ["Pronto", "Ctrl+K mostra todos os atalhos. Ctrl+Shift+P abre a paleta de comandos."],
];

function Welcome() {
  const show = useApp((s) => s.show);
  const [step, setStep] = useState(0);
  const done = () => { localStorage.setItem("welcomed", "1"); show(null); };
  return (
    <Modal title={STEPS[step][0]} onClose={done} footer={<>
      <span className="muted">{step + 1} de {STEPS.length}</span>
      <div className="grow" />
      <button className="button" onClick={done}>Pular</button>
      {step > 0 && <button className="button" onClick={() => setStep(step - 1)}>Voltar</button>}
      <button className="button primary" autoFocus onClick={() => (step + 1 < STEPS.length ? setStep(step + 1) : done())}>
        {step + 1 < STEPS.length ? "Continuar" : "Começar"}
      </button>
    </>}>
      <img src={wordmark} alt="" className="welcome-logo" />
      <p>{STEPS[step][1]}</p>
      {step === 2 && (
        <button className="button" onClick={() => run(async () => {
          const added = await core.importHosts("ssh_config");
          useApp.setState({ hosts: await core.hosts() });
          useApp.getState().notify(`${added} conexão(ões) importada(s)`);
        })}>Importar do ~/.ssh/config</button>
      )}
    </Modal>
  );
}

export function Dialogs() {
  const dialog = useApp((s) => s.dialog);
  if (!dialog) return null;
  switch (dialog.type) {
    case "host": return <HostDialog host={dialog.host} />;
    case "quick": return <QuickConnect />;
    case "palette": return <CommandPalette />;
    case "shortcuts": return <Shortcuts />;
    case "customize": return <Customize id={dialog.tab} />;
    case "about": return <About />;
    case "welcome": return <Welcome />;
    case "confirm": return <Confirm dialog={dialog} />;
    case "prompt": return <Prompt key={dialog.title + dialog.label} dialog={dialog} />;
  }
}
