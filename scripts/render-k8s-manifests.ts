import { readFileSync } from "node:fs";
import { join } from "node:path";

const digestPattern = /^sha256:[0-9a-f]{64}$/;
const manifestFiles = ["service-accounts.yaml", "network-policy.yaml", "web.yaml", "worker.yaml"];

function requiredDigest(name: "CURVE_WEB_IMAGE_DIGEST" | "CURVE_WORKER_IMAGE_DIGEST") {
  const value = process.env[name];
  if (!value || !digestPattern.test(value)) throw new Error(`${name} must be a sha256 digest with 64 lowercase hexadecimal characters.`);
  return value;
}

export function renderKubernetesManifests(input: { webDigest: string; workerDigest: string; root?: string }) {
  if (!digestPattern.test(input.webDigest) || !digestPattern.test(input.workerDigest)) throw new Error("Kubernetes image digests must use the sha256:<64 lowercase hex> format.");
  const root = input.root ?? join(process.cwd(), "deploy", "k8s");
  return manifestFiles.map((file) => readFileSync(join(root, file), "utf8")).join("\n---\n").replaceAll("image: curve-web:release", `image: curve-web@${input.webDigest}`).replaceAll("image: curve-worker:release", `image: curve-worker@${input.workerDigest}`);
}

if (process.argv[1]?.endsWith("render-k8s-manifests.ts")) {
  try {
    process.stdout.write(renderKubernetesManifests({ webDigest: requiredDigest("CURVE_WEB_IMAGE_DIGEST"), workerDigest: requiredDigest("CURVE_WORKER_IMAGE_DIGEST") }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Kubernetes manifest rendering failed.");
    process.exitCode = 1;
  }
}
