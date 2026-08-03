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

function pdfEscape(value: string) {
  return value.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
}

function reportText(input: { title: string; audience: string; datasetVersion: string; narrative: ReportNarrativeInput }) {
  const lines = [`${input.title}`, `Audience: ${input.audience} | Dataset: ${input.datasetVersion}`, ""];
  for (const section of input.narrative.sections) {
    lines.push(section.heading, ...section.body.split(/\r?\n/), ...Object.entries(section.metrics).map(([key, value]) => `${key}: ${value}`), `Sources: ${section.citations.join(", ")}`, "");
  }
  lines.push("Source register", ...input.narrative.sources.map((source) => `${source.label} (${source.sourceId})${source.sourceUrl ? ` — ${source.sourceUrl}` : ""}`));
  return lines.flatMap((line) => { const words = line.split(/\s+/); const wrapped: string[] = []; let current = ""; for (const word of words) { if (!word) continue; if ((current ? current.length + 1 : 0) + word.length > 100) { wrapped.push(current); current = word; } else current = current ? `${current} ${word}` : word; } wrapped.push(current); return wrapped.length ? wrapped : [""]; });
}

export function renderReportPdf(input: { title: string; audience: string; datasetVersion: string; narrative: ReportNarrativeInput }) {
  const lines = reportText(input);
  const pageLines = 44;
  const pages = Array.from({ length: Math.max(1, Math.ceil(lines.length / pageLines)) }, (_, index) => lines.slice(index * pageLines, (index + 1) * pageLines));
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (const [index, page] of pages.entries()) {
    const content = ["BT", "/F1 11 Tf", "50 760 Td", ...page.map((line, lineIndex) => `${lineIndex ? "0 -16 Td" : ""} (${pdfEscape(line)}) Tj`), "ET"].filter(Boolean).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}\nendstream`);
  }
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf, "binary")); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xrefOffset = Buffer.byteLength(pdf, "binary");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n `).join("\n")}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const data = Buffer.from(pdf, "binary");
  return { data, checksum: createHash("sha256").update(data).digest("hex") };
}
