// SPDX-License-Identifier: GPL-3.0-or-later
// Gera docs/progresso.html a partir das caixas de docs/PLANEJAMENTO.md.
// Uso (na raiz do projeto): node scripts/progresso.mjs
import { readFileSync, writeFileSync } from "node:fs";

const md = readFileSync("docs/PLANEJAMENTO.md", "utf8").replace(/\r/g, "");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

const sections = [];
let h2 = "";
let current = null;
let sub = "";
for (const line of md.split("\n")) {
  if (line.startsWith("## ")) { h2 = line.slice(3).trim(); current = null; sub = ""; continue; }
  if (line.startsWith("### ")) { current = { title: line.slice(4).trim(), group: h2, items: [] }; sections.push(current); sub = ""; continue; }
  const bold = line.match(/^\*\*(.+)\*\*\s*$/);
  if (bold) { sub = bold[1]; continue; }
  const m = line.match(/^- \[( |x)\] (.*)$/);
  if (!m) continue;
  if (!current) { current = { title: h2, group: h2, items: [] }; sections.push(current); }
  let text = m[2];
  let note = "";
  const part = text.match(/^(.*?) — \*\*feito em parte[^*]*\*\*:?\s*(.*)$/);
  if (part) { text = part[1]; note = part[2]; }
  const state = m[1] === "x" ? "feito" : part ? "parte" : "falta";
  current.items.push({ text, note, state, sub });
}
const used = sections.filter((s) => s.items.length);
const all = used.flatMap((s) => s.items);
const count = (st) => all.filter((i) => i.state === st).length;
const pct = Math.round(((count("feito") + count("parte") * 0.5) / all.length) * 100);

const icon = {
  feito: '<svg viewBox="0 0 20 20" class="ic feito"><rect x="1" y="1" width="18" height="18" rx="5"/><path d="M5.5 10.5l3 3 6-7"/></svg>',
  parte: '<svg viewBox="0 0 20 20" class="ic parte"><rect x="1.5" y="1.5" width="17" height="17" rx="5"/><path d="M6 10h8"/></svg>',
  falta: '<svg viewBox="0 0 20 20" class="ic falta"><rect x="1.5" y="1.5" width="17" height="17" rx="5"/></svg>',
};

let body = "";
let lastGroup = "";
for (const s of used) {
  if (s.group !== lastGroup) { body += `<h2>${inline(s.group.replace(/^\d+[a-z]?\.\s*/, ""))}</h2>`; lastGroup = s.group; }
  const done = s.items.filter((i) => i.state === "feito").length;
  const full = done === s.items.length;
  body += `<section${full ? ' class="completa"' : ""}><header><h3>${inline(s.title)}</h3><span class="conta">${done} de ${s.items.length}</span></header><ul>`;
  let lastSub = "";
  for (const i of s.items) {
    if (i.sub && i.sub !== lastSub) { body += `<li class="sub">${inline(i.sub)}</li>`; lastSub = i.sub; }
    body += `<li class="${i.state}">${icon[i.state]}<div><span>${inline(i.text)}</span>${i.note ? `<small>Em parte: ${inline(i.note)}</small>` : ""}</div></li>`;
  }
  body += "</ul></section>";
}

const today = new Date().toLocaleDateString("pt-BR");
const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hydra Shell · progresso</title>
<style>
:root{--bg:#120c0d;--card:#1c1416;--line:#33262a;--text:#f2e9ea;--muted:#a3949a;--red:#e5383b;--green:#2fbf71;--amber:#e8a33d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:920px;margin:0 auto;padding:40px 24px 80px}
h1{font-size:28px;margin:0 0 4px}h1 b{color:var(--red)}.data{color:var(--muted);margin:0 0 24px}
.resumo{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.pill{display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:6px 14px}
.barra{height:10px;background:var(--line);border-radius:999px;overflow:hidden;margin:8px 0 32px}.barra i{display:block;height:100%;width:${pct}%;background:linear-gradient(90deg,var(--green),#7bd88f)}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:36px 0 12px}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin-bottom:14px}
section.completa{border-color:rgba(47,191,113,.45)}
header{display:flex;justify-content:space-between;gap:12px;align-items:baseline}h3{margin:0 0 10px;font-size:17px}
.conta{color:var(--muted);font-size:13px;white-space:nowrap}
ul{list-style:none;margin:0;padding:0}li{display:flex;gap:10px;padding:6px 0;border-top:1px solid rgba(255,255,255,.04)}
li:first-child{border-top:0}li.sub{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em;padding-top:12px;border:0}
li.feito span{color:#cfe9d9}li.falta span{color:var(--text)}
small{display:block;color:var(--amber);font-size:13px;margin-top:2px}
code{background:rgba(255,255,255,.07);padding:1px 5px;border-radius:4px;font-size:13px}
.ic{width:20px;height:20px;flex:none;margin-top:2px}.ic rect{fill:none;stroke-width:1.6}.ic path{fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.ic.feito rect{fill:var(--green);stroke:var(--green)}.ic.feito path{stroke:#fff}
.ic.parte rect{stroke:var(--amber)}.ic.parte path{stroke:var(--amber)}
.ic.falta rect{stroke:#6d5c62}
</style></head><body><main>
<h1><b>Hydra Shell</b> · progresso</h1>
<p class="data">Gerado de docs/PLANEJAMENTO.md em ${today}</p>
<div class="resumo">
<span class="pill">${icon.feito} ${count("feito")} feitos</span>
<span class="pill">${icon.parte} ${count("parte")} em parte</span>
<span class="pill">${icon.falta} ${count("falta")} a fazer</span>
<span class="pill">${pct}% do plano</span>
</div>
<div class="barra"><i></i></div>
${body}
</main></body></html>
`;
writeFileSync("docs/progresso.html", html);
console.log(`docs/progresso.html: ${count("feito")} feitos, ${count("parte")} em parte, ${count("falta")} a fazer (${pct}%)`);
