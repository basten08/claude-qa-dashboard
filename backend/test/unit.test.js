const test = require("node:test");
const assert = require("node:assert/strict");

const { isValidDateString } = require("../lib/common");
const { isValidIdentifier } = require("../lib/db");
const gen = require("../lib/dummyGenerator");
const { compareResult, parseTestCasesFromRows } = require("../routes/testRunner");
const { REPORT_CONFIG, getBusinessDatePlus1 } = require("../routes/reportGen");
const { percentile, summarizeTimings } = require("../routes/perf");
const { escapeJql, countBy } = require("../routes/jira");
const { safeDecode } = require("../routes/upload");

test("isValidDateString: hanya YYYY-MM-DD yang benar-benar ada", () => {
  assert.ok(isValidDateString("2026-02-28"));
  assert.ok(isValidDateString("2028-02-29")); // kabisat
  for (const bad of ["2026-02-30", "2026-13-01", "26-01-01", "2026-01-01; id", "2026-01-01 ", "", null, undefined, 20260101]) {
    assert.equal(isValidDateString(bad), false, String(bad));
  }
});

test("isValidIdentifier: menolak karakter berbahaya", () => {
  assert.ok(isValidIdentifier("BTN_TARIK_TUNAI"));
  assert.ok(isValidIdentifier("t1$"));
  for (const bad of ["T1; DROP TABLE X", "a b", "1abc", "a-b", "`x`", "", null]) assert.equal(isValidIdentifier(bad), false, String(bad));
});

test("getBusinessDatePlus1: H+1 termasuk pergantian bulan/tahun", () => {
  assert.equal(getBusinessDatePlus1("2026-10-14"), "2026-10-15");
  assert.equal(getBusinessDatePlus1("2026-12-31"), "2027-01-01");
  assert.equal(getBusinessDatePlus1("2028-02-28"), "2028-02-29");
});

test("REPORT_CONFIG: nama tabel/script/kolom aman karena diinterpolasi ke SQL & perintah SSH", () => {
  for (const [type, cfg] of Object.entries(REPORT_CONFIG)) {
    for (const t of cfg.checkTables || []) assert.match(t, /^[A-Za-z_][A-Za-z0-9_]*$/, `${type} tabel ${t}`);
    if (cfg.checkDateColumn) assert.match(cfg.checkDateColumn, /^[A-Za-z_][A-Za-z0-9_]*$/, `${type} kolom`);
    if (cfg.script) assert.match(cfg.script, /^[\w.-]+\.sh$/, `${type} script`);
    if (cfg.dateMode) assert.ok(["h0", "h1", "server"].includes(cfg.dateMode), `${type} dateMode`);
    assert.match(type, /^[\w.-]+$/, `reportType ${type}`); // dipakai di path SSH
  }
});

test("percentile & summarizeTimings", () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([1, 2, 3, 4, 5], 50), 3);
  assert.equal(percentile([1, 2, 3, 4, 5], 95), 5);
  assert.deepEqual(summarizeTimings([10, 20, 30]), { count: 3, avg: 20, min: 10, max: 30, p95: 30 });
  assert.deepEqual(summarizeTimings([]), { count: 0, avg: 0, min: 0, max: 0, p95: 0 });
});

test("escapeJql & countBy", () => {
  assert.equal(escapeJql('a"b\\c'), 'a\\"b\\\\c');
  assert.deepEqual(countBy([{ s: "A" }, { s: "B" }, { s: "A" }], "s"), { A: 2, B: 1 });
});

test("safeDecode: decode URI, aman untuk input rusak", () => {
  assert.equal(safeDecode("%41%20B"), "A B");
  assert.equal(safeDecode("%E0%A4%A"), "%E0%A4%A");
  assert.equal(safeDecode(undefined), "");
});

test("compareResult: cocok / tidak cocok", () => {
  const ok = compareResult({ httpStatus: 200, body: { responseCode: "00", message: "Success" } }, { httpStatus: "200 OK", responseCode: "00", responseMessage: "success" });
  assert.equal(ok.pass, true);
  const bad = compareResult({ httpStatus: 500, body: { responseCode: "99" } }, { httpStatus: "200", responseCode: "00" });
  assert.equal(bad.pass, false);
  assert.match(bad.notes, /HTTP Status: expected 200, got 500/);
  assert.match(bad.notes, /responseCode: expected 00, got 99/);
});

test("parseTestCasesFromRows: method+path, header, body", () => {
  const headers = ["TC ID", "Test Scenario", "API Endpoint", "Request Header", "Request Body", "Expected HTTP Status"];
  const rows = [
    ["TC-1", "Sukses", "POST /api/v1/x", "X-Key: abc\nAuthorization: Bearer <token>", '{"a":1}', "200 OK"],
    ["", "Tanpa method", "/api/v1/y", "", "bukan json", "400"],
  ];
  const [a, b] = parseTestCasesFromRows(headers, rows);
  assert.equal(a.method, "POST"); assert.equal(a.path, "/api/v1/x");
  assert.deepEqual(a.headers, { "X-Key": "abc" }); // header placeholder <...> dilewati
  assert.deepEqual(a.body, { a: 1 });
  assert.equal(a.expected.httpStatus, "200 OK");
  assert.equal(b.method, "POST"); // default
  assert.equal(b.tcId, "TC-2"); // id kosong -> otomatis
  assert.equal(b.body, null);
});

