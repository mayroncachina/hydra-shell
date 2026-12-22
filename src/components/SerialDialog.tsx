// SPDX-License-Identifier: GPL-3.0-or-later
// Nova conexão serial: escolher a porta e como falar com o aparelho. Lembra a última escolha.
import { useCallback, useEffect, useRef, useState } from "react";
import { SERIAL_BAUDS, serialPorts, type SerialOptions, type SerialPortInfo } from "../core";
import "./Connections.css";

const STORE = "hydra.serial";

const DEFAULTS: SerialOptions = {
  port: "",
  baud: 115200,
  dataBits: 8,
  parity: "nenhuma",
  stopBits: 1,
  flow: "nenhum",
  enter: "cr",
  echo: false,
};

function load(): SerialOptions {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<SerialOptions>) };
  } catch {
    return DEFAULTS;
  }
}

interface Props {
  onOpen: (options: SerialOptions) => void;
  onClose: () => void;
}

export function SerialDialog({ onOpen, onClose }: Props) {
  const [opts, setOpts] = useState<SerialOptions>(load);
  const [ports, setPorts] = useState<SerialPortInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLSelectElement>(null);

  const set = <K extends keyof SerialOptions>(key: K, value: SerialOptions[K]) =>
    setOpts((o) => ({ ...o, [key]: value }));

  const refresh = useCallback(() => {
    serialPorts()
      .then((list) => {
        setPorts(list);
        setError(null);
        // Sem porta escolhida (ou a de antes sumiu): fica com a primeira.
        setOpts((o) => (list.some((p) => p.name === o.port) ? o : { ...o, port: list[0]?.name ?? "" }));
      })
      .catch((err) => setError(String(err)));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => firstRef.current?.focus(), [ports]);

  const submit = () => {
    if (!opts.port) {
      setError("Escolha uma porta. Se o aparelho acabou de ser ligado, clique em Atualizar.");
      return;
    }
    localStorage.setItem(STORE, JSON.stringify(opts));
    onOpen(opts);
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog host-dialog serial-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="serial-dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="dialog__header">
          <div>
            <h2 id="serial-dialog-title">Conexão serial</h2>
            <p>Console de roteadores, switches, placas e outros aparelhos ligados por cabo serial ou USB.</p>
          </div>
        </div>

        <div className="host-dialog__body">
          <div className="form-row serial-dialog__port">
            <label className="field">
              Porta
              <select ref={firstRef} value={opts.port} onChange={(e) => set("port", e.target.value)}>
                {ports === null && <option value="">Procurando…</option>}
                {ports?.length === 0 && <option value="">Nenhuma porta encontrada</option>}
                {ports?.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.description ? `${p.name} · ${p.description}` : p.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="dialog__button serial-dialog__refresh" onClick={refresh}>
              Atualizar
            </button>
          </div>

          <div className="form-row">
            <label className="field">
              Velocidade (baud)
              <select value={opts.baud} onChange={(e) => set("baud", Number(e.target.value))}>
                {SERIAL_BAUDS.map((b) => (
                  <option key={b} value={b}>
                    {b.toLocaleString("pt-BR")}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              O Enter manda
              <select value={opts.enter} onChange={(e) => set("enter", e.target.value as SerialOptions["enter"])}>
                <option value="cr">CR (\r), o mais comum</option>
                <option value="crlf">CR LF (\r\n)</option>
                <option value="lf">LF (\n)</option>
              </select>
            </label>
          </div>

          <div className="form-section">Formato</div>
          <div className="form-row serial-dialog__format">
            <label className="field">
              Bits de dados
              <select
                value={opts.dataBits}
                onChange={(e) => set("dataBits", Number(e.target.value) as SerialOptions["dataBits"])}
              >
                {[8, 7, 6, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Paridade
              <select value={opts.parity} onChange={(e) => set("parity", e.target.value as SerialOptions["parity"])}>
                <option value="nenhuma">Nenhuma</option>
                <option value="par">Par</option>
                <option value="impar">Ímpar</option>
              </select>
            </label>
            <label className="field">
              Bits de parada
              <select
                value={opts.stopBits}
                onChange={(e) => set("stopBits", Number(e.target.value) as SerialOptions["stopBits"])}
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
            </label>
            <label className="field">
              Controle de fluxo
              <select value={opts.flow} onChange={(e) => set("flow", e.target.value as SerialOptions["flow"])}>
                <option value="nenhum">Nenhum</option>
                <option value="hardware">Hardware (RTS/CTS)</option>
                <option value="software">Software (XON/XOFF)</option>
              </select>
            </label>
          </div>

          <label className="check">
            <input type="checkbox" checked={opts.echo} onChange={(e) => set("echo", e.target.checked)} />
            Mostrar o que eu digito (para aparelhos que não devolvem o eco)
          </label>

          <p className="form-note">
            A maioria dos aparelhos usa 115.200 ou 9.600, 8N1, sem controle de fluxo. A porta fica presa a esta aba até
            você fechar.
          </p>
          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="dialog__footer">
          <span className="dialog__hint" />
          <button type="button" className="dialog__button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="dialog__button dialog__button--danger" disabled={!opts.port}>
            Conectar
          </button>
        </div>
      </form>
    </div>
  );
}
