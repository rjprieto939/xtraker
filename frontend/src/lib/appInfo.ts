import { useEffect, useState } from "react";
import { api, type AppInfo } from "./api";

let cached: Promise<AppInfo> | null = null;

export function getAppInfo(): Promise<AppInfo> {
  if (!cached) cached = api.app.info().catch((e) => {
    cached = null;
    throw e;
  });
  return cached;
}

export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    let alive = true;
    getAppInfo().then((i) => alive && setInfo(i)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export const DATA_MODE_LABEL: Record<AppInfo["dataMode"], string> = {
  env: "definida por variable de entorno",
  custom: "elegida por ti",
  portable: "junto a la app portátil",
  external: "junto a la app (disco externo)",
  default: "carpeta del sistema",
};