// ── Dummy Data generator ──────────────────────────────────
test("isSensitiveColumn", () => {
  for (const n of ["CARD_NO", "pan", "NAMA_NASABAH", "cust_name", "email", "no_hp", "nik", "ALAMAT"]) assert.ok(gen.isSensitiveColumn(n), n);
  for (const n of ["amount", "status", "terminal_id", "ref_number", "dt_server", "company", "span"]) assert.ok(!gen.isSensitiveColumn(n), n);
});

test("parseLooseDate: ISO & dd-MM-yyyy[:| ]HH:mm:ss", () => {
  assert.equal(gen.parseLooseDate("14-10-2026:09:00:00").toISOString(), "2026-10-14T09:00:00.000Z");
  assert.equal(gen.parseLooseDate("14-10-2026 09:00:00").toISOString(), "2026-10-14T09:00:00.000Z");
  assert.equal(gen.parseLooseDate("2026-10-14T09:00:00Z").toISOString(), "2026-10-14T09:00:00.000Z");
  assert.equal(gen.parseLooseDate("bukan tanggal"), null);
  assert.equal(gen.parseLooseDate({}), null);
});

test("coerceAiValue: validasi nilai AI terhadap kolom", () => {
  const str = { name: "STATUS", dataType: "varchar", maxLength: 5, nullable: false };
  assert.deepEqual(gen.coerceAiValue(str, "SUCCESSFUL"), { ok: true, value: "SUCCE" }); // dipotong
  assert.equal(gen.coerceAiValue(str, null).ok, false); // NOT NULL
  assert.equal(gen.coerceAiValue({ ...str, nullable: true }, null).value, null);
  assert.equal(gen.coerceAiValue({ name: "A", dataType: "int" }, "1,500").value, 1500);
  assert.equal(gen.coerceAiValue({ name: "A", dataType: "int" }, "abc").ok, false);
  assert.equal(gen.coerceAiValue({ name: "D", dataType: "datetime" }, "14-10-2026:09:00:00").ok, true);
  assert.equal(gen.coerceAiValue({ name: "D", dataType: "datetime" }, "xx").ok, false);
  const en = { name: "E", dataType: "enum", columnType: "enum('A','B')" };
  assert.equal(gen.coerceAiValue(en, "A").ok, true);
  assert.equal(gen.coerceAiValue(en, "Z").ok, false);
  assert.equal(gen.coerceAiValue(str, { x: 1 }).ok, false);
  assert.equal(gen.coerceAiValue(str, undefined).ok, false);
});

test("generateValueForColumn: kolom sensitif tidak menyalin data asli; identity dilewati", () => {
  const realCard = "4111111111111111";
  const col = { name: "CARD_NO", dataType: "varchar", maxLength: 19, nullable: true };
  for (let i = 0; i < 20; i++) assert.notEqual(gen.generateValueForColumn(col, [realCard]), realCard);
  assert.match(String(gen.generateValueForColumn(col, [realCard])), /^\d{16}$/);
  assert.equal(gen.generateValueForColumn({ name: "ID", dataType: "int", isIdentity: true }, []), undefined);
  // kolom non-sensitif: pakai nilai referensi asli
  assert.equal(gen.generateValueForColumn({ name: "STATUS", dataType: "varchar", maxLength: 10 }, ["SUCCESS"]), "SUCCESS");
});

test("generateDummyRows: jumlah baris benar & kolom identity tidak ikut", () => {
  const cols = [{ name: "ID", dataType: "int", isIdentity: true }, { name: "AMOUNT", dataType: "int" }, { name: "STATUS", dataType: "varchar", maxLength: 8 }];
  const rows = gen.generateDummyRows(cols, 7, {});
  assert.equal(rows.length, 7);
  for (const r of rows) { assert.ok(!("ID" in r)); assert.ok("AMOUNT" in r && "STATUS" in r); }
});

test("explainDbError: petunjuk per jenis error koneksi", () => {
  const { explainDbError } = require("../lib/db");
  const e = (code, message) => Object.assign(new Error(message), { code });
  assert.match(explainDbError(e("ETIMEDOUT", "connect ETIMEDOUT"), { host: "10.1.1.1", port: 3306 }), /10\.1\.1\.1:3306 tidak terjangkau.*VPN/);
  assert.match(explainDbError(e("ECONNREFUSED", "connect ECONNREFUSED"), { port: 3306 }), /menolak koneksi/);
  assert.match(explainDbError(e("ER_ACCESS_DENIED_ERROR", "Access denied")), /user\/password salah/);
  assert.equal(explainDbError(e("X", "lain")), "lain");
});
