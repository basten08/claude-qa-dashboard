import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import DbAnalyst, { traceTable, buildMarkdownReport, buildQuestionContext } from "./DbAnalyst";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const jsonRes = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data, text: async () => JSON.stringify(data) });
const type = (el, value) => fireEvent.change(el, { target: { value } });
const col = (name, type = "int") => ({ name, type, nullable: true, default: null, extra: "", comment: "", generated: null, identity: false });

const RESULT = {
  engine: "mysql", database: "atm", generatedAt: "2026-12-03T00:00:00.000Z",
  meta: {
    tables: [
      { name: "bank", rows: 10, comment: "", columns: [col("bank_id")], pk: ["bank_id"], fks: [], indexes: [] },
      { name: "trx", rows: 500, comment: "", columns: [col("trx_id"), col("bank_id")], pk: ["trx_id"], fks: [{ name: "fk1", cols: ["bank_id"], refTable: "bank", refCols: ["bank_id"] }], indexes: [] },
      { name: "trx_sum", rows: 5, comment: "", columns: [col("total")], pk: [], fks: [], indexes: [] },
    ],
    views: [], triggers: [], routines: [], events: [], sequences: [],
  },
  analysis: {
    stats: { tables: 3, views: 0, triggers: 0, routines: 1, jobs: 0, sequences: 0, columns: 4, fkRelations: 1, inferredRelations: 0, levels: 3, roles: { master: 1, transaction: 1, derived: 1 } },
    tableInfo: [
      { name: "bank", role: "master", parents: [], children: ["trx"], rows: 10, columnCount: 1, writtenBy: [], readBy: [], level: 0 },
      { name: "trx", role: "transaction", parents: ["bank"], children: [], rows: 500, columnCount: 2, writtenBy: [], readBy: ["procedure:sp_sum"], level: 1 },
      { name: "trx_sum", role: "derived", parents: [], children: [], rows: 5, columnCount: 1, writtenBy: ["procedure:sp_sum"], readBy: [], level: 2 },
    ],
    relations: [{ from: "trx", to: "bank", cols: ["bank_id"], refCols: ["bank_id"], kind: "fk" }],
    processes: [{ kind: "procedure", name: "sp_sum", reads: ["trx"], writes: ["trx_sum"], assignmentCount: 1 }],
    lineage: [
      { table: "trx", column: "bank_id", type: "int", pk: false, comment: "", sources: [{ kind: "foreign_key", detail: "bank.bank_id" }] },
      { table: "trx_sum", column: "total", type: "int", pk: false, comment: "", sources: [{ kind: "process", detail: "procedure:sp_sum ← SUM(amount)" }] },
    ],
    findings: [{ severity: "high", table: "trx_sum", message: "Tabel tidak memiliki Primary Key" }],
    cycles: [],
  },
  analysisText: "Engine: mysql",
};

