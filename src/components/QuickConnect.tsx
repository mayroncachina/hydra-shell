// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import { hostTarget, parseSshCommand, targetLabel, type Host, type SshTarget } from "../core";
import { ShellIcon } from "./ShellIcon";
import "./Connections.css";

interface Props {
  hosts: Host[];
  shortcut: string;
  onConnect: (target: SshTarget, title: string, save: boolean, host?: Host) => void;
  onClose: () => void;
}

/** Conexão rápida: digita `usuario@host -p porta` ou escolhe uma conexão salva. */
export function QuickConnect({ hosts, shortcut, onConnect, onClose }: Props) {
  const [text, setText] = useState("");
  const [selected, setSelected] = useState(0);
  const [save, setSave] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseSshCommand(text, hosts), [text, hosts]);
  const matches = useMemo(() => {
    const words = text.toLowerCase().replace(/^ssh\s+/, "").split(/\s+/).filter(Boolean);
    const list = words.length
      ? hosts.filter((h) => {
          const haystack = `${h.name} ${h.user}@${h.address} ${h.group}`.toLowerCase();
          return words.every((w) => haystack.includes(w));
        })
      : hosts;
    return list.slice(0, 8);
  }, [hosts, text]);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setSelected(0), [text]);

  const pick = (host: Host) => onConnect(hostTarget(host, hosts), host.name, false, host);
  const submit = () => {
    // Com uma conexão salva na lista, Enter abre ela; senão, o que foi digitado.
    const host = matches[selected];
    if (host) pick(host);
    else if (parsed) onConnect(parsed, targetLabel(parsed), save);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const count = matches.length;
      if (count) setSelected((s) => (s + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
    }
  };

  const chips: [string, string | number | null | undefined][] = parsed
    ? [
        ["usuário", parsed.user],
        ["host", parsed.host],
        ["porta", parsed.port],
        ["chave", parsed.identityFile?.split(/[\\/]/).pop()],
        ["salto", parsed.jump ? targetLabel(parsed.jump) : null],
      ]
    : [];

  return (
    <div className="dialog-backdrop dialog-backdrop--top" onMouseDown={onClose}>
      <div
        className="quick"
        role="dialog"
        aria-modal="true"
        aria-label="Conexão rápida"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="quick__head">
          <h2>Conexão rápida</h2>
          {shortcut && <kbd>{shortcut}</kbd>}
        </div>
        <label className="quick__input">
          <span>ssh</span>
          <input
            ref={inputRef}
            value={text}
            spellCheck={false}
            autoComplete="off"
            placeholder="usuario@servidor -p 22"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {chips.length > 0 && (
          <div className="quick__chips">
            {chips
              .filter(([, value]) => value)
              .map(([name, value]) => (
                <span key={name} className="chip">
                  {name} <b>{value}</b>
                </span>
              ))}
          </div>
        )}
        {matches.length > 0 && (
          <>
            <div className="quick__section">Conexões salvas</div>
            <ul className="quick__list" role="listbox">
              {matches.map((host, i) => (
                <li
                  key={host.id}
                  role="option"
                  aria-selected={i === selected}
                  className={i === selected ? "quick__item quick__item--selected" : "quick__item"}
                  onMouseEnter={() => setSelected(i)}
                  onClick={() => pick(host)}
                >
                  <ShellIcon icon={host.icon || host.os || "ssh"} />
                  <span className="quick__name">{host.name}</span>
                  <span className="quick__meta">
                    {targetLabel(hostTarget(host))}
                    {host.group && ` · ${host.group}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="quick__foot">
          <label className="check">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
            Salvar em Conexões
          </label>
          <span className="quick__keys">
            <kbd>Enter</kbd> conectar <kbd>↑↓</kbd> escolher <kbd>Esc</kbd> fechar
          </span>
        </div>
      </div>
    </div>
  );
}
