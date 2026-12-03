const { createRouter } = require("../lib/asyncRouter");
const { isValidIdentifier, mysqlConnect, oracleConnect, explainDbError } = require("../lib/db");
const { analyzeSchema, buildAnalysisText } = require("../lib/dbAnalyzer");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── DB ANALYST: struktur, topologi, alur data, lineage ────
// ══════════════════════════════════════════════════════════
// Hanya membaca METADATA (data dictionary): tabel, kolom, constraint, index, view, trigger,
// procedure/function, event/job, sequence. Tidak ada SELECT ke isi tabel & tidak ada perintah tulis.
// Kredensial hanya dipakai untuk request ini lalu dibuang — tidak disimpan & tidak di-log.

const DB_ANALYST_MAX_TABLES = 500;
const BODY_MAX = 20000;

const lc = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
const clip = (s) => (s == null ? null : String(s).slice(0, BODY_MAX));

function parseFilter(raw) {
  return String(raw || "").split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);
}

// Filter mendukung nama persis atau prefix dengan "*" di akhir (contoh: ATMC_*).
function makeMatcher(filter) {
  if (!filter.length) return () => true;
  const rules = filter.map((f) => f.toUpperCase());
  return (name) => rules.some((r) => (r.endsWith("*") ? name.toUpperCase().startsWith(r.slice(0, -1)) : name.toUpperCase() === r));
}

async function readMysqlMeta(conn, database, match) {
  const q = async (sql, params = [database]) => (await conn.query(sql, params))[0].map(lc);
  const tables = new Map();
  for (const r of await q(`SELECT TABLE_NAME name, TABLE_ROWS row_est, TABLE_COMMENT cmt, ENGINE eng
    FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`)) {
    if (match(r.name)) tables.set(r.name, { name: r.name, rows: r.row_est == null ? null : Number(r.row_est), comment: r.cmt || "", storage: r.eng, columns: [], pk: [], fks: [], indexes: [] });
  }
  if (tables.size > DB_ANALYST_MAX_TABLES) return { tooMany: tables.size };

  let cols;
  try {
    cols = await q(`SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA x, COLUMN_COMMENT cm, COLUMN_KEY k, GENERATION_EXPRESSION g
      FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`);
  } catch {
    cols = await q(`SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA x, COLUMN_COMMENT cm, COLUMN_KEY k
      FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`);
  }
  for (const r of cols) {
    const t = tables.get(r.t);
    if (!t) continue;
    t.columns.push({ name: r.c, type: r.ty, nullable: r.n === "YES", default: r.d, extra: r.x || "", comment: r.cm || "", generated: r.g || null, identity: false });
  }

  const fkMap = new Map();
  for (const r of await q(`SELECT k.CONSTRAINT_NAME cn, k.TABLE_NAME t, k.COLUMN_NAME c, k.REFERENCED_TABLE_NAME rt, k.REFERENCED_COLUMN_NAME rc, r.UPDATE_RULE ur, r.DELETE_RULE dr
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
    JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`)) {
    const t = tables.get(r.t);
    if (!t) continue;
    const key = r.t + "|" + r.cn;
    if (!fkMap.has(key)) { const fk = { name: r.cn, cols: [], refTable: r.rt, refCols: [], onDelete: r.dr, onUpdate: r.ur }; fkMap.set(key, fk); t.fks.push(fk); }
    fkMap.get(key).cols.push(r.c); fkMap.get(key).refCols.push(r.rc);
  }

  const ixMap = new Map();
  for (const r of await q(`SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE nu, COLUMN_NAME c FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`)) {
    const t = tables.get(r.t);
    if (!t) continue;
    if (r.i === "PRIMARY") { t.pk.push(r.c); continue; }
    const key = r.t + "|" + r.i;
    if (!ixMap.has(key)) { const ix = { name: r.i, unique: Number(r.nu) === 0, cols: [] }; ixMap.set(key, ix); t.indexes.push(ix); }
    ixMap.get(key).cols.push(r.c);
  }

  const views = (await q(`SELECT TABLE_NAME name, VIEW_DEFINITION def FROM INFORMATION_SCHEMA.VIEWS WHERE TABLE_SCHEMA = ?`))
    .map((r) => ({ name: r.name, definition: clip(r.def) }));
  const triggers = (await q(`SELECT TRIGGER_NAME name, EVENT_OBJECT_TABLE tbl, ACTION_TIMING tm, EVENT_MANIPULATION ev, ACTION_STATEMENT body
    FROM INFORMATION_SCHEMA.TRIGGERS WHERE TRIGGER_SCHEMA = ?`))
    .map((r) => ({ name: r.name, table: r.tbl, timing: r.tm, event: r.ev, body: clip(r.body) }));
  const routines = (await q(`SELECT ROUTINE_NAME name, ROUTINE_TYPE ty, ROUTINE_DEFINITION body FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ?`))
    .map((r) => ({ name: r.name, type: r.ty, body: clip(r.body) }));
  let events = [];
  try {
    events = (await q(`SELECT EVENT_NAME name, EVENT_DEFINITION body, INTERVAL_VALUE iv, INTERVAL_FIELD f, EXECUTE_AT ea, STATUS st
      FROM INFORMATION_SCHEMA.EVENTS WHERE EVENT_SCHEMA = ?`))
      .map((r) => ({ name: r.name, body: clip(r.body), schedule: (r.iv ? `EVERY ${r.iv} ${r.f}` : r.ea ? `AT ${r.ea}` : "") + (r.st ? ` (${r.st})` : "") }));
  } catch {}

  return { tables: [...tables.values()], views, triggers, routines, events, sequences: [] };
}

