// SPDX-License-Identifier: GPL-3.0-or-later
// Busca por palavra (sempre) e por significado (modelo local, quando ligado).
import { useState } from "react";
import { core, system, type Hit } from "../core";
import { errorText, when } from "../lib/text";
import { Empty, Screen, Status, Tabs, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { typeInTerminal } from "./Library";

const SOURCES = [["", "Tudo"], ["historico", "Comandos"], ["requisicao", "Requisições"], ["resposta", "Respostas"]];

export function Search() {
  const [meaning, setMeaning] = useState<"words" | "meaning">("words");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [days, setDays] = useState(0);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const usage = useLoad(() => core.dataUsage(), []);
  const ready = usage.data?.[1] ?? false;
  const setView = useApp((s) => s.setView);

  const search = async () => {
    if (!query.trim()) return;
    setBusy(true);
    setError("");
    try {
      const since = days ? Math.floor(Date.now() / 1000) - days * 86400 : 0;
      setHits(await core.search(meaning === "meaning", query, { sources: source ? [source] : [], host: "", since, path: "" }));
    } catch (e) {
      setHits(null);
      setError(errorText(e));
    }
    setBusy(false);
  };

  return (
    <Screen title="Busca inteligente" subtitle="Tudo é procurado nesta máquina. Segredos não entram no índice.">
      <Tabs value={meaning} onChange={(m) => { setMeaning(m); setHits(null); setError(""); }} options={[["words", "Por palavra"], ["meaning", "Por significado"]]} />
      {meaning === "meaning" && !ready && (
        <div className="card">
          <p>A busca por significado usa um modelo local. Na primeira vez ele é baixado (cerca de 460 MB).</p>
          <button className="button" onClick={() => { useApp.setState({ settingsPage: "dados" }); setView("settings"); }}>Ligar em Configurações</button>
        </div>
      )}
      <div className="row-gap">
        <input id="search-query" className="grow" autoFocus aria-label="Buscar" placeholder={meaning === "meaning" ? "Descreva o que procura…" : "Palavras…"}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void search()} />
        <select aria-label="Origem" value={source} onChange={(e) => setSource(e.target.value)}>
          {SOURCES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Período" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={0}>Qualquer data</option><option value={1}>Último dia</option><option value={7}>Última semana</option><option value={30}>Último mês</option>
        </select>
        <button className="button primary" disabled={busy || !query.trim() || (meaning === "meaning" && !ready)} onClick={() => void search()}>Buscar</button>
      </div>
      <Status error={error} loading={busy} />
      {hits?.length === 0 && <Empty title="Nada encontrado" icon="search"><p className="muted">Tente outras palavras ou amplie o período.</p></Empty>}
      <ul className="cards">
        {hits?.map((hit) => (
          <li key={hit.item.id} className="card">
            <div className="row-gap">
              <span className="badge">{SOURCES.find((s) => s[0] === hit.item.source)?.[1] ?? hit.item.source}</span>
              <strong>{hit.item.title}</strong>
              <div className="grow" />
              <small className="muted">{hit.item.host} · {when(hit.item.created)}</small>
            </div>
            <code className="pre">{hit.snippet}</code>
            {hit.why && <p className="muted">{hit.why}{meaning === "meaning" && ` · nota ${hit.score.toFixed(2)}`}</p>}
            {hit.paths.length > 0 && <p className="muted">Campos: {hit.paths.slice(0, 4).map((p) => `${p.path} (${p.score.toFixed(2)})`).join(", ")}</p>}
            <div className="row-gap">
              {hit.item.source === "historico" && <button className="button small" onClick={() => typeInTerminal(hit.item.text)}>Usar no terminal</button>}
              <button className="button small" onClick={() => run(() => system.copy(hit.item.text), "Copiado")}>Copiar</button>
            </div>
          </li>
        ))}
      </ul>
    </Screen>
  );
}
