import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderKubernetesManifests } from "../../scripts/render-k8s-manifests";

const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("deployment security contracts", () => {
  it("keeps web and worker runtime secrets separate", () => {
    const web = read("deploy/k8s/web.yaml");
    const worker = read("deploy/k8s/worker.yaml");
    expect(web).toContain("curve-web-runtime");
    expect(web).toContain("CURVE_RUNTIME_ROLE, value: web");
    expect(web).toContain('CURVE_DEMO_MODE, value: "false"');
    expect(web).toContain("KANBAN_PERSISTENCE_MODE, value: postgres");
    expect(web).toContain('DB_POOL_SATURATION_PERCENT, value: "90"');
    expect(web).toContain('DB_TELEMETRY_INTERVAL_MS, value: "60000"');
    expect(web).not.toContain("curve-worker-runtime");
    expect(worker).toContain("curve-worker-runtime");
    expect(worker).toContain("CURVE_RUNTIME_ROLE, value: worker");
    expect(worker).toContain('CURVE_DEMO_MODE, value: "false"');
    expect(worker).toContain("KANBAN_PERSISTENCE_MODE, value: postgres");
    expect(worker).toContain('DB_POOL_SATURATION_PERCENT, value: "90"');
    expect(worker).toContain('DB_TELEMETRY_INTERVAL_MS, value: "60000"');
    expect(worker).not.toContain("curve-web-runtime");
    expect(read("Dockerfile")).toContain("CURVE_RUNTIME_ROLE=web");
    expect(read("Dockerfile.worker")).toContain("CURVE_RUNTIME_ROLE=worker");
  });

  it("keeps web and worker images off mutable latest tags", () => {
    const web = read("deploy/k8s/web.yaml");
    const worker = read("deploy/k8s/worker.yaml");
    expect(web).toContain("image: curve-web:release");
    expect(worker).toContain("image: curve-worker:release");
    expect(web).not.toContain(":latest");
    expect(worker).not.toContain(":latest");
    expect(web).toContain("imagePullPolicy: Always");
    expect(worker).toContain("imagePullPolicy: Always");
  });

  it("requires release rendering to replace base tags with validated digests", () => {
    const renderer = read("scripts/render-k8s-manifests.ts");
    expect(renderer).toContain("CURVE_WEB_IMAGE_DIGEST");
    expect(renderer).toContain("CURVE_WORKER_IMAGE_DIGEST");
    expect(renderer).toContain("sha256:[0-9a-f]{64}");
    expect(renderer).toContain("image: curve-web@${input.webDigest}");
    expect(renderer).toContain("image: curve-worker@${input.workerDigest}");
  });

  it("renders immutable image references and rejects malformed digests", () => {
    const rendered = renderKubernetesManifests({
      webDigest: `sha256:${"a".repeat(64)}`,
      workerDigest: `sha256:${"b".repeat(64)}`,
      root: join(root, "deploy", "k8s"),
    });
    expect(rendered).toContain(`image: curve-web@sha256:${"a".repeat(64)}`);
    expect(rendered).toContain(`image: curve-worker@sha256:${"b".repeat(64)}`);
    expect(rendered).not.toContain("image: curve-web:release");
    expect(() => renderKubernetesManifests({ webDigest: "latest", workerDigest: `sha256:${"b".repeat(64)}`, root: join(root, "deploy", "k8s") })).toThrow(/sha256/);
  });

  it("disables service-account token mounting and enforces restricted containers", () => {
    const serviceAccounts = read("deploy/k8s/service-accounts.yaml");
    const web = read("deploy/k8s/web.yaml");
    const worker = read("deploy/k8s/worker.yaml");
    expect(serviceAccounts.match(/automountServiceAccountToken: false/g)?.length).toBe(2);
    for (const manifest of [web, worker]) {
      expect(manifest).toContain("automountServiceAccountToken: false");
      expect(manifest).toContain("readOnlyRootFilesystem: true");
      expect(manifest).toContain("allowPrivilegeEscalation: false");
      expect(manifest).toContain("drop: [ALL]");
      expect(manifest).toContain("seccompProfile: { type: RuntimeDefault }");
    }
  });

  it("isolates ingress and retains the database egress contract", () => {
    const web = read("deploy/k8s/web.yaml");
    const worker = read("deploy/k8s/worker.yaml");
    const policy = read("deploy/k8s/network-policy.yaml");
    expect(worker).toContain("readinessProbe");
    expect(policy).toContain("app: curve-ingress");
    expect(policy).toContain("port: 5432");
    expect(policy).toContain("name: curve-web-egress");
    expect(policy).toContain("name: curve-worker-egress");
    expect(policy).toContain("policyTypes: [Ingress, Egress]");
    expect(policy).toContain("ingress: []");
    expect(web).toContain("curve-web-runtime");
    expect(worker).toContain("curve-worker-runtime");
  });

  it("excludes credential-like files from both build contexts", () => {
    const dockerignore = read(".dockerignore");
    for (const suffix of ["*.pem", "*.key", "*.p12", "*.pfx", "*.crt", "*.cer"]) expect(dockerignore).toContain(suffix);
  });

  it("keeps persistence, webhook, performance, accessibility, and supply-chain release gates enabled", () => {
    const workflow = read(".github/workflows/ci.yml");
    for (const command of [
      "npm run db:migrations:test",
      "npm run worker:integration:test",
      "npm run webhooks:integration:test",
      "npm run performance:gates",
      "npm run test:e2e",
      "npm audit --omit=dev --audit-level=high",
    ]) expect(workflow).toContain(command);
    expect(workflow).toContain("aquasecurity/trivy-action");
    expect(workflow).toContain("anchore/sbom-action");
    expect(workflow).toContain("github/codeql-action/analyze");
  });
});
