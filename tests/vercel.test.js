const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..");
const DEFAULT_BRANCH = "master";

function readVercelConfig() {
  return JSON.parse(
    fs.readFileSync(path.join(repoRoot, "vercel.json"), "utf8"),
  );
}

describe("vercel.json", () => {
  it("deploys the default branch and blocks the catch-all", () => {
    const enabled = readVercelConfig().git?.deploymentEnabled ?? {};
    assert.equal(
      enabled[DEFAULT_BRANCH],
      true,
      "the default branch must deploy, or production stops updating",
    );
    assert.equal(
      enabled["**"],
      false,
      "the catch-all rule must stay false, or branch previews eat the daily budget",
    );
  });
});
