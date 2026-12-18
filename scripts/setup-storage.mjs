// Switches SudoHook's file storage to Backblaze B2. Run: npm run storage:setup
// Each value is typed into Cloudflare's own hidden prompt; nothing is written to this computer.
import { spawnSync } from "node:child_process";

// Your site address: npm run storage:setup -- https://social.example.com
const SITE = (process.argv[2] || process.env.APP_URL || "").replace(/\/$/, "");
if (!SITE) { console.log("Give your site address: npm run storage:setup -- https://your-site"); process.exit(1); }

const steps = [
  ["B2_ENDPOINT", "the Endpoint of your bucket (looks like s3.<region>.backblazeb2.com)"],
  ["B2_BUCKET", "the name of your bucket"],
  ["B2_KEY_ID", "the keyID of your application key"],
  ["B2_APP_KEY", "the applicationKey (shown only once by Backblaze)"],
];
for (const [i, [name, what]] of steps.entries()) {
  console.log(`\nStep ${i + 1} of ${steps.length}: paste ${what}, then press Enter.`);
  const r = spawnSync(`npx wrangler secret put ${name}`, { stdio: "inherit", shell: true });
  if (r.status !== 0) { console.log("\nThat one did not work. Run npm run storage:setup again."); process.exit(1); }
}

console.log("\nChecking with Backblaze (up to 2 minutes)...");
let store = "";
for (let i = 0; i < 12 && store !== "backblaze"; i++) {
  await new Promise((r) => setTimeout(r, 10_000));
  try { store = (await (await fetch(`${SITE}/storage-status`)).json()).store; } catch {}
}
console.log(store === "backblaze" ? "\nDone. New files now go to Backblaze."
  : store === "backblaze-refused" ? "\nBackblaze refused the key or the bucket. Check the four values and run this again. The site keeps working meanwhile."
  : `\nThe site does not see the four values yet. Try ${SITE}/storage-status in a few minutes.`);
