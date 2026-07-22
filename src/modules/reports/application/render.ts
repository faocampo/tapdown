import { createHash } from "node:crypto";
import type { ReportNarrativeInput } from "./narrative";

function escapeHtml(value: string) {
  return value.replace(/[&<>\"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;", "'": "&#39;" })[character] ?? character);
}

export function renderReportHtml(input: { title: string; audience: string; datasetVersion: string; narrative: ReportNarrativeInput }) {
  const sections = input.narrative.sections.map((section) => {
    const citations = section.citations.map((citation) => `<li><a href=\"#source-${escapeHtml(citation)}\">${escapeHtml(citation)}</a></li>`).join("");
    const metrics = Object.entries(section.metrics).map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(String(value))}</dd>`).join("");
    return `<section><h2>${escapeHtml(section.heading)}</h2><p>${escapeHtml(section.body)}</p>${metrics ? `<dl>${metrics}</dl>` : ""}${citations ? `<h3>Sources</h3><ul>${citations}</ul>` : ""}</section>`;
  }).join("");
  const sources = input.narrative.sources.map((source) => `<li id=\"source-${escapeHtml(source.sourceId)}\"><strong>${escapeHtml(source.label)}</strong>${source.sourceUrl ? ` — <a href=\"${escapeHtml(source.sourceUrl)}\">${escapeHtml(source.sourceUrl)}</a>` : ""}</li>`).join("");
  const html = `<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>${escapeHtml(input.title)}</title><style>body{font:16px system-ui,sans-serif;max-width:900px;margin:40px auto;padding:0 24px;color:#172033}header{border-bottom:1px solid #d8dee9;margin-bottom:28px}section{margin:28px 0}dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px}dt{font-weight:700}a{color:#2457d6}</style></head><body><header><h1>${escapeHtml(input.title)}</h1><p>Audience: ${escapeHtml(input.audience)} · Dataset: ${escapeHtml(input.datasetVersion)}</p></header>${sections}<footer><h2>Source register</h2><ul>${sources}</ul></footer></body></html>`;
  return { html, checksum: createHash("sha256").update(html).digest("hex") };
}
