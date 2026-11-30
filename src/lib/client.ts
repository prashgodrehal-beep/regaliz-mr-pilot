"use client";
import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(message: string, public status: number, public data: any) { super(message); }
}

export async function api<T = any>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init?.method ?? (init?.body ? "POST" : "GET"),
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0, null);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status, data);
  return data as T;
}

/** localStorage-backed state; storage may be unavailable (private mode, embedded previews). */
export function useStored(key: string, initial: string): [string, (v: string) => void] {
  const [v, setV] = useState(initial);
  useEffect(() => {
    try { const s = localStorage.getItem(key); if (s !== null) setV(s); } catch {}
  }, [key]);
  const set = (nv: string) => {
    setV(nv);
    try { localStorage.setItem(key, nv); } catch {}
    window.dispatchEvent(new CustomEvent("vp-store", { detail: { key, value: nv } }));
  };
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail; if (d.key === key) setV(d.value); };
    window.addEventListener("vp-store", h);
    return () => window.removeEventListener("vp-store", h);
  }, [key]);
  return [v, set];
}

export const useRepName = () => useStored("vp-rep", "");
/** The MR's own photo for the video view: a small JPEG data URL kept in this browser only, never uploaded. */
export const useRepPhoto = () => useStored("vp-photo", "");
export const useCallView = () => useStored("vp-view", "video");

/** Shrink a chosen image to a square JPEG data URL (about 20–40 KB) so it fits in browser storage. */
export function photoToDataUrl(file: File, size = 240): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Choose an image file (JPG or PNG)."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = size; c.height = size;
      const ctx = c.getContext("2d");
      if (!ctx) { URL.revokeObjectURL(url); return reject(new Error("This browser can't process images.")); }
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That image couldn't be opened. Try a JPG or PNG.")); };
    img.src = url;
  });
}
export const useRole = () => useStored("vp-role", "rep");

export const OUTCOME_LABEL: Record<string, string> = { booking: "Booking", callback: "Callback", deferral: "Follow-up after a check", polite_close: "Polite close" };
export const SKILL_LABEL: Record<string, string> = { opening: "Opening", discovery: "Discovery", product: "Product accuracy", objections: "Objection handling", next_step: "Next-step judgment", voice: "Voice delivery" };
