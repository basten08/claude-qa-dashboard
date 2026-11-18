import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  loadActivityLog, persistActivityLog, isToday, formatRelativeTime, buildGeneratorDetail, countTableRows, parseJsonResponse,
} from "./utils";
import { ACTIVITY_STORAGE_KEY } from "./constants";

// Storage in-memori: Node baru punya `localStorage` global sendiri yang menimpa milik jsdom (tanpa clear()),
// jadi dibuat stub eksplisit supaya tes tidak bergantung pada versi Node/jsdom.
function makeStorage() {
  let data = {};
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    clear: () => { data = {}; },
  };
}

describe("activity log (localStorage)", () => {
  beforeEach(() => vi.stubGlobal("localStorage", makeStorage()));

  it("simpan lalu baca kembali (regresi: ACTIVITY_STORAGE_KEY harus ter-impor, error di try/catch tertelan diam-diam)", () => {
    const log = [{ type: "dummydata", detail: "MYSQL T1 — 5 baris", timestamp: 1700000000000 }];
    persistActivityLog(log);
    expect(localStorage.getItem(ACTIVITY_STORAGE_KEY)).not.toBeNull();
    expect(loadActivityLog()).toEqual(log);
  });

  it("hanya menyimpan 200 entri terakhir", () => {
    persistActivityLog(Array.from({ length: 250 }, (_, i) => ({ type: "x", detail: String(i), timestamp: i })));
    const saved = loadActivityLog();
    expect(saved).toHaveLength(200);
    expect(saved[0].detail).toBe("50");
  });

  it("data rusak di storage -> array kosong, tidak melempar error", () => {
    localStorage.setItem(ACTIVITY_STORAGE_KEY, "{bukan json");
    expect(loadActivityLog()).toEqual([]);
  });
});

describe("helper waktu & teks", () => {
  it("isToday", () => {
    expect(isToday(Date.now())).toBe(true);
    expect(isToday(Date.now() - 3 * 86400000)).toBe(false);
  });

  it("formatRelativeTime", () => {
    expect(formatRelativeTime(Date.now())).toBe("Baru saja");
    expect(formatRelativeTime(Date.now() - 5 * 60000)).toBe("5 min ago");
    expect(formatRelativeTime(Date.now() - 3 * 3600000)).toBe("3 hr ago");
    expect(formatRelativeTime(Date.now() - 2 * 86400000)).toBe("2 day ago");
  });

  it("countTableRows & buildGeneratorDetail", () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |";
    expect(countTableRows(table)).toBe(2);
    expect(buildGeneratorDetail("testcase", table)).toBe("2 test cases generated");
    expect(buildGeneratorDetail("testdata", "| a |\n|---|\n| 1 |")).toBe("1 row generated");
    expect(buildGeneratorDetail("rca", "")).toBe("Root cause analysis completed");
    expect(buildGeneratorDetail("tak-dikenal", "")).toBe("");
  });
});

describe("parseJsonResponse", () => {
  const res = (body) => ({ text: async () => body });

  it("parse JSON valid", async () => {
    expect(await parseJsonResponse(res('{"a":1}'))).toEqual({ a: 1 });
  });

  it("body kosong -> pesan jelas bahwa backend tidak merespon", async () => {
    await expect(parseJsonResponse(res(""))).rejects.toThrow(/Backend tidak merespon/);
  });

  it("body bukan JSON -> pesan berisi potongan respons", async () => {
    await expect(parseJsonResponse(res("<html>502 Bad Gateway</html>"))).rejects.toThrow(/Response dari server tidak valid: <html>502/);
  });
});
