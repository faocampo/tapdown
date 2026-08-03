const spreadsheetFormulaPrefix = /^[\t\r ]*[=+\-@]/;

export function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = spreadsheetFormulaPrefix.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll("\"", "\"\"")}"`;
}
