// Tes API: hanya jalur validasi/penolakan — tidak ada yang menyentuh DB, SSH, Jira, atau Anthropic.
// Kredensial dikosongkan SEBELUM app dimuat (dotenv tidak menimpa variabel yang sudah ada).
for (const k of ["ANTHROPIC_API_KEY", "JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "MYSQL_HOST", "SSH_HOST"]) process.env[k] = "";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const app = require("../app");
const { createRouter } = require("../lib/asyncRouter");

let server, base;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const post = (path, body) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("GET /health", async () => {
  const r = await fetch(base + "/health");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: "ok" });
});

test("GET /api/report-gen/meta mengembalikan semua report type", async () => {
  const r = await fetch(base + "/api/report-gen/meta");
  assert.equal(r.status, 200);
  const meta = await r.json();
  assert.ok(meta.ATMCTarikTunai && meta.NewACMEJH0);
});

test("semua route terpasang (bukan 404) dan menolak body kosong dengan benar", async () => {
  const expected = {
    "/api/claude": 500, // API key kosong -> ditolak sebelum memanggil Anthropic
    "/api/jira/fetch": 400, "/api/jira/monitor": 400,
    "/api/upload": 400, "/api/run-tests": 400, "/api/parse-testcases": 400, "/api/parse-testcases-link": 400,
    "/api/report-gen/list-scripts": 400, "/api/report-gen/check": 400, "/api/report-gen/generate": 400,
    "/api/perf/api": 400, "/api/perf/report-gen": 400,
    "/api/dummy-data/test-connection": 400, "/api/dummy-data/list-tables": 400, "/api/dummy-data/preview": 400, "/api/dummy-data/insert": 400,
    "/api/sql-gen/schema": 400,
  };
  for (const [path, status] of Object.entries(expected)) {
    const r = await post(path, {});
    assert.equal(r.status, status, `${path} -> ${r.status}`);
  }
});

test("Report Generator: tanggal berisi injeksi/tidak valid ditolak sebelum menyentuh SSH/DB", async () => {
  const bodies = [
    ["/api/report-gen/generate", { reportType: "NewACMEJH0", businessDate: "2026-01-01; id", scriptFile: "a.sh" }],
    ["/api/report-gen/generate", { reportType: "ATMCTarikTunai", businessDate: "$(reboot)" }],
    ["/api/report-gen/check", { reportType: "ATMCTarikTunai", businessDate: "abc" }],
    ["/api/perf/report-gen", { reportType: "ATMCTarikTunai", businessDate: "abc" }],
  ];
  for (const [path, body] of bodies) {
    const r = await post(path, body);
    assert.equal(r.status, 400, path);
    assert.match((await r.json()).error, /Business Date tidak valid/);
  }
});

test("Report Generator: nama script tidak valid ditolak", async () => {
  // Isi host dummy supaya lolos cek konfigurasi; validasi nama script terjadi SEBELUM koneksi apa pun dibuat.
  process.env.MYSQL_HOST = "tidak-dipakai.invalid"; process.env.SSH_HOST = "tidak-dipakai.invalid";
  try {
    for (const scriptFile of ["a.sh; id", "../x.sh", "a.sh && reboot", "a b.sh", "tanpa-ekstensi"]) {
      const r = await post("/api/report-gen/generate", { reportType: "NewACMEJH0", businessDate: "2026-01-01", scriptFile });
      assert.equal(r.status, 400, scriptFile);
      assert.match((await r.json()).error, /Nama script tidak valid/);
    }
  } finally { process.env.MYSQL_HOST = ""; process.env.SSH_HOST = ""; }
});

test("parse-testcases-link: hanya Google Sheets (anti-SSRF)", async () => {
  for (const link of ["http://169.254.169.254/latest/meta-data", "https://example.com/x.csv", "https://docs.google.com.evil.test/spreadsheets/d/abc", "file:///etc/passwd", 123]) {
    const r = await post("/api/parse-testcases-link", { link });
    assert.equal(r.status, 400, String(link));
  }
});

test("run-tests: validasi input & batas 200 test case", async () => {
  assert.equal((await post("/api/run-tests", { baseUrl: "http://x", testCases: [{}] })).status, 400);
  const many = Array.from({ length: 201 }, () => ({ path: "/a", method: "GET" }));
  const r = await post("/api/run-tests", { baseUrl: "http://x", testCases: many });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Maksimal 200/);
});

test("jira/fetch: input bukan teks tidak menjatuhkan server", async () => {
  assert.equal((await post("/api/jira/fetch", {})).status, 400);
  assert.equal((await post("/api/jira/fetch", { input: 123 })).status, 400);
  assert.equal((await fetch(base + "/health")).status, 200);
});

test("dummy-data/insert: validasi tabel & jumlah baris", async () => {
  assert.equal((await post("/api/dummy-data/insert", { engine: "mysql", table: "T1; DROP TABLE X", rows: [{}] })).status, 400);
  assert.equal((await post("/api/dummy-data/insert", { engine: "mysql", table: "T1", rows: [] })).status, 400);
  assert.equal((await post("/api/dummy-data/insert", { engine: "mysql", table: "T1", rows: Array.from({ length: 101 }, () => ({})) })).status, 400);
  assert.equal((await post("/api/dummy-data/insert", { engine: "mysql", table: "T1", rows: [[1, 2]] })).status, 400);
  assert.equal((await post("/api/dummy-data/preview", { engine: "mysql", table: "x y" })).status, 400);
});

test("asyncRouter: error di handler async jadi respons 500, proses tidak mati", async () => {
  const mini = express();
  const router = createRouter();
  router.get("/boom", async () => { throw new Error("meledak"); });
  router.post("/boom-sync", () => { throw new Error("sync"); });
  mini.use(router);
  mini.use((err, req, res, next) => res.status(500).json({ error: err.message })); // eslint-disable-line no-unused-vars
  const s = mini.listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  try {
    const b = `http://127.0.0.1:${s.address().port}`;
    const r1 = await fetch(b + "/boom");
    assert.equal(r1.status, 500);
    assert.equal((await r1.json()).error, "meledak");
    assert.equal((await fetch(b + "/boom-sync", { method: "POST" })).status, 500);
  } finally { s.close(); }
});

test("backend hanya listen di loopback secara default", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "server.js"), "utf8");
  assert.match(src, /process\.env\.HOST \|\| "127\.0\.0\.1"/);
});
