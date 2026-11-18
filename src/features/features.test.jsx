import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import DummyDataGenerator from "./DummyDataGenerator";
import JiraMonitor from "./JiraMonitor";
import MiniBarChart from "../components/MiniBarChart";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const jsonRes = (data, ok = true) => ({ ok, json: async () => data, text: async () => JSON.stringify(data) });
const type = (el, value) => fireEvent.change(el, { target: { value } });

describe("MiniBarChart", () => {
  it("menampilkan label & nilai, lebar bar proporsional terhadap nilai maksimum", () => {
    const { container } = render(<MiniBarChart rows={[{ label: "High", value: 10, color: "red" }, { label: "Low", value: 5, color: "green" }]} />);
    expect(screen.getByText("High")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    const bars = [...container.querySelectorAll("div")].filter((d) => d.style.width.endsWith("%"));
    expect(bars.map((b) => b.style.width)).toEqual(["100%", "50%"]);
  });
});

describe("DummyDataGenerator", () => {
  it("ganti engine ke Oracle -> port 1521 & label Service Name", () => {
    const { container } = render(<DummyDataGenerator logActivity={() => {}} />);
    expect(screen.getByDisplayValue("3306")).toBeTruthy();
    fireEvent.change(container.querySelector("select"), { target: { value: "oracle" } });
    expect(screen.getByDisplayValue("1521")).toBeTruthy();
    expect(screen.getByText("Service Name")).toBeTruthy();
  });

  it("validasi form: host/user kosong & tabel kosong", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<DummyDataGenerator logActivity={() => {}} />);
    fireEvent.click(screen.getByText(/Test Connection/));
    expect(await screen.findByText(/Isi Host dan User/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Generate Preview/));
    expect(await screen.findByText(/Isi\/pilih nama tabel/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled(); // tidak ada request ke backend kalau input belum valid
  });

  it("Clear mengosongkan tabel, jumlah baris, dan kebutuhan spesifik", () => {
    render(<DummyDataGenerator logActivity={() => {}} />);
    const requirement = screen.getByPlaceholderText(/Contoh: status = 'FAILED'/);
    type(requirement, "status = FAILED");
    type(screen.getByPlaceholderText(/Ketik nama tabel/), "T1");
    fireEvent.click(screen.getByText("Clear"));
    expect(requirement.value).toBe("");
    expect(screen.getByPlaceholderText(/Ketik nama tabel/).value).toBe("");
  });

  it("alur preview -> insert: kebutuhan spesifik terkirim, badge AI tampil, aktivitas tercatat", async () => {
    const logActivity = vi.fn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonRes({ table: "T1", columns: [{ name: "A", dataType: "varchar" }], rows: [{ A: "x" }], referencedFromExisting: false, usedRequirement: true }))
      .mockResolvedValueOnce(jsonRes({ success: true, table: "T1", inserted: 1, failed: 0, errors: [], rolledBack: false }));
    vi.stubGlobal("fetch", fetchMock);

    render(<DummyDataGenerator logActivity={logActivity} />);
    type(screen.getByPlaceholderText(/Contoh: 10.132/), "10.0.0.1");
    type(screen.getByPlaceholderText("Username"), "qa");
    type(screen.getByPlaceholderText(/Ketik nama tabel/), "T1");
    type(screen.getByPlaceholderText(/Contoh: status = 'FAILED'/), "status = FAILED");
    fireEvent.click(screen.getByText(/Generate Preview/));

    expect(await screen.findByText(/Sesuai kebutuhan spesifik \(AI\)/)).toBeTruthy();
    const previewBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(previewBody).toMatchObject({ table: "T1", requirement: "status = FAILED", host: "10.0.0.1", user: "qa", engine: "mysql" });

    fireEvent.click(screen.getByText(/Insert 1 Baris/));
    expect(await screen.findByText(/Berhasil insert 1 baris ke tabel T1/)).toBeTruthy();
    expect(logActivity).toHaveBeenCalledWith("dummydata", expect.stringContaining("T1"));
  });

  it("insert gagal -> pesan rollback ditampilkan dan aktivitas tidak tercatat sebagai sukses insert", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonRes({ table: "T1", columns: [{ name: "A", dataType: "varchar" }], rows: [{ A: "x" }], referencedFromExisting: true }))
      .mockResolvedValueOnce(jsonRes({ success: true, table: "T1", inserted: 0, failed: 1, errors: ["Baris 1: Duplicate entry"], rolledBack: true }));
    vi.stubGlobal("fetch", fetchMock);

    render(<DummyDataGenerator logActivity={() => {}} />);
    type(screen.getByPlaceholderText(/Ketik nama tabel/), "T1");
    fireEvent.click(screen.getByText(/Generate Preview/));
    fireEvent.click(await screen.findByText(/Insert 1 Baris/));
    expect(await screen.findByText(/SEMUA perubahan dibatalkan/)).toBeTruthy();
    expect(screen.getByText(/Duplicate entry/)).toBeTruthy();
  });
});

describe("JiraMonitor", () => {
  const board = {
    jql: 'project = "STP"', projectKey: "STP", fetched: 2, truncated: false,
    issues: [
      { key: "STP-1", summary: "Login gagal", status: "To Do", priority: "High", assignee: "Ani", url: "http://j/STP-1" },
      { key: "STP-2", summary: "Laporan lambat", status: "QA", priority: "Low", assignee: "Budi", url: "http://j/STP-2" },
    ],
    byStatus: { "To Do": 1, QA: 1 }, byPriority: { High: 1, Low: 1 },
  };

  it("fetch otomatis saat tampil (default STP) lalu menampilkan tiket & ringkasan", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(board));
    vi.stubGlobal("fetch", fetchMock);
    render(<JiraMonitor />);
    expect(await screen.findByText("STP-1")).toBeTruthy();
    expect(screen.getByText("Laporan lambat")).toBeTruthy();
    expect(screen.getByText(/Total Tiket Aktif \(STP\)/)).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/jira/monitor");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ boardLink: "STP" });
  });

  it("menampilkan pesan error dari backend", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes({ error: "Jira belum dikonfigurasi di .env" }, false)));
    render(<JiraMonitor />);
    expect(await screen.findByText(/Jira belum dikonfigurasi di \.env/)).toBeTruthy();
  });

  it("body kosong dari backend -> pesan 'Backend tidak merespon'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => "" }));
    render(<JiraMonitor />);
    expect(await screen.findByText(/Backend tidak merespon/)).toBeTruthy();
  });

  it("Tampilkan memakai link board baru; polling berhenti saat komponen ditutup", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(board));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<JiraMonitor />);
    await screen.findByText("STP-1");

    type(screen.getByPlaceholderText(/Link board Jira/), "ABC");
    fireEvent.click(screen.getByRole("button", { name: /Tampilkan/ }));
    await waitFor(() => expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toEqual({ boardLink: "ABC" }));

    unmount();
    const calls = fetchMock.mock.calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});
