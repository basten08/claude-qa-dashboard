const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeSchema, parseSqlRefs, parseTriggerNewAssignments, buildAnalysisText, splitTopLevel } = require("../lib/dbAnalyzer");
const { makeMatcher } = require("../routes/dbAnalyst");

const col = (name, type = "int", extra = {}) => ({ name, type, nullable: true, default: null, extra: "", comment: "", generated: null, identity: false, ...extra });

// Skema mini: bank (master) <- terminal <- trx (transaksi) -> trx_summary (diisi procedure) ; customer_log terisolasi
const META = {
  engine: "mysql", database: "atm",
  tables: [
    { name: "bank", rows: 10, columns: [col("bank_id", "int", { extra: "auto_increment" }), col("bank_name", "varchar(50)")], pk: ["bank_id"], fks: [], indexes: [] },
    { name: "terminal", rows: 100, columns: [col("terminal_id", "varchar(16)"), col("bank_id"), col("created_at", "datetime", { default: "CURRENT_TIMESTAMP" })],
      pk: ["terminal_id"], fks: [{ name: "fk_term_bank", cols: ["bank_id"], refTable: "bank", refCols: ["bank_id"] }], indexes: [] },
    { name: "trx", rows: 5000, columns: [col("trx_id"), col("terminal_id", "varchar(16)"), col("amount", "decimal(18,2)"), col("fee", "decimal(18,2)"), col("total", "decimal(18,2)", { generated: "amount + fee" })],
      pk: ["trx_id"], fks: [], indexes: [] }, // terminal_id: relasi tersirat (tanpa FK)
    { name: "trx_summary", rows: 30, columns: [col("terminal_id", "varchar(16)"), col("total_amount", "decimal(18,2)"), col("trx_count")], pk: ["terminal_id"], fks: [], indexes: [] },
    { name: "customer_log", rows: 0, columns: [col("msg", "text")], pk: [], fks: [], indexes: [] },
  ],
  views: [{ name: "v_trx_bank", definition: "select t.trx_id, b.bank_name from trx t join terminal tm on tm.terminal_id = t.terminal_id join bank b on b.bank_id = tm.bank_id" }],
  triggers: [{ name: "trg_trx_bi", table: "trx", timing: "BEFORE", event: "INSERT", body: "BEGIN SET NEW.fee = NEW.amount * 0.01; END" }],
  routines: [{ name: "sp_build_summary", type: "PROCEDURE", body: "BEGIN DELETE FROM trx_summary; INSERT INTO trx_summary (terminal_id, total_amount, trx_count) SELECT t.terminal_id, SUM(t.amount) AS total_amount, COUNT(*) cnt FROM trx t GROUP BY t.terminal_id; END" }],
  events: [], sequences: [],
};

test("parseSqlRefs: baca/tulis & assignment kolom dari INSERT..SELECT dan UPDATE..SET", () => {
  const known = new Set(["TRX", "TRX_SUMMARY", "TERMINAL"]);
  const r = parseSqlRefs("-- komentar FROM bank\nINSERT INTO trx_summary (terminal_id, total_amount) SELECT t.terminal_id, SUM(t.amount) total FROM trx t JOIN terminal x ON 1=1; UPDATE trx SET amount = amount + 1, fee = 0 WHERE 1=1", known);
  assert.deepEqual(r.writes.sort(), ["TRX", "TRX_SUMMARY"]);
  assert.deepEqual(r.reads.sort(), ["TERMINAL", "TRX"]); // "bank" di komentar diabaikan
  assert.deepEqual(r.assignments.find((a) => a.column === "TOTAL_AMOUNT"), { table: "TRX_SUMMARY", column: "TOTAL_AMOUNT", expr: "SUM(t.amount)" });
  assert.equal(r.assignments.find((a) => a.column === "FEE").expr, "0");
});

test("parseTriggerNewAssignments: MySQL SET NEW.x & Oracle :NEW.x :=", () => {
  assert.deepEqual(parseTriggerNewAssignments("SET NEW.fee = NEW.amount * 0.01;"), [{ column: "FEE", expr: "NEW.amount * 0.01" }]);
  assert.deepEqual(parseTriggerNewAssignments("BEGIN :NEW.id := trx_seq.NEXTVAL; END;"), [{ column: "ID", expr: "trx_seq.NEXTVAL" }]);
});

