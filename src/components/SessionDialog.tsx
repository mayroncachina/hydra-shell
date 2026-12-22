// SPDX-License-Identifier: GPL-3.0-or-later
// "Personalizar sessão" (docs/telas/PersonalizarSessao.webp): nome com variáveis,
// ícone e cor da aba, só nesta aba ou guardados na conexão (hosts.toml).
import { useRef, useState, type CSSProperties } from "react";
import type { Host } from "../core";
import type { Tab } from "./TabBar";
import { GENERIC_ICONS, ShellIcon, SYSTEM_ICONS, iconName } from "./ShellIcon";
import { CustomIconChoices } from "./CustomIconChoices";
import { NAME_VARIABLES, withName } from "../tabName";
import "./Connections.css";
import "./SessionDialog.css";

export type CustomizeScope = "aba" | "host" | "grupo";

export interface SessionDraft {
  name: string;
  allowTitle: boolean;
  /** "" = automático (o sistema detectado). */
  icon: string;
  /** "" = sem cor. */
  color: string;
}

const COLORS: [string, string][] = [
  ["", "Sem cor"],
  ["#ef4444", "Vermelho"],
  ["#f97316", "Laranja"],
  ["#eab308", "Amarelo"],
  ["#22c55e", "Verde"],
  ["#60a5fa", "Azul"],
  ["#c084fc", "Roxo"],
];

/** Os sistemas da tela; o resto fica na lista completa da conexão. */
const SHOWN_SYSTEMS = ["windows", "macos", "ubuntu", "debian", "fedora", "arch", "alpine", "raspbian", "freebsd"];

interface Props {
  tab: Tab;
  /** A conexão salva da aba (só as do hosts.toml podem guardar). */
  host?: Host;
  /** Ícone automático (o sistema detectado ou o do perfil). */
  autoIcon: string;
  onApply: (draft: SessionDraft, scope: CustomizeScope) => Promise<void> | void;
  onClose: () => void;
}

