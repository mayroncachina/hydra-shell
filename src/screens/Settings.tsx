// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";
import { core, system, type AppConfig, type Plugin, type Profile } from "../core";
import { ACTION_LABELS, comboOf } from "../lib/keys";
import { bytes, errorText } from "../lib/text";
import { Check, Field, Screen, Status, confirmThen, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { applyOptions } from "../terminal/engine";
import { reloadPlugins } from "../terminal/plugins";

const PAGES = [
  ["aparencia", "Aparência"], ["terminal", "Terminal"], ["perfis", "Perfis locais"], ["ssh", "Conexões SSH"],
  ["atalhos", "Atalhos"], ["plugins", "Plugins"], ["sincronizacao", "Sincronização"], ["requisicoes", "Requisições"],
  ["dados", "Dados e busca"], ["cofre", "Cofre de segredos"],
];

type Save = (change: (c: AppConfig) => void) => void;

function Appearance({ config, save }: { config: AppConfig; save: Save }) {
  const plugins = useLoad(() => core.plugins(), []);
  const a = config.aparencia;
  return (
    <>
      <Field label="Tema">
        <select id="theme" value={a.tema} onChange={(e) => save((c) => { c.aparencia.tema = e.target.value; })}>
          <option value="hydra-escuro">Hydra escuro</option><option value="hydra-claro">Hydra claro</option><option value="alto-contraste">Alto contraste</option>
          {plugins.data?.filter((p) => p.approved && p.theme).map((p) => <option key={p.id} value={p.id}>{p.nome || p.id}</option>)}
        </select>
      </Field>
      <Field label="Fonte do terminal" hint="Qualquer fonte instalada; a JetBrains Mono vem junto.">
        <input id="font" defaultValue={a.fonte} onBlur={(e) => save((c) => { c.aparencia.fonte = e.target.value || "JetBrains Mono"; })} />
      </Field>
      <Field label="Tamanho da fonte"><input id="font-size" type="number" min={8} max={32} value={a.tamanho_fonte} onChange={(e) => save((c) => { c.aparencia.tamanho_fonte = Number(e.target.value) || 13; })} /></Field>
      <Field label="Cursor">
        <select id="cursor" value={a.cursor} onChange={(e) => save((c) => { c.aparencia.cursor = e.target.value; })}>
          <option value="bloco">Bloco</option><option value="barra">Barra</option><option value="sublinhado">Sublinhado</option>
        </select>
      </Field>
    </>
  );
}

function TerminalPage({ config, save }: { config: AppConfig; save: Save }) {
  const profiles = useApp((s) => s.profiles);
  const t = config.terminal;
  return (
    <>
      <Field label="Perfil padrão">
        <select id="default-profile" value={t.perfil_padrao} onChange={(e) => save((c) => { c.terminal.perfil_padrao = e.target.value; })}>
          <option value="">Primeiro disponível</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
      </Field>
      <Field label="Linhas de histórico na tela"><input id="scrollback" type="number" min={500} max={200000} value={t.scrollback} onChange={(e) => save((c) => { c.terminal.scrollback = Number(e.target.value) || 10000; })} /></Field>
      <Check label="Copiar ao selecionar" checked={t.copiar_ao_selecionar} onChange={(v) => save((c) => { c.terminal.copiar_ao_selecionar = v; })} />
      <Check label="Confirmar antes de fechar aba com algo rodando" checked={t.confirmar_fechar_aba} onChange={(v) => save((c) => { c.terminal.confirmar_fechar_aba = v; })} />
      <Check label="Usar a placa de vídeo (WebGL). Vale para terminais novos." checked={t.webgl} onChange={(v) => save((c) => { c.terminal.webgl = v; })} />
    </>
  );
}

function Profiles({ config, save }: { config: AppConfig; save: Save }) {
  const [form, setForm] = useState<Profile>({ id: "", nome: "", comando: "", args: [], icone: "terminal" });
  const refresh = () => core.profiles().then((profiles) => useApp.setState({ profiles }));
  const add = () => run(async () => {
    const id = form.nome.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    await useApp.getState().saveConfig((c) => { c.perfis = [...c.perfis.filter((p) => p.id !== id), { ...form, id }]; });
    await refresh();
    setForm({ id: "", nome: "", comando: "", args: [], icone: "terminal" });
  });
  return (
    <>
      <p className="muted">Os shells instalados aparecem sozinhos. Aqui você cria perfis a mais.</p>
      <table><tbody>{config.perfis.map((p) => (
        <tr key={p.id}><td>{p.nome}</td><td><code>{[p.comando, ...p.args].join(" ")}</code></td>
          <td><button className="button small" onClick={() => run(async () => { save((c) => { c.perfis = c.perfis.filter((x) => x.id !== p.id); }); setTimeout(refresh, 200); })}>Remover</button></td></tr>
      ))}</tbody></table>
      <div className="grid3">
        <Field label="Nome"><input id="profile-name" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} /></Field>
        <Field label="Programa"><input id="profile-command" value={form.comando} onChange={(e) => setForm({ ...form, comando: e.target.value })} /></Field>
        <Field label="Argumentos" hint="Um por linha"><textarea id="profile-args" rows={2} value={form.args.join("\n")} onChange={(e) => setForm({ ...form, args: e.target.value.split("\n") })} /></Field>
      </div>
      <button className="button" disabled={!form.nome || !form.comando} onClick={add}>Adicionar perfil</button>
    </>
  );
}