test("splitTopLevel mengabaikan koma di dalam kurung", () => {
  assert.deepEqual(splitTopLevel("a, f(b, c), d"), ["a", "f(b, c)", "d"]);
});

test("analyzeSchema: role tabel, level alur, relasi tersirat, lineage & temuan", () => {
  const a = analyzeSchema(META);
  const role = Object.fromEntries(a.tableInfo.map((t) => [t.name, t.role]));
  assert.equal(role.bank, "master");
  assert.equal(role.trx, "transaction");
  assert.equal(role.trx_summary, "derived");
  assert.equal(role.customer_log, "log");

  const level = Object.fromEntries(a.tableInfo.map((t) => [t.name, t.level]));
  assert.ok(level.bank < level.terminal && level.terminal < level.trx && level.trx < level.trx_summary);

  assert.ok(a.relations.some((r) => r.kind === "inferred" && r.from === "trx" && r.to === "terminal"));

  const src = (t, c) => a.lineage.find((l) => l.table === t && l.column === c).sources.map((s) => s.kind);
  assert.deepEqual(src("bank", "bank_id"), ["generated"]);
  assert.deepEqual(src("terminal", "bank_id"), ["foreign_key"]);
  assert.deepEqual(src("terminal", "created_at"), ["default"]);
  assert.deepEqual(src("trx", "total"), ["computed"]);
  assert.deepEqual(src("trx", "fee"), ["trigger"]);
  assert.deepEqual(src("trx_summary", "total_amount"), ["process"]);
  assert.deepEqual(src("bank", "bank_name"), ["input"]);

  assert.ok(a.findings.some((f) => f.table === "customer_log" && /Primary Key/.test(f.message)));
  assert.ok(a.findings.some((f) => f.table === "terminal" && /tidak di-index/.test(f.message)));
  assert.equal(a.processes.find((p) => p.name === "v_trx_bank").reads.sort().join(","), "bank,terminal,trx");

  const text = buildAnalysisText(META, a);
  assert.match(text, /procedure sp_build_summary: reads \[trx\] -> writes \[trx_summary\]/);
});

test("analyzeSchema: siklus relasi terdeteksi & tidak membuat loop tak berujung", () => {
  const a = analyzeSchema({
    engine: "mysql", database: "x",
    tables: [
      { name: "a", columns: [col("id"), col("b_id")], pk: ["id"], fks: [{ name: "f1", cols: ["b_id"], refTable: "b", refCols: ["id"] }], indexes: [] },
      { name: "b", columns: [col("id"), col("a_id")], pk: ["id"], fks: [{ name: "f2", cols: ["a_id"], refTable: "a", refCols: ["id"] }], indexes: [] },
    ],
  });
  assert.equal(a.cycles.length, 1);
  assert.ok(a.findings.some((f) => /Siklus relasi/.test(f.message)));
});

test("makeMatcher: nama persis & prefix *", () => {
  const m = makeMatcher(["ATMC_*", "bank"]);
  assert.ok(m("atmc_trx") && m("BANK"));
  assert.ok(!m("terminal"));
  assert.ok(makeMatcher([])("apa_saja"));
});

test("stripSql: komentar berisi apostrof & literal berisi -- / ; tidak merusak parsing, literal dipulihkan", () => {
  const r = parseSqlRefs("-- it's FROM x\nINSERT INTO claim (a, b) VALUES ('Perf, -- seed', NOW()) /* FROM y */", new Set(["CLAIM", "X", "Y"]));
  assert.deepEqual(r.reads, []);
  assert.deepEqual(r.assignments.map((a) => a.expr), ["'Perf, -- seed'", "NOW()"]);
  assert.deepEqual(parseTriggerNewAssignments("SET NEW.p = CONCAT('a;b', NEW.c);"), [{ column: "P", expr: "CONCAT('a;b', NEW.c)" }]);
});
