import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const secret = randomBytes(32).toString("base64url");
let env = readFileSync(".env", "utf8");
if (!env.includes("CRON_SECRET")) {
  env += `\n# Cron drain for /api/cron/reports (Hostinger cron passes ?token=...)\nCRON_SECRET="${secret}"\n`;
  writeFileSync(".env", env);
  console.log("CRON_SECRET added");
} else {
  console.log("CRON_SECRET already exists");
}
