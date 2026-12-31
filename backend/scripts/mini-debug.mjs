import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "node:child_process";
const mongod = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
const uri = mongod.getUri("mini_debug");
const PORT = 11000 + Math.floor(Math.random() * 5000);
const server = spawn("npx", ["tsx", "src/server.ts"], {
  cwd: new URL("../", import.meta.url).pathname,
  env: { ...process.env, MONGODB_URI: uri, PORT: String(PORT), NODE_ENV: "test",
    JWT_ACCESS_SECRET: "mini-a", JWT_REFRESH_SECRET: "mini-r", JWT_STAFF_ACCESS_SECRET: "mini-sa", JWT_STAFF_REFRESH_SECRET: "mini-sr" },
  stdio: ["ignore", "ignore", "inherit"],
});
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 40; i++) { try { const r = await fetch(`${BASE}/health`); if (r.ok) break; } catch {} await sleep(800); }

const reg = await fetch(`${BASE}/api/v1/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Mini", email: "m@example.com", username: "miniuser", password: "password123", location: { country: "RW", province: "Kigali City", district: "Gasabo" } }) });
const regBody = await reg.json();
const headers = { Authorization: `Bearer ${regBody.tokens.accessToken}`, "Content-Type": "application/json" };
const patch = await fetch(`${BASE}/api/v1/users/settings`, { method: "PATCH", headers, body: JSON.stringify({ location: { country: "RW", province: "Kigali City", district: "Kicukiro", city: "Kigali" } }) });
console.log("PATCH status:", patch.status);
console.log("PATCH body:", JSON.stringify(await patch.json()).slice(0, 900));
server.kill(); await mongod.stop(); process.exit(0);
