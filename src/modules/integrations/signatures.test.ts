import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGitLabToken, verifySlackSignature } from "./signatures";

describe("webhook authenticity", () => {
  it("compares GitLab tokens safely", () => { expect(verifyGitLabToken("secret", "secret")).toBe(true); expect(verifyGitLabToken("wrong", "secret")).toBe(false); });
  it("verifies current Slack requests and rejects replays", () => {
    const body = "type=event"; const timestamp = "1720000000"; const secret = "signing-secret";
    const signature = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
    expect(verifySlackSignature({ body, timestamp, signature, secret, now: 1720000010 })).toBe(true);
    expect(verifySlackSignature({ body, timestamp, signature, secret, now: 1720001000 })).toBe(false);
  });
});
