import type { Request } from "express";
import { verifyConsumerAccessToken, verifyStaffAccessToken } from "./jwt";

/**
 * Behind the Vercel proxy, req.ip is Vercel's address and is shared by many
 * users. The visitor's address is the first X-Forwarded-For entry.
 */
export function clientIp(req: Request): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim();
  return forwarded || req.ip || "unknown";
}

/** One bucket per verified account, otherwise one per visitor address. */
export function rateKey(req: Request): string {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  if (token) {
    for (const verify of [verifyConsumerAccessToken, verifyStaffAccessToken]) {
      try {
        return `user:${verify(token).userId}`;
      } catch {
        // invalid or expired: fall through to the address
      }
    }
  }
  return clientIp(req);
}

/** Sign-in attempts are counted per account, so changing address does not help. */
export function authKey(req: Request): string {
  const id = req.body?.email ?? req.body?.phone ?? req.body?.identifier ?? req.body?.username;
  return id ? `account:${String(id).trim().toLowerCase()}` : clientIp(req);
}
