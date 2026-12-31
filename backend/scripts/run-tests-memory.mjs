/* Boots one in-memory MongoDB, runs the backend test suite against it, exits
   with the suite's status. Usage: npm run test:memory [test files...] */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const mongod = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
const uri = mongod.getUri("gihanga_test");
console.log(`[runner] in-memory MongoDB at ${uri}`);

const args = process.argv.slice(2);
const testArgs = args.length ? args : ["test/payment-regression.test.ts", "test/live-regression.test.ts", "test/idempotency.test.ts", "test/achievements.test.ts", "test/moderation-policy.test.ts", "test/moderation-config.test.ts", "test/moderation-text.test.ts", "test/moderation-video.test.ts", "test/moderation-sanitize.test.ts", "test/moderation-vision.test.ts", "test/rwanda-phone-rwf.test.ts", "test/upload-pricing.test.ts", "test/story-subscriptions.test.ts", "test/live-eligibility.test.ts", "test/monetization.test.ts", "test/ad-placements.test.ts"];

// Resolve the project's own tsx directly (no dependency on a global npx and
// no issues with install paths containing spaces).
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));

const child = spawn(process.execPath, [tsxCli, "--test", ...testArgs], {
  cwd: projectRoot,
  env: { ...process.env, MONGODB_URI: uri },
  stdio: "inherit",
});

child.on("exit", async (code) => {
  await mongod.stop();
  process.exit(code ?? 1);
});
