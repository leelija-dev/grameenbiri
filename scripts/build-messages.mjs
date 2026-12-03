// One-off: build messages/en.json + messages/bn.json from evolviot's Auth/Chrome
// namespaces, rebranded for Grameen Biri. Run once: node scripts/build-messages.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = "G:/smk/projects/git_synced/evolviot-attendance/frontend/apps/user-web/messages";

function rebrand(s) {
  return s
    .replaceAll("EvolvIOT", "Grameen Biri")
    .replaceAll("evolviot", "grameenbiri")
    .replaceAll("EvolvIot", "GrameenBiri")
    // attendance-domain wording that doesn't apply to bidi manufacturing
    .replaceAll("Search employees, logs, or devices...", "Search units, agents, or stock...")
    .replaceAll("Search employees, branches, or records...", "Search books, agents, or records...");
}

for (const locale of ["en", "bn"]) {
  const orig = JSON.parse(readFileSync(join(src, `${locale}.json`), "utf8"));
  const out = { Auth: rebrand(JSON.stringify(orig.Auth)), Chrome: rebrand(JSON.stringify(orig.Chrome)) };
  const messages = { Auth: JSON.parse(out.Auth), Chrome: JSON.parse(out.Chrome) };
  mkdirSync(join(root, "messages"), { recursive: true });
  writeFileSync(join(root, "messages", `${locale}.json`), `${JSON.stringify(messages, null, 2)}\n`, "utf8");
  console.log(`${locale}: Auth keys=${Object.keys(messages.Auth).length}, Chrome keys=${Object.keys(messages.Chrome).length}`);
}