async function readOracleMeta(conn, owner, match) {
  const q = async (sql, binds = { owner }) => (await conn.execute(sql, binds)).rows.map(lc);
  const tables = new Map();
  for (const r of await q(`SELECT t.table_name name, t.num_rows row_est, c.comments cmt FROM all_tables t
    LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name
    WHERE t.owner = :owner AND t.table_name NOT LIKE 'BIN$%' ORDER BY t.table_name`)) {
    if (match(r.name)) tables.set(r.name, { name: r.name, rows: r.row_est == null ? null : Number(r.row_est), comment: r.cmt || "", columns: [], pk: [], fks: [], indexes: [] });
  }
  if (tables.size > DB_ANALYST_MAX_TABLES) return { tooMany: tables.size };

  let cols;
  const colSql = (extra) => `SELECT c.table_name t, c.column_name c, c.data_type ty, c.data_length dl, c.data_precision dp, c.data_scale ds, c.nullable n,
      c.data_default d, cc.comments cm${extra}
    FROM all_tab_cols c LEFT JOIN all_col_comments cc ON cc.owner = c.owner AND cc.table_name = c.table_name AND cc.column_name = c.column_name
    WHERE c.owner = :owner AND c.hidden_column = 'NO' ORDER BY c.table_name, c.column_id`;
  try { cols = await q(colSql(", c.identity_column idc, c.virtual_column vc")); }
  catch { cols = await q(colSql("")); } // Oracle < 12c belum punya identity_column
  for (const r of cols) {
    const t = tables.get(r.t);
    if (!t) continue;
    const type = r.dp ? `${r.ty}(${r.dp}${r.ds ? "," + r.ds : ""})` : /CHAR/.test(r.ty) ? `${r.ty}(${r.dl})` : r.ty;
    const def = r.d == null ? null : String(r.d).trim();
    const isVirtual = r.vc === "YES";
    t.columns.push({ name: r.c, type, nullable: r.n === "Y", default: isVirtual ? null : def, extra: "", comment: r.cm || "", generated: isVirtual ? def : null, identity: r.idc === "YES" });
  }

  const fkMap = new Map();
  for (const r of await q(`SELECT c.constraint_name cn, c.constraint_type ct, c.table_name t, cc.column_name col, rc.table_name rt, rcc.column_name rcol, c.delete_rule dr
    FROM all_constraints c
    JOIN all_cons_columns cc ON cc.owner = c.owner AND cc.constraint_name = c.constraint_name
    LEFT JOIN all_constraints rc ON rc.owner = c.r_owner AND rc.constraint_name = c.r_constraint_name
    LEFT JOIN all_cons_columns rcc ON rcc.owner = rc.owner AND rcc.constraint_name = rc.constraint_name AND rcc.position = cc.position
    WHERE c.owner = :owner AND c.constraint_type IN ('P','R') ORDER BY c.table_name, c.constraint_name, cc.position`)) {
    const t = tables.get(r.t);
    if (!t) continue;
    if (r.ct === "P") { t.pk.push(r.col); continue; }
    const key = r.t + "|" + r.cn;
    if (!fkMap.has(key)) { const fk = { name: r.cn, cols: [], refTable: r.rt, refCols: [], onDelete: r.dr, onUpdate: "NO ACTION" }; fkMap.set(key, fk); t.fks.push(fk); }
    fkMap.get(key).cols.push(r.col); fkMap.get(key).refCols.push(r.rcol);
  }

  const ixMap = new Map();
  for (const r of await q(`SELECT i.table_name t, i.index_name ix, i.uniqueness u, c.column_name col FROM all_indexes i
    JOIN all_ind_columns c ON c.index_owner = i.owner AND c.index_name = i.index_name
    WHERE i.table_owner = :owner ORDER BY i.table_name, i.index_name, c.column_position`)) {
    const t = tables.get(r.t);
    if (!t) continue;
    const key = r.t + "|" + r.ix;
    if (!ixMap.has(key)) { const ix = { name: r.ix, unique: r.u === "UNIQUE", cols: [] }; ixMap.set(key, ix); t.indexes.push(ix); }
    ixMap.get(key).cols.push(r.col);
  }

  const views = (await q(`SELECT view_name name, text def FROM all_views WHERE owner = :owner`)).map((r) => ({ name: r.name, definition: clip(r.def) }));
  const triggers = (await q(`SELECT trigger_name name, table_name tbl, trigger_type tm, triggering_event ev, trigger_body body FROM all_triggers WHERE owner = :owner`))
    .map((r) => ({ name: r.name, table: r.tbl, timing: r.tm, event: r.ev, body: clip(r.body) }));

  // Source procedure/function/package body digabung per objek (dibatasi BODY_MAX karakter).
  const src = new Map();
  for (const r of await q(`SELECT name, type, text FROM all_source WHERE owner = :owner AND type IN ('PROCEDURE','FUNCTION','PACKAGE BODY') ORDER BY name, type, line`)) {
    const key = r.name + "|" + r.type;
    if (!src.has(key)) src.set(key, { name: r.name, type: r.type, body: "" });
    const o = src.get(key);
    if (o.body.length < BODY_MAX) o.body += r.text;
  }
  const routines = [...src.values()];

  let events = [];
  try {
    events = (await q(`SELECT job_name name, job_action body, repeat_interval ri, enabled en FROM all_scheduler_jobs WHERE owner = :owner`))
      .map((r) => ({ name: r.name, body: clip(r.body), schedule: (r.ri || "") + (r.en ? ` (enabled=${r.en})` : "") }));
  } catch {}
  const sequences = (await q(`SELECT sequence_name name FROM all_sequences WHERE sequence_owner = :owner`)).map((r) => ({ name: r.name }));

  return { tables: [...tables.values()], views, triggers, routines, events, sequences };
}

