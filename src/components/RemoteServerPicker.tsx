// SPDX-License-Identifier: GPL-3.0-or-later
// Escolher um servidor remoto para ver pelo SSH: uma conexão salva ou um servidor novo
// (usuário, IP e porta), que fica salvo nas conexões.
import { useEffect, useRef, useState } from "react";
import type { Host } from "../core";
import { ShellIcon } from "./ShellIcon";
import "./RemoteServerPicker.css";

export interface NewServer {
  user: string;
  address: string;
  port: number | null;
}

interface Props {
  /** Conexões salvas que ainda não estão abertas. */
  hosts: Host[];
  onPick: (host: Host) => void;
  onSaveServer: (server: NewServer) => Promise<Host>;
  onClose: () => void;
}

export function RemoteServerPicker({ hosts, onPick, onSaveServer, onClose }: Props) {
  const [adding, setAdding] = useState(hosts.length === 0);
  const [server, setServer] = useState({ user: "", address: "", port: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (adding) addressRef.current?.focus();
  }, [adding]);
  // Clicar fora fecha.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);

  const save = async () => {
    const address = server.address.trim();
    const port = server.port ? Number(server.port) : null;
    if (!address) {
      setError("Informe o IP ou o endereço do servidor.");
      return;
    }
    if (port !== null && (port < 1 || port > 65535)) {
      setError("Porta SSH inválida (1 a 65535).");
      return;
    }
    setBusy(true);
    try {
      onPick(await onSaveServer({ user: server.user.trim(), address, port }));
    } catch (err) {
      setBusy(false);
      setError(`Não deu para salvar a conexão: ${String(err)}`);
    }
  };

  return (
    <div
      ref={rootRef}
      className="remote-picker"
      role="dialog"
      aria-label="Adicionar servidor remoto"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {!adding ? (
        <>
          <p className="remote-picker__title">Conexões salvas</p>
          <ul className="remote-picker__list">
            {hosts.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => onPick(h)}>
                  <ShellIcon icon={h.icon || h.os || "ssh"} />
                  <span>{h.name}</span>
                  <small>{h.user ? `${h.user}@${h.address}` : h.address}</small>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="remote-picker__new" onClick={() => setAdding(true)}>
            + Novo servidor
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="remote-picker__title">Novo servidor</p>
          <div className="remote-picker__fields">
            <label className="field">
              Usuário
              <input
                placeholder="root"
                spellCheck={false}
                value={server.user}
                onChange={(e) => setServer({ ...server, user: e.target.value })}
              />
            </label>
            <label className="field">
              IP ou endereço
              <input
                ref={addressRef}
                placeholder="192.168.0.10"
                spellCheck={false}
                value={server.address}
                onChange={(e) => setServer({ ...server, address: e.target.value })}
              />
            </label>
            <label className="field">
              Porta SSH
              <input
                inputMode="numeric"
                placeholder="22"
                value={server.port}
                onChange={(e) => setServer({ ...server, port: e.target.value.replace(/\D/g, "") })}
              />
            </label>
          </div>
          <p className="form-note">
            Fica salvo nas suas conexões. A senha, se pedir, é perguntada no terminal ao conectar.
          </p>
          {error && <p className="form-error">{error}</p>}
          <div className="remote-picker__actions">
            {hosts.length > 0 && (
              <button type="button" className="dialog__button" onClick={() => setAdding(false)}>
                Voltar
              </button>
            )}
            <button type="submit" className="dialog__button dialog__button--danger" disabled={busy}>
              Conectar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
