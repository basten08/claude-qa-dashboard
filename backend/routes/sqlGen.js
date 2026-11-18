const { createRouter } = require("../lib/asyncRouter");
const { isValidIdentifier, mysqlConnect, oracleConnect } = require("../lib/db");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── SQL QUERY GENERATOR: baca schema (metadata saja) ──────
// ══════════════════════════════════════════════════════════
// Kredensial hanya dipakai untuk satu request ini lalu dibuang — tidak disimpan
// & tidak di-log. Yang dibaca cuma metadata (tabel, kolom, PK, FK), bukan isi data.

const SQL_SCHEMA_MAX_TABLES = 300;

function schemaToText(tables) {
  return Object.entries(tables).map(([name, t]) => {
    const cols = t.columns.map((c) => `${c.name} ${c.type}${c.nullable ? "" : " NOT NULL"}${t.pk.includes(c.name) ? " PK" : ""}`);
    const fks = t.fk.map((f) => `${f.col} -> ${f.refTable}.${f.refCol}`);
    return `${name} (${cols.join(", ")})` + (fks.length ? `\n  FK: ${fks.join("; ")}` : "");
  }).join("\n");
}

router.post("/api/sql-gen/schema", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName, tables: tableFilter } = req.body;
  const filter = String(tableFilter || "").split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);
  if (filter.some((t) => !isValidIdentifier(t))) return res.status(400).json({ error: "Nama tabel pada filter tidak valid." });

  const tables = {};
  const ensure = (name) => (tables[name] ||= { columns: [], pk: [], fk: [] });
  try {
    if (engine === "mysql") {
      const conn = await mysqlConnect({ host, port, user, password, database });
      try {
        const [cols] = await conn.query(
          `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_KEY k
           FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`, [database]);
        for (const r of cols) {
          if (filter.length && !filter.some((f) => f.toLowerCase() === r.t.toLowerCase())) continue;
          const t = ensure(r.t);
          t.columns.push({ name: r.c, type: r.ty, nullable: r.n === "YES" });
          if (r.k === "PRI") t.pk.push(r.c);
        }
        const [fks] = await conn.query(
          `SELECT TABLE_NAME t, COLUMN_NAME c, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc
           FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL`, [database]);
        for (const r of fks) if (tables[r.t]) tables[r.t].fk.push({ col: r.c, refTable: r.rt, refCol: r.rc });
      } finally { await conn.end(); }
    } else if (engine === "oracle") {
      const conn = await oracleConnect({ host, port, user, password, serviceName });
      try {
        const colRes = await conn.execute(
          `SELECT table_name t, column_name c, data_type ty, data_length dl, data_precision dp, data_scale ds, nullable n
           FROM user_tab_columns WHERE table_name IN (SELECT table_name FROM user_tables) ORDER BY table_name, column_id`);
        for (const r of colRes.rows) {
          if (filter.length && !filter.some((f) => f.toUpperCase() === r.T)) continue;
          const type = r.DP ? `${r.TY}(${r.DP}${r.DS ? "," + r.DS : ""})` : /CHAR/.test(r.TY) ? `${r.TY}(${r.DL})` : r.TY;
          ensure(r.T).columns.push({ name: r.C, type, nullable: r.N === "Y" });
        }
        const conRes = await conn.execute(
          `SELECT c.constraint_type ct, c.table_name t, cc.column_name col, rc.table_name rt, rcc.column_name rcol
           FROM user_constraints c
           JOIN user_cons_columns cc ON cc.constraint_name = c.constraint_name
           LEFT JOIN user_constraints rc ON rc.constraint_name = c.r_constraint_name
           LEFT JOIN user_cons_columns rcc ON rcc.constraint_name = rc.constraint_name AND rcc.position = cc.position
           WHERE c.constraint_type IN ('P','R')`);
        for (const r of conRes.rows) {
          if (!tables[r.T]) continue;
          if (r.CT === "P") tables[r.T].pk.push(r.COL);
          else tables[r.T].fk.push({ col: r.COL, refTable: r.RT, refCol: r.RCOL });
        }
      } finally { await conn.close(); }
    } else {
      return res.status(400).json({ error: "Engine tidak dikenali." });
    }

    const names = Object.keys(tables);
    if (names.length === 0) return res.status(404).json({ error: "Tidak ada tabel ditemukan (cek nama database/schema atau filter tabel)." });
    if (names.length > SQL_SCHEMA_MAX_TABLES)
      return res.status(413).json({ error: `Tabel terlalu banyak (${names.length}). Isi filter tabel (maks ${SQL_SCHEMA_MAX_TABLES}) agar schema tidak terlalu besar.` });
    res.json({ tableCount: names.length, tables: names, schemaText: schemaToText(tables) });
  } catch (err) {
    res.status(500).json({ error: "Gagal membaca schema: " + err.message });
  }
});

module.exports = { router, SQL_SCHEMA_MAX_TABLES, schemaToText };