describe("DbAnalyst helpers", () => {
  it("traceTable: hulu lewat FK & procedure, hilir sebaliknya", () => {
    const up = traceTable(RESULT, "trx_sum", "up");
    expect(up.map((s) => `${s.from}>${s.to}`)).toEqual(["trx>trx_sum", "bank>trx"]);
    const down = traceTable(RESULT, "bank", "down");
    expect(down.map((s) => s.to)).toEqual(["trx", "trx_sum"]);
  });

  it("buildMarkdownReport memuat tabel, relasi, lineage, temuan & teks AI", () => {
    const md = buildMarkdownReport(RESULT, "# Analisa AI");
    expect(md).toMatch(/\| trx \| bank_id \| bank \| bank_id \| FK \|/);
    expect(md).toMatch(/Procedure\/Job/);
    expect(md).toMatch(/\[Tinggi\] trx_sum/);
    expect(md).toMatch(/# Analisa AI/);
  });
});

describe("Tanya Spesifik", () => {
  const withObjects = { ...RESULT, meta: { ...RESULT.meta,
    triggers: [{ name: "trg_trx_bi", table: "trx", timing: "BEFORE", event: "INSERT", body: "SET NEW.fee = NEW.amount * 0.01" }],
    views: [{ name: "v_sum", definition: "select * from trx_sum" }] } };

  it("buildQuestionContext: definisi trigger/view hanya ikut jika disebut (kata utuh)", () => {
    expect(buildQuestionContext(withObjects, "kolom fee di tabel trx dari mana?")).toMatch(/trigger trg_trx_bi[\s\S]*NEW\.amount \* 0\.01/);
    expect(buildQuestionContext(withObjects, "apa isi trx_sum?")).not.toMatch(/trg_trx_bi/); // trx_sum bukan "trx"
    expect(buildQuestionContext(withObjects, "jelaskan V_SUM")).toMatch(/view v_sum/);
    expect(buildQuestionContext(withObjects, "halo")).toBe("Engine: mysql\n\nEngine: mysql");
  });

  it("buildMarkdownReport menyertakan riwayat tanya-jawab", () => {
    expect(buildMarkdownReport(RESULT, "", [{ q: "Asal kolom total?", a: "Dari sp_sum." }])).toMatch(/# Tanya Jawab Spesifik[\s\S]*## Q1: Asal kolom total\?[\s\S]*Dari sp_sum\./);
  });

  it("alur tanya: validasi kosong, kirim pertanyaan + konteks, riwayat tampil, pertanyaan lanjutan membawa riwayat", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonRes(RESULT))
      .mockResolvedValueOnce(jsonRes({ content: [{ text: "Jawaban pertama" }] }))
      .mockResolvedValueOnce(jsonRes({ content: [{ text: "Jawaban kedua" }] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<DbAnalyst />);
    type(screen.getByPlaceholderText(/Contoh: 10.132/), "h");
    type(screen.getByPlaceholderText("Username"), "u");
    type(screen.getByPlaceholderText("Nama database"), "d");
    fireEvent.click(screen.getByText(/Analisa Database/));
    fireEvent.click(await screen.findByText(/Tanya Spesifik/));

    fireEvent.click(screen.getByText(/Tanya AI/));
    expect(await screen.findByText(/Tulis pertanyaan terlebih dahulu/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText(/Dari mana nilai kolom <TABEL>/)); // contoh pertanyaan mengisi field
    const box = screen.getByPlaceholderText(/Kolom CLAIM.latest_status_id/);
    expect(box.value).toMatch(/Dari mana nilai kolom/);
    type(box, "Kolom trx_sum.total dari mana?");
    fireEvent.click(screen.getByText(/Tanya AI/));
    expect(await screen.findByText("Jawaban pertama")).toBeTruthy();
    const first = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0].content).toMatch(/Engine: mysql[\s\S]*Pertanyaan: Kolom trx_sum\.total dari mana\?/);
    expect(box.value).toBe("");

    type(box, "Lalu tabel mana yang terdampak?");
    fireEvent.click(screen.getByText(/Tanya AI/));
    expect(await screen.findByText("Jawaban kedua")).toBeTruthy();
    const second = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(second.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(second.messages[1].content).toBe("Jawaban pertama");
    expect(second.messages[2].content).toBe("Pertanyaan: Lalu tabel mana yang terdampak?");

    fireEvent.click(screen.getByText("Hapus Riwayat"));
    expect(screen.queryByText("Jawaban pertama")).toBeNull();
  });
});

describe("DbAnalyst UI", () => {
  it("validasi: host/user & database wajib, tanpa request ke backend", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<DbAnalyst />);
    fireEvent.click(screen.getByText(/Analisa Database/));
    expect(await screen.findByText(/Isi Host dan User/)).toBeTruthy();
    type(screen.getByPlaceholderText(/Contoh: 10.132/), "10.0.0.1");
    type(screen.getByPlaceholderText("Username"), "qa");
    fireEvent.click(screen.getByText(/Analisa Database/));
    expect(await screen.findByText(/Isi nama Database/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ganti engine ke Oracle -> port 1521, Service Name & Schema", () => {
    const { container } = render(<DbAnalyst />);
    fireEvent.change(container.querySelector("select"), { target: { value: "oracle" } });
    expect(screen.getByDisplayValue("1521")).toBeTruthy();
    expect(screen.getByText("Service Name")).toBeTruthy();
    expect(screen.getByText(/Schema \/ Owner/)).toBeTruthy();
  });

  it("alur analisa: request terkirim, tab hasil tampil, aktivitas tercatat", async () => {
    const logActivity = vi.fn();
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonRes(RESULT));
    vi.stubGlobal("fetch", fetchMock);
    render(<DbAnalyst logActivity={logActivity} />);
    type(screen.getByPlaceholderText(/Contoh: 10.132/), "10.0.0.1");
    type(screen.getByPlaceholderText("Username"), "qa");
    type(screen.getByPlaceholderText("Nama database"), "atm");
    type(screen.getByPlaceholderText(/Kosongkan untuk semua tabel/), "TRX_*");
    fireEvent.click(screen.getByText(/Analisa Database/));

    expect(await screen.findByText(/Komposisi Peran Tabel/)).toBeTruthy();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/db-analyst/analyze");
    expect(body).toMatchObject({ engine: "mysql", host: "10.0.0.1", user: "qa", database: "atm", tables: "TRX_*" });
    expect(logActivity).toHaveBeenCalledWith("dbanalyst", expect.stringContaining("3 tabel"));

    fireEvent.click(screen.getByText(/Sumber Nilai/));
    expect(screen.getByText("procedure:sp_sum ← SUM(amount)")).toBeTruthy();
    fireEvent.click(screen.getByText(/Temuan \(1\)/));
    expect(screen.getByText(/Tabel tidak memiliki Primary Key/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Topologi/));
    expect(document.querySelector("svg")).toBeTruthy();
  });

  it("error backend ditampilkan", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonRes({ error: "Gagal membaca metadata database: Access denied" }, false)));
    render(<DbAnalyst />);
    type(screen.getByPlaceholderText(/Contoh: 10.132/), "h");
    type(screen.getByPlaceholderText("Username"), "u");
    type(screen.getByPlaceholderText("Nama database"), "d");
    fireEvent.click(screen.getByText(/Analisa Database/));
    expect(await screen.findByText(/Access denied/)).toBeTruthy();
  });
});