router.post("/api/db-analyst/analyze", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName, schema, tables: tableFilter } = req.body || {};
  if (!["mysql", "oracle"].includes(engine)) return res.status(400).json({ error: "Engine tidak dikenali (pilih MySQL atau Oracle)." });
  if (!host || !user) return res.status(400).json({ error: "Host dan User wajib diisi." });
  if (engine === "mysql" && !isValidIdentifier(database)) return res.status(400).json({ error: "Nama database tidak valid." });
  if (engine === "oracle" && !serviceName) return res.status(400).json({ error: "Service Name wajib diisi." });
  const owner = engine === "oracle" ? String(schema || user).toUpperCase() : null;
  if (engine === "oracle" && !isValidIdentifier(owner)) return res.status(400).json({ error: "Nama schema/owner tidak valid." });
  const filter = parseFilter(tableFilter);
  if (filter.some((t) => !isValidIdentifier(t.replace(/\*$/, "")))) return res.status(400).json({ error: "Filter tabel tidak valid (gunakan nama tabel atau prefix diakhiri *, dipisah koma)." });

  let raw;
  try {
    if (engine === "mysql") {
      const conn = await mysqlConnect({ host, port, user, password, database });
      try { raw = await readMysqlMeta(conn, database, makeMatcher(filter)); } finally { await conn.end(); }
    } else {
      const conn = await oracleConnect({ host, port, user, password, serviceName });
      try { raw = await readOracleMeta(conn, owner, makeMatcher(filter)); } finally { await conn.close(); }
    }
  } catch (err) {
    return res.status(500).json({ error: "Gagal membaca metadata database: " + explainDbError(err, { host, port: port || (engine === "mysql" ? 3306 : 1521) }) });
  }

  if (raw.tooMany) return res.status(413).json({ error: `Tabel terlalu banyak (${raw.tooMany}). Isi filter tabel (maks ${DB_ANALYST_MAX_TABLES}), contoh: ATMC_*, TRX_*.` });
  if (!raw.tables.length) return res.status(404).json({ error: "Tidak ada tabel ditemukan (cek nama database/schema, hak akses, atau filter tabel)." });

  const meta = { engine, database: engine === "mysql" ? database : owner, ...raw };
  const analysis = analyzeSchema(meta);
  res.json({
    engine, database: meta.database, generatedAt: new Date().toISOString(),
    meta: {
      tables: meta.tables,
      views: meta.views.map((v) => ({ name: v.name, definition: v.definition })),
      triggers: meta.triggers, routines: meta.routines.map((r) => ({ name: r.name, type: r.type, hasBody: !!r.body, length: (r.body || "").length })),
      events: meta.events, sequences: meta.sequences,
    },
    analysis,
    analysisText: buildAnalysisText(meta, analysis),
  });
});

module.exports = { router, DB_ANALYST_MAX_TABLES, makeMatcher };