function SshPage() {
  const importFrom = (kind: string, needsFile: boolean) => run(async () => {
    let path: string | undefined;
    if (needsFile) {
      path = (await system.pickFile("Arquivo para importar")) ?? undefined;
      if (!path) return;
    }
    const added = await core.importHosts(kind, path);
    useApp.setState({ hosts: await core.hosts() });
    useApp.getState().notify(`${added} conexão(ões) importada(s)`);
  });
  return (
    <>
      <p>Importar conexões (senhas não são importadas):</p>
      <div className="row-gap">
        <button className="button" onClick={() => importFrom("ssh_config", false)}>~/.ssh/config</button>
        <button className="button" onClick={() => importFrom("ssh_config", true)}>Outro arquivo OpenSSH</button>
        <button className="button" onClick={() => importFrom("putty", true)}>PuTTY (.reg)</button>
        <button className="button" onClick={() => importFrom("mobaxterm", true)}>MobaXterm (.mxtsessions)</button>
      </div>
      <p className="muted">Servidores conhecidos ficam em ~/.ssh/known_hosts, o mesmo arquivo do OpenSSH.</p>
      <button className="button" onClick={() => useApp.getState().show({ type: "host" })}>Nova conexão</button>
    </>
  );
}

function Shortcuts() {
  const keymap = useApp((s) => s.keymap);
  const [capturing, setCapturing] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!capturing) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const combo = comboOf(e);
      if (!combo) return;
      setCapturing("");
      if (combo !== "Esc") run(async () => useApp.setState({ keymap: await core.setBinding(capturing, combo) }));
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [capturing]);
  if (!keymap) return null;
  const actions = Object.keys(keymap.bindings).filter((a) => `${ACTION_LABELS[a] ?? a} ${keymap.bindings[a].join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <p className="muted">Gravado em atalhos.toml; edições no arquivo valem na hora.</p>
      {keymap.conflicts.map((c) => <p key={c.combo} className="warn">Conflito em {c.combo}: {c.actions.map((a) => ACTION_LABELS[a] ?? a).join(" e ")}</p>)}
      <div className="row-gap">
        <input id="shortcut-filter" aria-label="Filtrar atalhos" placeholder="Filtrar…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="button" onClick={() => confirmThen("Restaurar atalhos", "Voltar todos os atalhos ao padrão?", "Restaurar", () => run(async () => useApp.setState({ keymap: await core.restoreKeymap() })))}>Restaurar padrão</button>
      </div>
      <table><tbody>{actions.map((a) => (
        <tr key={a}>
          <td>{ACTION_LABELS[a] ?? a}</td>
          <td>{capturing === a ? <em role="status">Pressione as teclas (Esc cancela)</em> : keymap.bindings[a].map((k) => <kbd key={k}>{k}</kbd>)}</td>
          <td className="row-gap">
            <button className="button small" onClick={() => setCapturing(a)}>Alterar</button>
            <button className="button small" onClick={() => run(async () => useApp.setState({ keymap: await core.setBinding(a, "") }))}>Remover</button>
            <button className="button small" onClick={() => run(async () => useApp.setState({ keymap: await core.setBinding(a, null) }))}>Padrão</button>
          </td>
        </tr>
      ))}</tbody></table>
      {keymap.macros.length > 0 && <>
        <h3>Macros</h3>
        <ul>{keymap.macros.map((m) => <li key={m.teclas}><kbd>{m.teclas}</kbd> {m.nome}</li>)}</ul>
      </>}
    </>
  );
}

const PERMISSIONS: Record<string, string> = {
  tema: "Trocar as cores do terminal", comandos: "Adicionar comandos à paleta",
  "sessoes.ler": "LER tudo o que aparece no terminal ativo", "sessoes.escrever": "ESCREVER no terminal ativo (pode executar comandos)",
};

function Plugins() {
  const config = useApp((s) => s.config);
  const [list, setList] = useState<Plugin[]>([]);
  const [error, setError] = useState("");
  const load = () => reloadPlugins().then(setList).catch((e) => setError(errorText(e)));
  useEffect(() => { void load(); }, []);
  const approve = (p: Plugin, ok: boolean) => run(async () => {
    await core.approvePlugin(p.id, ok);
    useApp.setState({ config: await core.config() });
    await load();
  });
  return (
    <>
      <p className="muted">Pastas em {config && "plugins/"} dentro da pasta de configuração, cada uma com um plugin.toml. Nada roda sem a sua aprovação.</p>
      <Status error={error} />
      {list.length === 0 && <p>Nenhum plugin instalado.</p>}
      <ul className="cards">{list.map((p) => (
        <li key={p.id} className="card">
          <h3>{p.nome || p.id} <small>{p.versao}</small></h3>
          <p>{p.descricao}</p>
          <ul>{p.permissoes.map((x) => <li key={x} className={x.startsWith("sessoes") ? "warn" : ""}>{PERMISSIONS[x] ?? x}</li>)}</ul>
          {p.approved
            ? <button className="button" onClick={() => approve(p, false)}>Desligar</button>
            : <button className="button primary" onClick={() => confirmThen("Aprovar plugin", `Aprovar "${p.nome || p.id}" com estas permissões?\n\n${p.permissoes.map((x) => PERMISSIONS[x] ?? x).join("\n")}`, "Aprovar", () => approve(p, true), false)}>Aprovar</button>}
        </li>
      ))}</ul>
    </>
  );
}

function Sync({ config, save }: { config: AppConfig; save: Save }) {
  const s = config.sincronizacao;
  const [busy, setBusy] = useState(false);
  const act = (direction: "enviar" | "receber") => {
    const go = () => {
      setBusy(true);
      core.sync(direction)
        .then(async (files) => {
          await useApp.getState().load();
          useApp.getState().notify(`Sincronizado: ${files.join(", ") || "nada mudou"}`);
        })
        .catch((e) => useApp.getState().notify(errorText(e)))
        .finally(() => setBusy(false));
    };
    direction === "enviar" ? go() : confirmThen("Receber configuração", "Os arquivos desta máquina serão substituídos pelos do destino.", "Receber", go);
  };
  return (
    <>
      <p className="muted">Sincroniza config, hosts, atalhos e snippets. Segredos nunca saem do cofre.</p>
      <Field label="Modo">
        <select id="sync-mode" value={s.modo} onChange={(e) => save((c) => { c.sincronizacao.modo = e.target.value; })}>
          <option value="pasta">Pasta (ex.: nuvem montada)</option><option value="git">Repositório git</option>
        </select>
      </Field>
      <Field label={s.modo === "git" ? "Endereço do repositório" : "Pasta de destino"}>
        <input id="sync-target" key={s.destino} defaultValue={s.destino} onBlur={(e) => save((c) => { c.sincronizacao.destino = e.target.value.trim(); })} />
      </Field>
      <div className="row-gap">
        <button className="button primary" disabled={busy || !s.destino} onClick={() => act("enviar")}>Enviar</button>
        <button className="button" disabled={busy || !s.destino} onClick={() => act("receber")}>Receber</button>
      </div>
    </>
  );
}

function RequestsPage({ config, save }: { config: AppConfig; save: Save }) {
  const r = config.requisicoes;
  return (
    <>
      <Field label="Tempo limite (s)"><input id="timeout" type="number" min={1} value={r.tempo_limite_s} onChange={(e) => save((c) => { c.requisicoes.tempo_limite_s = Number(e.target.value) || 30; })} /></Field>
      <Check label="Seguir redirecionamentos" checked={r.seguir_redirecionamentos} onChange={(v) => save((c) => { c.requisicoes.seguir_redirecionamentos = v; })} />
      <Field label="User-Agent"><input id="user-agent" defaultValue={r.user_agent} onBlur={(e) => save((c) => { c.requisicoes.user_agent = e.target.value; })} /></Field>
      <Field label="Tamanho máximo da resposta (MB)"><input id="max-size" type="number" min={1} value={r.tamanho_maximo_mb} onChange={(e) => save((c) => { c.requisicoes.tamanho_maximo_mb = Number(e.target.value) || 20; })} /></Field>
      <Field label="Proxy" hint="Vazio: sem proxy"><input id="proxy" defaultValue={r.proxy} onBlur={(e) => save((c) => { c.requisicoes.proxy = e.target.value.trim(); })} /></Field>
      <Field label="Exceções de certificado" hint="Um host por linha. Só nesses o certificado inválido é aceito.">
        <textarea id="tls" rows={3} defaultValue={r.tls_excecoes.join("\n")} onBlur={(e) => save((c) => { c.requisicoes.tls_excecoes = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean); })} />
      </Field>
      <Field label="Itens no histórico"><input id="history-size" type="number" min={0} value={r.tamanho_historico} onChange={(e) => save((c) => { c.requisicoes.tamanho_historico = Number(e.target.value); })} /></Field>
    </>
  );
}

function Data({ config, save }: { config: AppConfig; save: Save }) {
  const usage = useLoad(() => core.dataUsage(), []);
  const [busy, setBusy] = useState("");
  const d = config.dados;
  const [stats, model] = usage.data ?? [null, false];
  const enable = () => {
    setBusy("Preparando o modelo (na primeira vez há um download de cerca de 460 MB)…");
    core.enableModel()
      .then(() => { save((c) => { c.dados.busca_por_significado = true; }); usage.reload(); })
      .catch((e) => useApp.getState().notify(errorText(e)))
      .finally(() => setBusy(""));
  };
  return (
    <>
      <Check label="Guardar histórico de comandos e requisições para busca" checked={d.indexar} onChange={(v) => save((c) => { c.dados.indexar = v; })} />
      <Field label="Apagar depois de (dias)" hint="0 = nunca. Aplicado ao abrir o app."><input id="retention" type="number" min={0} value={d.retencao_dias} onChange={(e) => save((c) => { c.dados.retencao_dias = Number(e.target.value); })} /></Field>
      {stats && <p>{stats.items} itens, {stats.vectors} indexados por significado, {bytes(stats.bytes)} em disco.</p>}
      <p>Busca por significado: <strong>{model ? "ligada" : "desligada"}</strong></p>
      {busy ? <p role="status" className="muted">{busy}</p> : !model && <button className="button" onClick={enable}>Ligar busca por significado</button>}
      <div className="row-gap">
        <button className="button" onClick={() => run(async () => { await core.reindex(); usage.reload(); }, "O índice será refeito na próxima busca")}>Reindexar</button>
        <button className="button" onClick={() => run(async () => {
          const path = await system.saveAs("Exportar dados", "hydra-dados.json");
          if (path) useApp.getState().notify(`${await core.exportData(path)} itens exportados`);
        })}>Exportar</button>
        <button className="button" onClick={() => confirmThen("Apagar dados", "Apagar todo o histórico e o índice de busca?", "Apagar tudo", () => run(async () => { await core.clearData(); usage.reload(); }))}>Apagar tudo</button>
      </div>
    </>
  );
}

function VaultPage() {
  const status = useLoad(() => core.vaultStatus(), []);
  const [password, setPassword] = useState("");
  return (
    <>
      <p>Cofre em uso: <strong>{status.data}</strong></p>
      {status.data !== "sistema" && (
        <>
          <p className="warn">Sem chaveiro do sistema. {status.data === "memória" && "Os segredos somem ao fechar o app."} Uma senha mestra cria (ou abre) um cofre cifrado em arquivo.</p>
          <Field label="Senha mestra" hint="Mínimo de 8 caracteres. Não há recuperação.">
            <input id="master-password" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <button className="button primary" disabled={password.length < 8} onClick={() => run(async () => { await core.unlockVault(password); setPassword(""); status.reload(); }, "Cofre aberto")}>Abrir cofre</button>
        </>
      )}
    </>
  );
}

export function Settings() {
  const page = useApp((s) => s.settingsPage);
  const config = useApp((s) => s.config);
  const save: Save = (change) => void useApp.getState().saveConfig(change).then(() => applyOptions());
  if (!config) return null;
  const body = {
    aparencia: <Appearance config={config} save={save} />, terminal: <TerminalPage config={config} save={save} />,
    perfis: <Profiles config={config} save={save} />, ssh: <SshPage />, atalhos: <Shortcuts />, plugins: <Plugins />,
    sincronizacao: <Sync config={config} save={save} />, requisicoes: <RequestsPage config={config} save={save} />,
    dados: <Data config={config} save={save} />, cofre: <VaultPage />,
  }[page];
  return (
    <Screen title="Configurações" subtitle="Salvas em config.toml">
      <div className="master-detail narrow">
        <nav aria-label="Seções">
          <ul className="options static">
            {PAGES.map(([id, label]) => <li key={id} aria-selected={page === id}><button className="link grow" onClick={() => useApp.setState({ settingsPage: id })}>{label}</button></li>)}
          </ul>
        </nav>
        <div className="form">{body}</div>
      </div>
    </Screen>
  );
}
