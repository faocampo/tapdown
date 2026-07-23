const selectionParam = "selection";
const issueIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function parseIssueSelection(value: string | null) {
  if (!value) return [];
  return [...new Set(value.split(",").filter((id) => issueIdPattern.test(id)))].sort();
}

export function withIssueSelection(params: URLSearchParams, ids: Iterable<string>) {
  const next = new URLSearchParams(params.toString());
  const selected = [...new Set([...ids].filter((id) => issueIdPattern.test(id)))].sort();
  if (selected.length) next.set(selectionParam, selected.join(",")); else next.delete(selectionParam);
  return next;
}
