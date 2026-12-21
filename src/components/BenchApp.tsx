// SPDX-License-Identifier: GPL-3.0-or-later
// Roteiro de medição do ponto de decisão Tauri × Electron (docs/COMECAR.md).
// Só aparece com HYDRA_BENCH_OUT definido; grava um JSON e fecha o app.
import { useEffect, useRef, useState } from "react";
import { appStats, benchFinish, type AppStats, type BenchSettings } from "../core/bench";
import { TerminalView, type TerminalHandle } from "./TerminalView";
import { TitleBar } from "./TitleBar";
import { terminalTheme } from "../theme/terminal";

const appearance = { fontFamily: "JetBrains Mono", fontSize: 13, cursor: "bloco", scrollback: 10000, theme: terminalTheme };
const TAB_COUNT = 10;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Probe {
  handle: TerminalHandle | null;
  bytes: number;
  tail: string;
  listeners: Set<() => void>;
}

export function BenchApp({ settings }: { settings: BenchSettings }) {
  const shellId = settings.shell ?? (navigator.userAgent.includes("Windows") ? "wsl" : undefined) ?? "";
  const renderer = settings.renderer === "dom" ? "dom" : "webgl";
  const [tabCount, setTabCount] = useState(1);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState("preparando…");
  const probes = useRef(new Map<number, Probe>());
  const started = useRef(false);

  // A sonda nasce no primeiro pedaço de saída: o prompt pode chegar antes do onReady.
  const probe = (i: number) => {
    let p = probes.current.get(i);
    if (!p) {
      p = { handle: null, bytes: 0, tail: "", listeners: new Set() };
      probes.current.set(i, p);
    }
    return p;
  };

  const decoder = new TextDecoder();
  const onOutput = (i: number) => (bytes: Uint8Array) => {
    const p = probe(i);
    p.bytes += bytes.length;
    const text = decoder.decode(bytes.length > 4096 ? bytes.subarray(bytes.length - 4096) : bytes);
    p.tail = (p.tail + text).slice(-2048);
    p.listeners.forEach((fn) => fn());
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run().catch(async (err) => {
      await benchFinish({ ...partial, error: String(err) });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function waitFor(cond: () => boolean, timeoutMs: number, what: string) {
    const t0 = performance.now();
    while (!cond()) {
      if (performance.now() - t0 > timeoutMs) throw new Error(`tempo esgotado: ${what}`);
      await sleep(50);
    }
  }

  /** Espera um texto aparecer na saída da aba `i`. */
  function waitOutput(i: number, marker: string, timeoutMs: number) {
    const p = probes.current.get(i)!;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        p.listeners.delete(check);
        reject(new Error(`tempo esgotado esperando ${marker}`));
      }, timeoutMs);
      const check = () => {
        if (stripAnsi(p.tail).includes(marker)) {
          clearTimeout(timer);
          p.listeners.delete(check);
          resolve();
        }
      };
      p.listeners.add(check);
      check();
    });
  }

  /** Espera o xterm.js terminar de processar tudo o que recebeu. */
  function drained(i: number) {
    const term = probes.current.get(i)!.handle!.term;
    return new Promise<void>((r) => term.write("", () => r()));
  }

  function sampleStats() {
    const samples: AppStats[] = [];
    let on = true;
    void (async () => {
      while (on) {
        samples.push(await appStats());
        await sleep(500);
      }
    })();
    return () => {
      on = false;
      return samples;
    };
  }

  function frames() {
    const deltas: number[] = [];
    let last = performance.now();
    let on = true;
    const tick = (t: number) => {
      deltas.push(t - last);
      last = t;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => {
      on = false;
      return deltas;
    };
  }

  let markerSeq = 0;
  /** Roda um comando, mede até o marcador de fim aparecer e o xterm.js desenhar tudo. */
  async function measure(name: string, i: number, command: string, timeoutMs = 300_000) {
    const n = ++markerSeq;
    // O marcador só aparece expandido na saída, não no eco do comando digitado.
    const marker = `__HB_${n}_FIM__`;
    const p = probes.current.get(i)!;
    setStatus(name);
    await appStats(); // primeira leitura de CPU zera a referência
    const stopStats = sampleStats();
    const stopFrames = frames();
    const bytes0 = p.bytes;
    const t0 = performance.now();
    p.handle!.session.write(`${command}; echo __HB_$((${n}))_FIM__\r`);
    await waitOutput(i, marker, timeoutMs);
    await drained(i);
    const seconds = (performance.now() - t0) / 1000;
    const deltas = stopFrames();
    const stats = stopStats();
    const bytes = p.bytes - bytes0;
    return {
      name,
      seconds: round(seconds, 2),
      megabytes: round(bytes / 1e6, 1),
      mbPerSecond: round(bytes / 1e6 / seconds, 1),
      ...frameSummary(deltas),
      ...statsSummary(stats),
    };
  }

  async function typingLatency(i: number, keys = 60) {
    const p = probes.current.get(i)!;
    setStatus("digitação");
    const times: number[] = [];
    for (let k = 0; k < keys; k++) {
      const before = p.bytes;
      const echoed = new Promise<void>((resolve) => {
        const check = () => {
          if (p.bytes > before) {
            p.listeners.delete(check);
            resolve();
          }
        };
        p.listeners.add(check);
      });
      const t0 = performance.now();
      p.handle!.session.write("a");
      await echoed;
      await drained(i);
      // Espera o próximo quadro: é quando a letra aparece na tela.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      times.push(performance.now() - t0);
    }
    p.handle!.session.write("\x15"); // Ctrl+U apaga a linha digitada
    times.sort((a, b) => a - b);
    return {
      keys,
      medianMs: round(times[Math.floor(keys / 2)], 1),
      p95Ms: round(times[Math.floor(keys * 0.95)], 1),
      maxMs: round(times[keys - 1], 1),
    };
  }

  const partial: Record<string, unknown> = {};

  async function run() {
    await waitFor(() => !!probes.current.get(0)?.handle, 30_000, "primeira aba");
    await waitFor(() => probes.current.get(0)!.bytes > 0, 30_000, "prompt");
    await sleep(2500);

    const report = partial;
    Object.assign(report, {
      when: new Date().toISOString(),
      userAgent: navigator.userAgent,
      requestedRenderer: renderer,
      renderer: probes.current.get(0)!.handle!.renderer,
      shell: shellId || "padrão",
      window: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      grid: { cols: probes.current.get(0)!.handle!.term.cols, rows: probes.current.get(0)!.handle!.term.rows },
    });

    await appStats();
    await sleep(1000);
    report.idle = statsSummary([await appStats()]);
    report.typing = await typingLatency(0);

    const tests: unknown[] = [];
    report.floods = tests;
    tests.push(await measure("yes | head -n 2000000", 0, "yes | head -n 2000000"));
    tests.push(await measure("seq 1 1000000", 0, "seq 1 1000000"));
    setStatus("gerando log de 50 MB");
    await measure(
      "preparar log",
      0,
      "head -c 37500000 /dev/urandom | base64 -w 120 > /tmp/hydra-bench.log && clear",
    );
    tests.push(await measure("cat log de 50 MB", 0, "cat /tmp/hydra-bench.log"));
    await measure("limpar", 0, "rm -f /tmp/hydra-bench.log && clear");
    report.floods = tests;

    // 10 abas abertas e troca entre elas.
    setStatus("abrindo 10 abas");
    setTabCount(TAB_COUNT);
    await waitFor(() => [...probes.current.values()].filter((p) => p.handle).length >= TAB_COUNT, 90_000, "10 abas");
    await waitFor(() => [...probes.current.values()].every((p) => p.bytes > 0), 90_000, "prompts das 10 abas");
    await sleep(3000);
    const switches: number[] = [];
    for (let round_ = 0; round_ < 3; round_++) {
      for (let i = 0; i < TAB_COUNT; i++) {
        const t0 = performance.now();
        setActive(i);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null))));
        switches.push(performance.now() - t0);
        await sleep(150);
      }
    }
    switches.sort((a, b) => a - b);
    report.tenTabs = {
      ...(await appStats(), await sleep(1000), statsSummary([await appStats()])),
      switchMedianMs: round(switches[Math.floor(switches.length / 2)], 1),
      switchMaxMs: round(switches[switches.length - 1], 1),
    };

    setStatus("gravando resultado");
    await benchFinish(report);
  }

  return (
    <div className="app">
      <TitleBar />
      <div style={{ padding: "6px 12px", color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
        Medição de desempenho · {renderer} · {status} · aba {active + 1}/{tabCount}
      </div>
      <main className="app__body">
        {Array.from({ length: tabCount }, (_, i) => (
          <div key={i} className={`app__pane${i === active ? " app__pane--active" : ""}`}>
            <TerminalView
              shellId={shellId}
              active={i === active}
              appearance={appearance}
              renderer={renderer}
              onOutput={onOutput(i)}
              onReady={(handle) => (probe(i).handle = handle)}
              onSession={() => {}}
              onTitle={() => {}}
              onExit={() => {}}
            />
          </div>
        ))}
      </main>
    </div>
  );
}

function round(n: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function frameSummary(deltas: number[]) {
  if (!deltas.length) return { fps: 0, worstFrameMs: 0, framesOver50ms: 0 };
  const total = deltas.reduce((a, b) => a + b, 0);
  return {
    fps: round((deltas.length * 1000) / total, 1),
    worstFrameMs: round(Math.max(...deltas), 0),
    framesOver50ms: deltas.filter((d) => d > 50).length,
  };
}

function statsSummary(samples: AppStats[]) {
  const valid = samples.filter((s) => s.processes > 0);
  if (!valid.length) return {};
  const cores = valid[0].cores;
  const cpu = valid.map((s) => s.cpuPercent / cores);
  const mem = valid.map((s) => s.memoryMb);
  return {
    cpuAvgPercent: round(cpu.reduce((a, b) => a + b, 0) / cpu.length, 1),
    cpuMaxPercent: round(Math.max(...cpu), 1),
    memoryMaxMb: round(Math.max(...mem), 0),
    memoryEndMb: round(mem[mem.length - 1], 0),
  };
}

/** Tira os códigos de cor e de cursor: o ConPTY às vezes os põe no meio do texto. */
function stripAnsi(text: string) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-_]|[\r\n]/g, "");
}
