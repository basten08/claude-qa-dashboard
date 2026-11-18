import { ACTIVITY_STORAGE_KEY } from "./constants";

export function loadActivityLog() {
  try {
    return JSON.parse(localStorage.getItem(ACTIVITY_STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

export function persistActivityLog(log) {
  try { localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(log.slice(-200))); } catch {}
}

export function isToday(timestamp) {
  const a = new Date(timestamp), b = new Date();
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function formatRelativeTime(timestamp) {
  const diffMin = Math.floor((Date.now() - timestamp) / 60000);
  if (diffMin < 1) return "Baru saja";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  return `${Math.floor(diffHr / 24)} day ago`;
}

export function countTableRows(text) {
  const lines = text.split("\n").filter((l) => l.trim().startsWith("|"));
  return Math.max(0, lines.length - 2);
}

export function buildGeneratorDetail(type, text) {
  if (type === "testcase") { const n = countTableRows(text); return `${n} test case${n === 1 ? "" : "s"} generated`; }
  if (type === "testdata") { const n = countTableRows(text); return `${n} row${n === 1 ? "" : "s"} generated`; }
  if (type === "rca") return "Root cause analysis completed";
  if (type === "sql") return "SQL queries generated";
  return "";
}

// Parse response backend dengan aman — kalau backend down/tidak merespon, fetch() masih
// resolve dengan res OK-ish tapi body kosong, dan res.json() langsung throw error kriptik
// ("Unexpected end of JSON input"). Di sini errornya dibuat jelas biar user tahu backend mati.
export async function parseJsonResponse(res) {
  const text = await res.text();
  if (!text) {
    throw new Error("Backend tidak merespon — kemungkinan server backend belum berjalan. Cek status koneksi API di pojok kanan atas.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Response dari server tidak valid: " + text.slice(0, 150));
  }
}
