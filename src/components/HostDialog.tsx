// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "react";
import { core, system, type Host, type SshError } from "../core";
import { errorText } from "../lib/text";
import { useApp } from "../store/app";
import { OS_NAMES } from "../theme/icons";
import { Field, Modal } from "./ui";

const blank: Host = {
  id: "", nome: "", grupo: "", endereco: "", porta: 22, usuario: "", auth: "agente", chave: "", certificado: "",
  salto: "", tags: [], nome_aba: "", icone: "", cor: "", os: "", os_version: "",
};

export function HostDialog({ host }: { host?: Host }) {
  const hosts = useApp((s) => s.hosts);
  const { show, openTab } = useApp.getState();
  const [form, setForm] = useState<Host>(host ?? blank);
  // A senha só existe aqui enquanto o diálogo está aberto; vai direto para o cofre.
  const [secret, setSecret] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [trust, setTrust] = useState<Extract<SshError, { tipo: "unknown_host" }> | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Host>(key: K, value: Host[K]) => setForm((f) => ({ ...f, [key]: value }));

  const complete = (): Host => {
    let id = form.id || form.nome.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || form.endereco;
    if (!host) {
      const base = id;
      for (let n = 2; hosts.some((h) => h.id === id); n++) id = `${base}-${n}`;
    }
    return { ...form, id, nome: form.nome.trim() || form.endereco, tags: form.tags.map((t) => t.trim()).filter(Boolean) };
  };

  const test = async () => {
    setBusy(true);
    setTrust(null);
    setStatus({ ok: true, text: "Conectando…" });
    try {
      const info = await core.testHost(complete(), secret || undefined);
      setStatus({ ok: true, text: `Conexão ok. Sistema: ${info.os} ${info.version}` });
    } catch (e) {
      const error = e as SshError;
      if (error.tipo === "unknown_host") {
        setTrust(error);
        setStatus({ ok: false, text: `Servidor desconhecido. Impressão digital: ${error.fingerprint}` });
      } else if (error.tipo === "host_key_changed") {
        setStatus({ ok: false, text: `A CHAVE DO SERVIDOR MUDOU (${error.fingerprint}). Linha ${error.line} do known_hosts.` });
      } else if (error.tipo === "auth_failed") setStatus({ ok: false, text: `Autenticação recusada para ${error.user}.` });
      else if (error.tipo === "secret_needed") setStatus({ ok: false, text: "Informe a senha ou a frase da chave." });
      else setStatus({ ok: false, text: errorText(e) });
    }
    setBusy(false);
  };

  const save = async (connect: boolean) => {
    const done = complete();
    try {
      useApp.setState({ hosts: await core.saveHost(done, secret || undefined) });
      show(null);
      if (connect) openTab({ kind: "ssh", host: done.id });
    } catch (e) {
      setStatus({ ok: false, text: errorText(e) });
    }
  };

  return (
    <Modal title={host ? "Editar conexão" : "Nova conexão SSH"} onClose={() => show(null)} footer={<>
      <button className="button" disabled={busy || !form.endereco} onClick={() => void test()}>Testar conexão</button>
      <div className="grow" />
      <button className="button" onClick={() => show(null)}>Cancelar</button>
      <button className="button" disabled={!form.endereco} onClick={() => void save(false)}>Salvar</button>
      <button className="button primary" disabled={!form.endereco} onClick={() => void save(true)}>Salvar e conectar</button>
    </>}>
      <div className="grid2">
        <Field label="Nome"><input id="host-name" autoFocus value={form.nome} onChange={(e) => set("nome", e.target.value)} placeholder="prod-api-01" /></Field>
        <Field label="Grupo">
          <input id="host-group" list="groups" value={form.grupo} onChange={(e) => set("grupo", e.target.value)} placeholder="Produção" />
          <datalist id="groups">{[...new Set(hosts.map((h) => h.grupo))].map((g) => <option key={g} value={g} />)}</datalist>
        </Field>
        <Field label="Endereço"><input id="host-address" value={form.endereco} onChange={(e) => set("endereco", e.target.value.trim())} /></Field>
        <Field label="Porta"><input id="host-port" type="number" min={1} max={65535} value={form.porta} onChange={(e) => set("porta", Number(e.target.value))} /></Field>
        <Field label="Usuário"><input id="host-user" value={form.usuario} onChange={(e) => set("usuario", e.target.value.trim())} /></Field>
        <Field label="Autenticação">
          <select id="host-auth" value={form.auth} onChange={(e) => set("auth", e.target.value as Host["auth"])}>
            <option value="agente">Agente SSH</option><option value="chave">Chave privada</option><option value="senha">Senha</option>
          </select>
        </Field>
        {form.auth === "chave" && <>
          <Field label="Arquivo da chave">
            <div className="row-gap">
              <input id="host-key" value={form.chave} onChange={(e) => set("chave", e.target.value)} placeholder="~/.ssh/id_ed25519" />
              <button className="button small" onClick={() => void system.pickFile("Chave privada").then((p) => p && set("chave", p))}>Escolher</button>
            </div>
          </Field>
          <Field label="Certificado (opcional)"><input id="host-cert" value={form.certificado} onChange={(e) => set("certificado", e.target.value)} /></Field>
        </>}
        {form.auth !== "agente" && (
          <Field label={form.auth === "senha" ? "Senha" : "Frase da chave"} hint="Guardada no cofre do sistema. Em branco, mantém a atual.">
            <input id="host-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        )}
        <Field label="Salto (ProxyJump)">
          <select id="host-jump" value={form.salto} onChange={(e) => set("salto", e.target.value)}>
            <option value="">Nenhum</option>
            {hosts.filter((h) => h.id !== form.id).map((h) => <option key={h.id} value={h.id}>{h.nome}</option>)}
          </select>
        </Field>
        <Field label="Etiquetas" hint="Separadas por vírgula">
          <input id="host-tags" value={form.tags.join(", ")} onChange={(e) => set("tags", e.target.value.split(",").map((t) => t.trimStart()))} />
        </Field>
        <Field label="Ícone">
          <select id="host-icon" value={form.icone} onChange={(e) => set("icone", e.target.value)}>
            <option value="">Automático (sistema detectado)</option>
            {[...OS_NAMES, "server", "database", "cloud", "router"].map((n) => <option key={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="Cor da aba">
          <select id="host-color" value={form.cor} onChange={(e) => set("cor", e.target.value)}>
            <option value="">Padrão</option><option value="#ff4132">Vermelho (produção)</option><option value="#e3b341">Amarelo</option>
            <option value="#3fb950">Verde</option><option value="#79c0ff">Azul</option>
          </select>
        </Field>
      </div>
      {status && <p className={status.ok ? "ok" : "error"} role="status">{status.text}</p>}
      {trust && <button className="button" onClick={() => void core.trustHost(trust.host, trust.port, trust.key).then(test)}>Conferi a impressão digital: confiar</button>}
    </Modal>
  );
}
