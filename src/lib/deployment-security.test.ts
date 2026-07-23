import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const deploymentDirectory = join(process.cwd(), "deploy", "k8s");

describe("Kubernetes workload boundaries", () => {
  it("keeps web and worker runtime secrets separate", () => {
    const web = readFileSync(join(deploymentDirectory, "web.yaml"), "utf8");
    const worker = readFileSync(join(deploymentDirectory, "worker.yaml"), "utf8");
    expect(web).toContain("curve-web-runtime");
    expect(web).toContain("CURVE_RUNTIME_ROLE, value: web");
    expect(web).not.toContain("curve-worker-runtime");
    expect(worker).toContain("curve-worker-runtime");
    expect(worker).toContain("CURVE_RUNTIME_ROLE, value: worker");
    expect(worker).not.toContain("curve-web-runtime");
  });

  it("publishes worker readiness and keeps web egress away from Postgres", () => {
    const worker = readFileSync(join(deploymentDirectory, "worker.yaml"), "utf8");
    const networkPolicy = readFileSync(join(deploymentDirectory, "network-policy.yaml"), "utf8");
    expect(worker).toContain("readinessProbe");
    expect(worker).toContain("CURVE_RUNTIME_ROLE, value: worker");
    const webPolicy = networkPolicy.split("name: curve-worker-egress")[0];
    expect(webPolicy).toContain("name: curve-web-egress");
    expect(webPolicy).not.toContain("port: 5432");
    expect(networkPolicy).toContain("port: 5432");
  });
});
