// SPDX-License-Identifier: GPL-3.0-or-later
// Gravações de sessão, como em docs/telas/Gravacoes.webp: lista por dia, player com linha do
// tempo e marcas nos comandos, exportar .cast e copiar o texto. As regras dizem quais
// conexões gravam sozinhas e por quantos dias as gravações ficam.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  recordingDelete,
  recordingExport,
  recordingList,
  recordingMark,
  recordingRead,
  recordingStart,
  recordingStop,
  setConfigValue,
  type Cast,
  type RecordingInfo,
} from "../core";
import type { TerminalAppearance } from "./TerminalView";
import { terminalFontStack } from "../theme/terminal";
import { ShellIcon } from "./ShellIcon";
import "./RecordingsPage.css";

/** Uma aba com sessão aberta, que pode ser gravada. */
export interface RecordPlace {
  key: string;
  sessionId: string;
  title: string;
  host: string;
  icon: string;
  /** Grupo da conexão salva (as regras gravam por grupo). */
  group?: string;
  size: { cols: number; rows: number };
}

/** Estado das gravações, que vive no App (gravar não depende da página aberta). */
export function useRecordings(places: RecordPlace[], groups: string[]) {
  /** Sessão → gravação em andamento. */
  const [active, setActive] = useState<Record<string, string>>({});
  const [list, setList] = useState<RecordingInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    recordingList()
      .then((items) => {
        setList(items);
        const next: Record<string, string> = {};
        for (const r of items) if (r.sessionId) next[r.sessionId] = r.id;
        setActive(next);
      })
      .catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);

  // Aba fechada: o núcleo já parou a gravação dela.
  const sessionIds = places.map((p) => p.sessionId).join(",");
  useEffect(() => {
    const open = new Set(sessionIds.split(","));
    setActive((a) => {
      const gone = Object.keys(a).filter((s) => !open.has(s));
      if (gone.length === 0) return a;
      const next = { ...a };
      for (const s of gone) delete next[s];
      return next;
    });
  }, [sessionIds]);

  const start = useCallback(async (place: RecordPlace) => {
    try {
      const info = await recordingStart(
        place.sessionId,
        place.title,
        place.host,
        place.icon,
        place.size.cols,
        place.size.rows,
      );
      setActive((a) => ({ ...a, [place.sessionId]: info.id }));
      setList((l) => [info, ...l.filter((r) => r.id !== info.id)]);
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const stop = useCallback(
    async (sessionId: string) => {
      await recordingStop(sessionId).catch(() => {});
      setActive((a) => {
        const { [sessionId]: _, ...rest } = a;
        return rest;
      });
      refresh();
    },
    [refresh],
  );

  const mark = useCallback(
    (sessionId: string, command: string) => {
      if (active[sessionId]) recordingMark(sessionId, command).catch(() => {});
    },
    [active],
  );

  // Regras: conexões dos grupos escolhidos gravam assim que conectam (uma vez por sessão).
  const tried = useRef(new Set<string>());
  const groupKey = groups.join("\n");
  useEffect(() => {
    const wanted = new Set(groupKey.split("\n").filter(Boolean));
    for (const p of places) {
      if (!p.group || !wanted.has(p.group) || tried.current.has(p.sessionId)) continue;
      tried.current.add(p.sessionId);
      if (!active[p.sessionId]) void start(p);
    }
  }, [places, groupKey, active, start]);

  return { active, list, error, refresh, start, stop, mark, count: Object.keys(active).length };
}

export type Recordings = ReturnType<typeof useRecordings>;

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function minutes(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function dayGroup(started: number, now: Date): string {
  const day = new Date(started * 1000);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  if (started >= start) return "Hoje";
  if (started >= start - 86400) return "Ontem";
  if (started >= start - 6 * 86400) return "Esta semana";
  return day.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

function when(r: RecordingInfo, group: string) {
  const d = new Date(r.started * 1000);
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (r.sessionId) return `desde ${time}`;
  if (group === "Hoje") return time;
  if (group === "Ontem") return `ontem ${time}`;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

interface Props {
  recordings: Recordings;
  places: RecordPlace[];
  activeKey: string | null;
  appearance: TerminalAppearance;
  rules: { groups: string[]; days: number };
  hostGroups: string[];
  /** Abrir esta gravação neste segundo (vem da busca); `n` muda a cada pedido. */
  focus?: { id: string; at: number; n: number } | null;
  onClose: () => void;
}

export function RecordingsPage({
  recordings,
  places,
  activeKey,
  appearance,
  rules,
  hostGroups,
  focus,
  onClose,
}: Props) {
  const { list, active, refresh } = recordings;
  const [selected, setSelected] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (focus) setSelected(focus.id);
  }, [focus]);

  const current = list.find((r) => r.id === selected) ?? list[0] ?? null;
  const startAt = focus && current?.id === focus.id ? focus.at : undefined;
  const groups = useMemo(() => {
    const now = new Date();
    const out: { label: string; items: RecordingInfo[] }[] = [];
    for (const r of list) {
      const label = dayGroup(r.started, now);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(r);
      else out.push({ label, items: [r] });
    }
    return out;
  }, [list]);

  const here = places.find((p) => p.key === activeKey) ?? null;
  const recordingCount = recordings.count;

  return (
    <section
      className="recs"
      role="region"
      aria-label="Gravações de sessão"
      onKeyDown={(e) => e.key === "Escape" && (rulesOpen ? setRulesOpen(false) : onClose())}
    >
      <header className="recs__head">
        <div>
          <h1>Gravações de sessão</h1>
          <p>
            {rules.groups.length > 0
              ? `Conexões em ${rules.groups.join(", ")} são gravadas automaticamente. `
              : "Nenhuma conexão grava sozinha. "}
            {rules.days > 0
              ? `Ficam neste computador por ${rules.days} dias.`
              : "Ficam neste computador até você apagar."}
          </p>
        </div>
        <div className="recs__head-actions">
          {recordingCount > 0 && (
            <span className="recs__live">
              gravando {recordingCount === 1 ? "1 aba" : `${recordingCount} abas`} agora
            </span>
          )}
          {here &&
            (active[here.sessionId] ? (
              <button className="row-btn" onClick={() => void recordings.stop(here.sessionId)}>
                Parar a gravação de {here.title}
              </button>
            ) : (
              <button className="row-btn" onClick={() => void recordings.start(here)}>
                Gravar {here.title}
              </button>
            ))}
          <button className="row-btn" onClick={() => setRulesOpen(!rulesOpen)}>
            Regras de gravação…
          </button>
          <button className="files__close" aria-label="Fechar as gravações" title="Fechar (Esc)" onClick={onClose}>
            ×
          </button>
        </div>
        {rulesOpen && <Rules rules={rules} hostGroups={hostGroups} onClose={() => setRulesOpen(false)} />}
      </header>
      {(recordings.error || error) && <p className="files__error recs__error">{recordings.error || error}</p>}
      <div className="recs__body">
        <nav className="recs__list" aria-label="Gravações">
          {groups.length === 0 && (
            <p className="recs__empty">
              Nenhuma gravação ainda. Use “Gravar” acima com uma aba aberta, ou escolha nas regras quais grupos de
              conexões gravam sozinhos.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.label}>
              <h2>{g.label}</h2>
              {g.items.map((r) => (
                <button
                  key={r.id}
                  className={`recs__item${current?.id === r.id ? " is-selected" : ""}`}
                  aria-current={current?.id === r.id}
                  onClick={() => setSelected(r.id)}
                >
                  <ShellIcon icon={r.icon} />
                  <span className="recs__item-text">
                    <b>
                      {r.title || r.host}
                      {r.sessionId && <span className="recs__chip">gravando</span>}
                    </b>
                    <small>
                      {r.title !== r.host && `${r.host} `}
                      {when(r, g.label)}
                      {!r.sessionId && ` · ${minutes(r.duration)}`}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        {current ? (
          <Player
            key={`${current.id}-${current.sessionId ? "ao-vivo" : "fim"}-${startAt !== undefined ? focus?.n : ""}`}
            rec={current}
            startAt={startAt}
            appearance={appearance}
            onExport={async () => {
              try {
                setInfo(`Salvo em ${await recordingExport(current.id)}`);
                setError(null);
              } catch (err) {
                setError(String(err));
              }
            }}
            onDelete={async () => {
              if (!confirm(`Apagar a gravação “${current.title || current.host}”? Não dá para desfazer.`)) return;
              try {
                await recordingDelete(current.id);
                setSelected(null);
                refresh();
              } catch (err) {
                setError(String(err));
              }
            }}
            onStop={current.sessionId ? () => void recordings.stop(current.sessionId!) : undefined}
            info={info}
          />
        ) : (
          <div className="recs__player recs__player--empty" />
        )}
      </div>
    </section>
  );
}

function Rules({
  rules,
  hostGroups,
  onClose,
}: {
  rules: { groups: string[]; days: number };
  hostGroups: string[];
  onClose: () => void;
}) {
  const [groups, setGroups] = useState(rules.groups);
  const [days, setDays] = useState(String(rules.days));
  const [error, setError] = useState<string | null>(null);
  const options = Array.from(new Set([...hostGroups.filter(Boolean), ...rules.groups])).sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );

  const save = async () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 0 || n > 3650) {
      setError("Dias: um número de 0 a 3650 (0 = guardar até apagar).");
      return;
    }
    try {
      await setConfigValue("gravacao", "grupos", groups);
      await setConfigValue("gravacao", "dias", n);
      onClose();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="recs__rules" role="dialog" aria-label="Regras de gravação">
      <h2>Regras de gravação</h2>
      <p className="tunnels__muted">Gravar sozinho ao conectar nas conexões salvas destes grupos:</p>
      <div className="recs__groups">
        {options.length === 0 && <span className="tunnels__muted">Nenhum grupo de conexões salvas.</span>}
        {options.map((g) => (
          <label key={g} className="recs__group">
            <input
              type="checkbox"
              checked={groups.includes(g)}
              onChange={(e) => setGroups(e.target.checked ? [...groups, g] : groups.filter((x) => x !== g))}
            />
            {g}
          </label>
        ))}
      </div>
      <label className="tunnels__field">
        <span>Guardar por quantos dias (0 = até apagar)</span>
        <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
      </label>
      <p className="tunnels__muted">
        Só o que aparece na tela é gravado. O que você digita não entra, então senhas que o servidor não mostra ficam de
        fora.
      </p>
      {error && <p className="files__error">{error}</p>}
      <div className="recs__rules-actions">
        <button className="row-btn" onClick={onClose}>
          Cancelar
        </button>
        <button className="tunnels__create" onClick={() => void save()}>
          Salvar
        </button>
      </div>
    </div>
  );
}

const SPEEDS = [0.5, 1, 1.5, 2, 4, 8];
/** Pausas maiores que isso são puladas ao tocar. */
const MAX_IDLE = 2;

function Player({
  rec,
  startAt,
  appearance,
  onExport,
  onDelete,
  onStop,
  info,
}: {
  rec: RecordingInfo;
  /** Segundo em que começa (um comando achado na busca). */
  startAt?: number;
  appearance: TerminalAppearance;
  onExport: () => void;
  onDelete: () => void;
  onStop?: () => void;
  info: string | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [cast, setCast] = useState<Cast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [copied, setCopied] = useState(false);
  /** Próximo evento a escrever e o tempo já mostrado. */
  const cursor = useRef({ index: 0, time: 0 });

  /** A gravação pode ser mais larga que o espaço: diminui o desenho até caber. */
  const fit = useCallback(() => {
    const el = host.current;
    const screen = el?.querySelector<HTMLElement>(".xterm-screen");
    const box = el?.parentElement;
    if (!el || !screen || !box) return;
    const scale = Math.min(
      1,
      (box.clientWidth - 32) / screen.offsetWidth,
      (box.clientHeight - 28) / screen.offsetHeight,
    );
    el.style.transform = `scale(${Math.max(0.3, scale)})`;
  }, []);
  useEffect(() => {
    const box = host.current?.parentElement;
    if (!box) return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [fit]);

  const load = useCallback(() => {
    recordingRead(rec.id)
      .then((c) => {
        setCast(c);
        setError(null);
      })
      .catch((err) => setError(String(err)));
  }, [rec.id]);
  useEffect(load, [load]);

  const duration = cast?.events.length ? cast.events[cast.events.length - 1][0] : 0;
  const marks = useMemo(() => (cast ? cast.events.filter((e) => e[1] === "m") : []), [cast]);

  // Terminal só de leitura, do tamanho em que a sessão foi gravada.
  useEffect(() => {
    if (!host.current || !cast) return;
    const term = new Terminal({
      cols: cast.width,
      rows: cast.height,
      fontFamily: terminalFontStack(appearance.fontFamily),
      fontSize: appearance.fontSize,
      theme: appearance.theme,
      disableStdin: true,
      cursorBlink: false,
      scrollback: 5000,
      allowProposedApi: true,
    });
    term.open(host.current);
    termRef.current = term;
    fit();
    cursor.current = { index: 0, time: 0 };
    // Uma gravação que acabou abre no fim (como ficou a tela); a em andamento, no começo.
    seekTo(startAt ?? (rec.sessionId ? 0 : Number.MAX_SAFE_INTEGER));
    return () => {
      term.dispose();
      termRef.current = null;
    };
  }, [cast]);

  /** Escreve os eventos até o tempo `t` (a partir de onde parou). */
  const advance = useCallback(
    (t: number) => {
      const term = termRef.current;
      if (!term || !cast) return;
      let out = "";
      const c = cursor.current;
      while (c.index < cast.events.length && cast.events[c.index][0] <= t) {
        const [, kind, data] = cast.events[c.index];
        if (kind === "o") out += data;
        else if (kind === "r") {
          const [cols, rows] = data.split("x").map(Number);
          if (out) term.write(out);
          out = "";
          if (cols > 0 && rows > 0) {
            term.resize(cols, rows);
            requestAnimationFrame(fit);
          }
        }
        c.index++;
      }
      if (out) term.write(out);
      c.time = t;
    },
    [cast],
  );

  const seekTo = useCallback(
    (t: number) => {
      const term = termRef.current;
      if (!term || !cast) return;
      const target = Math.min(Math.max(0, t), duration);
      if (target < cursor.current.time) {
        term.reset();
        term.resize(cast.width, cast.height);
        requestAnimationFrame(fit);
        cursor.current = { index: 0, time: 0 };
      }
      advance(target);
      setPos(target);
    },
    [cast, duration, advance],
  );

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      let t = cursor.current.time + dt;
      const next = cast?.events[cursor.current.index];
      if (next && next[0] - cursor.current.time > MAX_IDLE) t = Math.max(t, next[0] - 0.2);
      if (t >= duration) {
        advance(duration);
        setPos(duration);
        setPlaying(false);
        return;
      }
      advance(t);
      setPos(t);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, cast, duration, advance]);

  const play = () => {
    if (pos >= duration) seekTo(0);
    setPlaying(!playing);
  };

  const copyText = async () => {
    if (!cast) return;
    const term = new Terminal({ cols: cast.width, rows: cast.height, scrollback: 100000, allowProposedApi: true });
    let out = "";
    for (const [, kind, data] of cast.events) {
      if (kind === "o") out += data;
      else if (kind === "r") {
        const [cols, rows] = data.split("x").map(Number);
        await new Promise<void>((done) => term.write(out, done));
        out = "";
        if (cols > 0 && rows > 0) term.resize(cols, rows);
      }
    }
    await new Promise<void>((done) => term.write(out, done));
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      if (!line) continue;
      if (line.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true);
      else lines.push(line.translateToString(true));
    }
    term.dispose();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    await writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const track = useRef<HTMLDivElement>(null);
  const seekFromPointer = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || !duration) return;
    seekTo(((clientX - box.left) / box.width) * duration);
  };

  return (
    <div className="recs__player">
      <div className="recs__player-head">
        <h2>
          {rec.title || rec.host}
          {rec.host && rec.title !== rec.host && <span> · {rec.host}</span>}
        </h2>
        <div className="recs__player-actions">
          {onStop && (
            <button className="row-btn" onClick={onStop}>
              Parar gravação
            </button>
          )}
          {rec.sessionId && (
            <button className="row-btn" onClick={load} title="Carregar o que foi gravado até agora">
              Atualizar
            </button>
          )}
          <button className="row-btn" onClick={onExport}>
            Exportar .cast
          </button>
          <button className="row-btn" onClick={() => void copyText()} disabled={!cast}>
            {copied ? "Copiado" : "Copiar texto"}
          </button>
          {!rec.sessionId && (
            <button className="row-btn" onClick={onDelete}>
              Apagar
            </button>
          )}
        </div>
      </div>
      {info && <p className="recs__info">{info}</p>}
      {error && <p className="files__error">{error}</p>}
      <div className="recs__screen" style={{ background: appearance.theme.background }}>
        <span className="recs__badge">
          {clock(pos)} · {speed.toLocaleString("pt-BR")}×
        </span>
        <div ref={host} className="recs__term" />
      </div>
      <div className="recs__controls">
        <button
          className="recs__play"
          aria-label={playing ? "Pausar" : "Tocar"}
          onClick={play}
          disabled={!cast || duration === 0}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <span className="recs__time">{clock(pos)}</span>
        <div
          ref={track}
          className="recs__track"
          role="slider"
          aria-label="Posição na gravação"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={clock(pos)}
          tabIndex={0}
          onPointerDown={(e) => seekFromPointer(e.clientX)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seekTo(pos + 5);
            else if (e.key === "ArrowLeft") seekTo(pos - 5);
            else if (e.key === " ") {
              e.preventDefault();
              play();
            }
          }}
        >
          <span className="recs__fill" style={{ width: duration ? `${(pos / duration) * 100}%` : 0 }} />
          {marks.map((m, i) => (
            <button
              key={i}
              className="recs__mark"
              style={{ left: `${(m[0] / (duration || 1)) * 100}%` }}
              title={`${clock(m[0])}  ${m[2]}`}
              aria-label={`Ir para o comando ${m[2]}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => seekTo(m[0])}
            />
          ))}
        </div>
        <span className="recs__time">{clock(duration)}</span>
        <select
          className="recs__speed"
          aria-label="Velocidade"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s.toLocaleString("pt-BR")}×
            </option>
          ))}
        </select>
      </div>
      <div className="recs__legend">
        <span>
          <i className="recs__legend-cmd" /> comando
        </span>
        <span>
          Clique numa marca para pular até o comando · pausas longas são puladas · o que se digita não é gravado
        </span>
      </div>
    </div>
  );
}