export function SessionDialog({ tab, host, autoIcon, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<SessionDraft>({
    name: tab.name ?? "",
    allowTitle: Boolean(tab.allowTitle),
    icon: tab.fixedIcon ? tab.icon : "",
    color: tab.color ?? "",
  });
  const savable = host?.source === "hydra";
  const [scope, setScope] = useState<CustomizeScope>(savable ? "host" : "aba");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof SessionDraft>(key: K, value: SessionDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const preview = withName({
    ...tab,
    name: draft.name.trim() || undefined,
    nameBase: tab.autoTitle ?? tab.title,
    autoTitle: tab.autoTitle ?? tab.title,
    allowTitle: false,
    title: tab.autoTitle ?? tab.title,
  });
  const previewIcon = draft.icon || autoIcon;

  const insert = (variable: string) => {
    const input = nameRef.current;
    const start = input?.selectionStart ?? draft.name.length;
    const end = input?.selectionEnd ?? draft.name.length;
    const next = draft.name.slice(0, start) + variable + draft.name.slice(end);
    set("name", next);
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + variable.length, start + variable.length);
    });
  };

  const apply = async (d: SessionDraft) => {
    setBusy(true);
    setError("");
    try {
      await onApply(d, scope);
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const detected = [iconName(autoIcon), host?.osVersion].filter(Boolean).join(" · ");

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog session-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void apply(draft);
        }}
      >
        <div className="dialog__header">
          <div>
            <h2 id="session-dialog-title">Personalizar sessão</h2>
            <p>Nome, ícone e cor da aba. Atalhos: duplo clique na aba ou F2.</p>
          </div>
        </div>

        <div className="host-dialog__body">
          <div className="form-section">Prévia</div>
          <div className="session-preview">
            <span
              className="session-preview__tab"
              data-color={draft.color ? "" : undefined}
              style={draft.color ? ({ "--tab-color": draft.color } as CSSProperties) : undefined}
            >
              <ShellIcon icon={previewIcon} />
              <span>{preview.title}</span>
              {tab.ssh && <small>SSH</small>}
            </span>
          </div>

          <div className="form-section">Nome da sessão</div>
          <input
            ref={nameRef}
            className="mono session-name"
            value={draft.name}
            placeholder={tab.autoTitle ?? tab.title}
            spellCheck={false}
            autoFocus
            maxLength={120}
            aria-label="Nome da sessão"
            onChange={(e) => set("name", e.target.value)}
          />
          <div className="session-vars">
            <span>Inserir variável:</span>
            {NAME_VARIABLES.map((v) => (
              <button key={v} type="button" className="session-chip mono" onClick={() => insert(v)}>
                {v}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={draft.allowTitle} onChange={(e) => set("allowTitle", e.target.checked)} />
            Deixar o programa em execução mudar o título (vim, htop…)
          </label>

          <div className="form-section">Ícone</div>
          <button
            type="button"
            className={`session-auto${draft.icon ? "" : " is-selected"}`}
            aria-pressed={!draft.icon}
            onClick={() => set("icon", "")}
          >
            <ShellIcon icon={autoIcon} />
            <span>
              <b>Automático</b>
              <small>{tab.ssh ? `Detectado ao conectar: ${detected}` : `Do perfil: ${detected}`}</small>
            </span>
            <em>recomendado</em>
          </button>
          <div className="session-icons__label">Sistemas</div>
          <div className="session-icons" role="radiogroup" aria-label="Sistemas">
            {SYSTEM_ICONS.filter(([id]) => SHOWN_SYSTEMS.includes(id)).map(([id, label]) => (
              <IconChoice key={id} id={id} label={label} selected={draft.icon === id} onPick={() => set("icon", id)} />
            ))}
          </div>
          <div className="session-icons__label">Genéricos</div>
          <div className="session-icons" role="radiogroup" aria-label="Genéricos">
            {GENERIC_ICONS.map(([id, label]) => (
              <IconChoice key={id} id={id} label={label} selected={draft.icon === id} onPick={() => set("icon", id)} />
            ))}
          </div>
          <div className="session-icons__label">Seus ícones</div>
          <div className="session-icons" role="radiogroup" aria-label="Seus ícones">
            <CustomIconChoices
              selected={draft.icon}
              itemClass="session-icon"
              withLabel
              onPick={(id) => set("icon", id)}
            />
          </div>

          <div className="form-section">Cor da aba</div>
          <div className="session-colors" role="radiogroup" aria-label="Cor da aba">
            {COLORS.map(([color, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={draft.color === color}
                aria-label={label}
                title={label}
                className={`session-color${draft.color === color ? " is-selected" : ""}${color ? "" : " session-color--none"}`}
                style={color ? { background: color } : undefined}
                onClick={() => set("color", color)}
              />
            ))}
            <small>Dica: vermelho para produção evita comando no servidor errado.</small>
          </div>

          <div className="form-section">Aplicar a</div>
          <div className="session-scope" role="radiogroup" aria-label="Aplicar a">
            <label className="check">
              <input type="radio" name="scope" checked={scope === "aba"} onChange={() => setScope("aba")} />
              Só esta aba (até fechar)
            </label>
            <label className={`check${savable ? "" : " is-disabled"}`}>
              <input
                type="radio"
                name="scope"
                disabled={!savable}
                checked={scope === "host"}
                onChange={() => setScope("host")}
              />
              {savable ? `Sempre que abrir o host ${host.name}` : "Sempre que abrir esta conexão (só conexões salvas)"}
            </label>
            {savable && host.group && (
              <label className="check">
                <input type="radio" name="scope" checked={scope === "grupo"} onChange={() => setScope("grupo")} />
                Todos os hosts do grupo {host.group}
              </label>
            )}
          </div>
          {error && <p className="req__error">{error}</p>}
        </div>

        <div className="dialog__footer">
          <button
            type="button"
            className="dialog__button dialog__button--quiet"
            disabled={busy}
            onClick={() => void apply({ name: "", allowTitle: false, icon: "", color: "" })}
          >
            Restaurar padrão
          </button>
          <button type="button" className="dialog__button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="dialog__button dialog__button--danger" disabled={busy}>
            Aplicar
          </button>
        </div>
      </form>
    </div>
  );
}

function IconChoice({
  id,
  label,
  selected,
  onPick,
}: {
  id: string;
  label: string;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={`session-icon${selected ? " is-selected" : ""}`}
      onClick={onPick}
    >
      <ShellIcon icon={id} />
      <span>{label}</span>
    </button>
  );
}
