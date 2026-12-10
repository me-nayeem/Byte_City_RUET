import { config } from "../config";

export function keepAliveTarget(): string {
  if (config.keepAliveDisabled) return "";
  const explicit = process.env.KEEPALIVE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, "");
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN.replace(/\/+$/, "")}`;
  if (process.env.KOYEB_PUBLIC_DOMAIN) return `https://${process.env.KOYEB_PUBLIC_DOMAIN.replace(/\/+$/, "")}`;
  if (process.env.SPACE_HOST) return `https://${process.env.SPACE_HOST.replace(/\/+$/, "")}`;
  return "";
}

export function startKeepAlive(): void {
  const base = keepAliveTarget();
  if (!base) return;
  const url = `${base}/health`;
  let failures = 0;
  const tick = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "night-watch-keepalive" } });
      await r.text();
      if (failures > 0) console.log(`[keepalive] ${url} reachable again (${r.status})`);
      failures = 0;
    } catch (err) {
      failures++;
      if (failures === 1 || failures % 10 === 0) console.error(`[keepalive] ${url} failed ${failures}x: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  };
  setTimeout(() => void tick(), 20000).unref();
  setInterval(() => void tick(), config.keepAliveMs).unref();
  console.log(`[keepalive] pinging ${url} every ${Math.round(config.keepAliveMs / 1000)} s`);
}
