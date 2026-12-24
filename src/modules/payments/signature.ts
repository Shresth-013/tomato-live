import { createHmac, timingSafeEqual } from "node:crypto";

export function isValidSignature(header: string, rawBody: Buffer, secret: string, toleranceSec = 300) {
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/i.exec(header);
  if (!match) return false;
  const [, t, v1] = match;

  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;

  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(v1!, "hex"));
}