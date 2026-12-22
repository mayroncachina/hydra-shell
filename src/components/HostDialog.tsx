// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { hostTarget, testSshConnection, type Host, type SshTestResult } from "../core";
import { ShellIcon } from "./ShellIcon";
import { CustomIconChoices } from "./CustomIconChoices";
import "./Connections.css";

/** Ícones que dá para escolher à mão (vazio = o do sistema detectado). */
const ICONS = [
  "ubuntu",
  "debian",
  "fedora",
  "centos",
  "rhel",
  "rocky",
  "almalinux",
  "alpine",
  "arch",
  "opensuse",
  "linuxmint",
  "kali",
  "raspbian",
  "freebsd",
  "macos",
  "windows",
  "linux",
  "ssh",
];

interface Props {
  initial: Host;
  groups: string[];
  /** Nomes das outras conexões, para escolher o jump host. */
  jumpChoices: string[];
  /** Todas as conexões, para resolver o jump host no teste. */
  hosts: Host[];
  onSave: (host: Host, connect: boolean) => Promise<void>;
  onDelete?: (host: Host) => Promise<void>;
  onClose: () => void;
}

/** Nova conexão SSH, ou edição de uma salva no hosts.toml. */
export function HostDialog({ initial, groups, jumpChoices, hosts, onSave, onDelete, onClose }: Props) {
  const [host, setHost] = useState<Host>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<SshTestResult | "testando" | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const editing = initial.source === "hydra" && initial.id !== "";
  const fromSshConfig = initial.source === "ssh_config";

  useEffect(() => firstRef.current?.focus(), []);

  const set = <K extends keyof Host>(key: K, value: Host[K]) => {
    setHost((h) => ({ ...h, [key]: value }));
    setTest(null);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  };

  const runTest = () => {
    setTest("testando");
    testSshConnection(hostTarget(host, hosts))
      .then(setTest)
      .catch((e) => setTest({ ok: false, message: String(e), detail: "", millis: 0, info: null }));
  };

  const submit = (connect: boolean) => {
    // Sem nome, usa o endereço.
    const name = host.name.trim() || host.address.trim();
    void run(() => onSave({ ...host, name }, connect));
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog host-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="host-dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit(true);
        }}
      >
        <div className="dialog__header">
          <div>
            <h2 id="host-dialog-title">{editing ? `Editar “${initial.name}”` : "Nova conexão SSH"}</h2>
            <p>
              {fromSshConfig
                ? "Veio do ~/.ssh/config. Ao salvar, uma cópia vai para as conexões do Hydra Shell."
                : "Fica no hosts.toml, sem senhas. Senhas vão para o cofre do sistema."}
            </p>
          </div>
        </div>

        <div className="host-dialog__body">
          <div className="form-section">Identificação</div>
          <div className="form-row">
            <label className="field">
              Nome
              <input
                ref={firstRef}
                value={host.name}
                placeholder="prod-api-01"
                onChange={(e) => set("name", e.target.value)}
              />
            </label>
            <label className="field">
              Grupo
              <input
                value={host.group}
                list="host-groups"
                placeholder="Produção"
                onChange={(e) => set("group", e.target.value)}
              />
              <datalist id="host-groups">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="field">
            Ícone
            <div className="icon-picker" role="radiogroup" aria-label="Ícone">
              <button
                type="button"
                role="radio"
                aria-checked={!host.icon}
                className={`icon-picker__item icon-picker__auto${host.icon ? "" : " is-selected"}`}
                title={host.os ? `Automático (${host.os})` : "Automático: o do sistema do servidor"}
                onClick={() => set("icon", "")}
              >
                auto
              </button>
              {ICONS.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  role="radio"
                  aria-checked={host.icon === icon}
                  className={`icon-picker__item${host.icon === icon ? " is-selected" : ""}`}
                  title={icon}
                  onClick={() => set("icon", icon)}
                >
                  <ShellIcon icon={icon} />
                </button>
              ))}
              <CustomIconChoices
                selected={host.icon ?? ""}
                itemClass="icon-picker__item"
                onPick={(id) => set("icon", id)}
              />
            </div>
          </div>

          <div className="form-section">Servidor</div>
          <div className="form-row form-row--server">
            <label className="field">
              Host ou IP
              <input
                className="mono"
                value={host.address}
                required
                spellCheck={false}
                placeholder="10.0.3.20"
                onChange={(e) => set("address", e.target.value)}
              />
            </label>
            <label className="field">
              Porta
              <input
                className="mono"
                inputMode="numeric"
                value={host.port ?? ""}
                placeholder="22"
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "").slice(0, 5);
                  set("port", digits ? Number(digits) : null);
                }}
              />
            </label>
            <label className="field">
              Usuário
              <input
                className="mono"
                value={host.user}
                spellCheck={false}
                placeholder="deploy"
                onChange={(e) => set("user", e.target.value)}
              />
            </label>
          </div>

          <div className="form-section">Autenticação</div>
          <label className="field">
            Chave privada (opcional)
            <input
              className="mono"
              value={host.identityFile}
              spellCheck={false}
              placeholder="~/.ssh/id_ed25519"
              onChange={(e) => set("identityFile", e.target.value)}
            />
          </label>
          <div className="form-section">Rede</div>
          <label className="field">
            Jump host (ProxyJump, opcional)
            <input
              className="mono"
              value={host.jump}
              list="host-jumps"
              spellCheck={false}
              placeholder="bastion-01 ou usuario@salto:22"
              onChange={(e) => set("jump", e.target.value)}
            />
            <datalist id="host-jumps">
              {jumpChoices.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <p className="form-note">
            Ao conectar, tenta o agente SSH, depois a chave (ou as padrão de ~/.ssh) e por fim a senha. Senha e senha da
            chave são pedidas no próprio terminal.
          </p>
          {error && <p className="form-error">{error}</p>}
          {test && test !== "testando" && (
            <div className={`host-test ${test.ok ? "host-test--ok" : "host-test--fail"}`} role="status">
              <span>
                ● {test.message}
                {test.ok && test.info?.os ? ` Sistema: ${test.info.os} ${test.info.osVersion}`.trimEnd() + "." : ""}
              </span>
              {test.detail && (
                <details>
                  <summary>Detalhes</summary>
                  <pre>{test.detail}</pre>
                </details>
              )}
            </div>
          )}
        </div>

        <div className="dialog__footer">
          {editing && onDelete && (
            <button
              type="button"
              className="dialog__button dialog__button--quiet"
              disabled={busy}
              onClick={() => void run(() => onDelete(initial))}
            >
              Excluir
            </button>
          )}
          <button
            type="button"
            className="dialog__button"
            disabled={busy || test === "testando" || !host.address.trim()}
            onClick={runTest}
          >
            {test === "testando" ? "Testando…" : "Testar conexão"}
          </button>
          <span className="dialog__hint" />
          <button type="button" className="dialog__button" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="dialog__button" disabled={busy} onClick={() => submit(false)}>
            Salvar
          </button>
          <button type="submit" className="dialog__button dialog__button--danger" disabled={busy}>
            Salvar e conectar
          </button>
        </div>
      </form>
    </div>
  );
}
