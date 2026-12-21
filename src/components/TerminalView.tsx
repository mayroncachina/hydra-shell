// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import {
  openSession,
  type ConnectionState,
  type DockerSession,
  type RemoteInfo,
  type SshTarget,
  type TerminalSession,
} from "../core";

export interface TerminalAppearance {
  fontFamily: string;
  fontSize: number;
  cursor: string;
  scrollback: number;
  theme: ITheme;
}

export interface TerminalHandle {
  term: Terminal;
  session: TerminalSession;
  renderer: "webgl" | "dom";
}

interface Props {
  shellId: string;
  /** Sessão SSH no lugar do shell local. Lido só ao abrir a aba. */
  ssh?: SshTarget;
  docker?: DockerSession;
  active: boolean;
  appearance: TerminalAppearance;
  /** "dom" desliga o WebGL (para comparar no modo de medição). */
  renderer?: "webgl" | "dom";
  /** Recebe cada pedaço de saída antes de ir para a tela (modo de medição). */
  onOutput?: (bytes: Uint8Array) => void;
  onReady?: (handle: TerminalHandle) => void;
  onSession: (session: TerminalSession | null) => void;
  onTitle: (title: string) => void;
  onExit: (code: number | null) => void;
  onInfo?: (info: RemoteInfo) => void;
  onState?: (state: ConnectionState) => void;
  /** O que for digitado passa por aqui (broadcast) em vez de ir direto para a sessão. */
  onInput?: (data: string) => void;
}

const isWindows = navigator.userAgent.includes("Windows");

const CURSOR: Record<string, "block" | "bar" | "underline"> = {
  bloco: "block",
  barra: "bar",
  sublinhado: "underline",
};

function fontStack(family: string) {
  return `"${family}", "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
}

export function TerminalView({
  shellId,
  ssh,
  docker,
  active,
  appearance,
  renderer = "webgl",
  onOutput,
  onReady,
  onSession,
  onTitle,
  onExit,
  onInfo,
  onState,
  onInput,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Guarda os valores mais recentes sem reabrir a sessão.
  const latest = useRef({ onSession, onTitle, onExit, onInfo, onState, onInput, onOutput, onReady, appearance, ssh, docker });
  latest.current = { onSession, onTitle, onExit, onInfo, onState, onInput, onOutput, onReady, appearance, ssh, docker };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let session: TerminalSession | null = null;
    const look = latest.current.appearance;

    const term = new Terminal({
      fontFamily: fontStack(look.fontFamily),
      fontSize: look.fontSize,
      cursorStyle: CURSOR[look.cursor] ?? "block",
      scrollback: look.scrollback,
      theme: look.theme,
      cursorBlink: true,
      allowProposedApi: true,
      windowsPty: isWindows ? { backend: "conpty" } : undefined,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    termRef.current = term;
    fitRef.current = fit;

    const start = async () => {
      // A fonte precisa estar carregada antes de medir as células.
      await document.fonts.load(`${look.fontSize}px "${look.fontFamily}"`).catch(() => {});
      if (disposed) return;

      term.open(host);
      let used: "webgl" | "dom" = "dom";
      if (renderer === "webgl") {
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => webgl.dispose());
          term.loadAddon(webgl);
          used = "webgl";
        } catch {
          // Sem WebGL: o xterm.js continua com o renderizador padrão (DOM).
        }
      }
      safeFit(fit);

      // O ConPTY pergunta a posição do cursor logo ao abrir e espera a resposta do xterm.
      // Por isso o teclado é ligado antes da sessão existir: o que chegar antes fica guardado.
      const early: string[] = [];
      const send = (data: string) => {
        const input = latest.current.onInput;
        if (input) input(data);
        else session?.write(data);
      };
      term.onData((data) => {
        if (session) send(data);
        else early.push(data);
      });

      try {
        const s = await openSession({
          shellId,
          ssh: latest.current.ssh,
          docker: latest.current.docker,
          onInfo: (info) => latest.current.onInfo?.(info),
          onState: (state) => latest.current.onState?.(state),
          cols: term.cols,
          rows: term.rows,
          onData: (bytes) => {
            latest.current.onOutput?.(bytes);
            term.write(bytes);
          },
          onExit: (code) => {
            const what = latest.current.docker?.mode === "logs"
              ? "logs encerrados"
              : latest.current.ssh
                ? "conexão encerrada"
                : "processo encerrado";
            term.write(`\r\n\x1b[90m[${what}${code === null ? "" : ` com código ${code}`}]\x1b[0m\r\n`);
            latest.current.onSession(null);
            latest.current.onExit(code);
          },
        });
        if (disposed) {
          s.close();
          return;
        }
        session = s;
        for (const data of early.splice(0)) s.write(data);
        latest.current.onSession(s);
        latest.current.onReady?.({ term, session: s, renderer: used });
      } catch (err) {
        term.write(`\x1b[31mNão foi possível abrir a sessão: ${String(err)}\x1b[0m\r\n`);
        return;
      }

      term.onResize(({ cols, rows }) => session?.resize(cols, rows));
      term.onTitleChange((title) => latest.current.onTitle(title));
      term.focus();
    };
    void start();

    // Ajusta no próximo quadro: ajustar dentro do aviso do ResizeObserver gera outro aviso em laço.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => safeFit(fit));
    });
    observer.observe(host);

    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      session?.close();
      latest.current.onSession(null);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [shellId, renderer]);

  // Aparência mudou (config.toml salvo ou zoom da fonte): aplica sem reabrir.
  const { fontFamily, fontSize, cursor, scrollback, theme } = appearance;
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontFamily = fontStack(fontFamily);
    term.options.fontSize = fontSize;
    term.options.cursorStyle = CURSOR[cursor] ?? "block";
    term.options.scrollback = scrollback;
    term.options.theme = theme;
    if (fitRef.current) safeFit(fitRef.current);
  }, [fontFamily, fontSize, cursor, scrollback, theme]);

  useEffect(() => {
    if (!active) return;
    const fit = fitRef.current;
    if (fit) safeFit(fit);
    termRef.current?.focus();
  }, [active]);

  return <div className="terminal-view" ref={hostRef} />;
}

/** O fit falha com o elemento escondido (aba inativa); nesse caso não faz nada. */
function safeFit(fit: FitAddon) {
  try {
    const dims = fit.proposeDimensions();
    if (dims && dims.cols > 0 && dims.rows > 0) fit.fit();
  } catch {
    // ignorado
  }
}
