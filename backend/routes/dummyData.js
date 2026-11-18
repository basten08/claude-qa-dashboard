const { createRouter } = require("../lib/asyncRouter");
const { isValidIdentifier, mysqlConnect, oracleConnect } = require("../lib/db");
const { classifyColumnType, parseLooseDate, getSampleRows, generateDummyRows, generateRowsFromRequirement } = require("../lib/dummyGenerator");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── DUMMY DATA GENERATOR ────────────────────────────────────
// ══════════════════════════════════════════════════════════
// Koneksi database (MySQL/Oracle) dikonfigurasi lewat parameter dari
// frontend setiap request — tidak ada kredensial yang disimpan di server.
// Alur: test connection -> list tables (opsional) -> preview (introspect
// schema + generate dummy rows di memory, TIDAK ditulis ke DB) -> insert
// (baris yang sudah di-preview & dikonfirmasi user baru benar-benar di-INSERT).

async function getTableSchema(engine, connParams, table) {
  if (engine === "mysql") {
    const conn = await mysqlConnect(connParams);
    try {
      const [rows] = await conn.query(
        `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, EXTRA
         FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
        [connParams.database, table]
      );
      return rows.map((r) => ({
        name: r.COLUMN_NAME, dataType: r.DATA_TYPE, columnType: r.COLUMN_TYPE, nullable: r.IS_NULLABLE === "YES",
        maxLength: r.CHARACTER_MAXIMUM_LENGTH, precision: r.NUMERIC_PRECISION, scale: r.NUMERIC_SCALE,
        isIdentity: (r.EXTRA || "").includes("auto_increment"),
      }));
    } finally {
      await conn.end();
    }
  }
  if (engine === "oracle") {
    const conn = await oracleConnect(connParams);
    try {
      const result = await conn.execute(
        `SELECT column_name, data_type, nullable, data_length, data_precision, data_scale
         FROM user_tab_columns WHERE table_name = :table ORDER BY column_id`,
        { table: table.toUpperCase() }
      );
      let identityCols = [];
      try {
        const idResult = await conn.execute(
          `SELECT column_name FROM user_tab_identity_cols WHERE table_name = :table`,
          { table: table.toUpperCase() }
        );
        identityCols = idResult.rows.map((r) => r.COLUMN_NAME);
      } catch (e) { /* view identity cols mungkin tidak ada / bukan Oracle 12c+ */ }

      return result.rows.map((r) => ({
        name: r.COLUMN_NAME, dataType: r.DATA_TYPE, nullable: r.NULLABLE === "Y",
        maxLength: r.DATA_LENGTH, precision: r.DATA_PRECISION, scale: r.DATA_SCALE,
        isIdentity: identityCols.includes(r.COLUMN_NAME),
      }));
    } finally {
      await conn.close();
    }
  }
  throw new Error("Engine tidak dikenali: " + engine);
}

// Endpoint: test koneksi database sebelum dipakai
router.post("/api/dummy-data/test-connection", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName } = req.body;
  try {
    if (engine === "mysql") {
      const conn = await mysqlConnect({ host, port, user, password, database });
      await conn.end();
    } else if (engine === "oracle") {
      const conn = await oracleConnect({ host, port, user, password, serviceName });
      await conn.close();
    } else {
      return res.status(400).json({ error: "Engine tidak dikenali." });
    }
    res.json({ success: true, message: "Koneksi berhasil." });
  } catch (err) {
    res.status(500).json({ success: false, error: "Koneksi gagal: " + err.message });
  }
});

// Endpoint: list tabel yang ada di database target (opsional, biar tidak salah ketik nama tabel)
router.post("/api/dummy-data/list-tables", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName } = req.body;
  try {
    let tables;
    if (engine === "mysql") {
      const conn = await mysqlConnect({ host, port, user, password, database });
      try {
        const [rows] = await conn.query("SHOW TABLES");
        tables = rows.map((r) => Object.values(r)[0]);
      } finally {
        await conn.end();
      }
    } else if (engine === "oracle") {
      const conn = await oracleConnect({ host, port, user, password, serviceName });
      try {
        const result = await conn.execute("SELECT table_name FROM user_tables ORDER BY table_name");
        tables = result.rows.map((r) => r.TABLE_NAME);
      } finally {
        await conn.close();
      }
    } else {
      return res.status(400).json({ error: "Engine tidak dikenali." });
    }
    res.json({ tables });
  } catch (err) {
    res.status(500).json({ error: "Gagal mengambil daftar tabel: " + err.message });
  }
});

// Endpoint: introspect schema tabel target + generate dummy rows DI MEMORY SAJA
// (belum ditulis ke database — cuma buat preview/review sebelum insert)
router.post("/api/dummy-data/preview", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName, table, rowCount } = req.body;
  const requirement = typeof req.body.requirement === "string" ? req.body.requirement.trim().slice(0, 2000) : "";
  if (!table || !isValidIdentifier(table)) return res.status(400).json({ error: "Nama tabel tidak valid." });

  const count = Math.max(1, Math.min(parseInt(rowCount, 10) || 5, 100));
  const connParams = { host, port, user, password, database, serviceName };
  try {
    const columns = await getTableSchema(engine, connParams, table);
    if (columns.length === 0) throw new Error("Tabel tidak ditemukan atau tidak punya kolom.");

    let referencePools = {};
    let referencedFromExisting = false;
    let sampleRows = [];
    try {
      sampleRows = await getSampleRows(engine, connParams, table, 50);
      columns.forEach((col) => {
        const values = sampleRows.map((r) => r[col.name]).filter((v) => v !== null && v !== undefined);
        referencePools[col.name] = values;
        if (values.length > 0) referencedFromExisting = true;
      });
    } catch (sampleErr) {
      console.error("Gagal ambil sample data referensi, fallback ke heuristik:", sampleErr.message);
      referencePools = {};
    }

    const rows = requirement
      ? await generateRowsFromRequirement(columns, count, requirement, sampleRows, referencePools)
      : generateDummyRows(columns, count, referencePools);
    res.json({ table, columns, rows, referencedFromExisting, usedRequirement: !!requirement });
  } catch (err) {
    res.status(500).json({ error: "Gagal ambil schema / generate preview: " + err.message });
  }
});

// Endpoint: insert baris yang SUDAH di-preview & dikonfirmasi user ke database
router.post("/api/dummy-data/insert", async (req, res) => {
  const { engine, host, port, user, password, database, serviceName, table, rows } = req.body;
  // atomic (default true): kalau ada baris yang gagal, SEMUA di-rollback. Kirim atomic:false untuk perilaku "insert sebisanya".
  const atomic = req.body.atomic !== false;
  if (!table || !isValidIdentifier(table)) return res.status(400).json({ error: "Nama tabel tidak valid." });
  if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: "Tidak ada data untuk di-insert." });
  if (rows.length > 100) return res.status(400).json({ error: "Maksimal 100 baris per insert." });
  if (rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))) return res.status(400).json({ error: "Format baris tidak valid." });

  const connParams = { host, port, user, password, database, serviceName };
  try {
    // Daftar kolom diambil ulang dari schema database — BUKAN dari request client — supaya
    // nama kolom tidak bisa disusupi (SQL injection) dan selalu cocok dengan tabel sebenarnya.
    const schema = await getTableSchema(engine, connParams, table);
    const insertCols = schema.filter((c) => !c.isIdentity);
    if (insertCols.length === 0) return res.status(400).json({ error: "Tabel tidak ditemukan atau tidak punya kolom yang bisa diisi." });
    const colNames = insertCols.map((c) => c.name);
    const dateCols = new Set(insertCols.filter((c) => classifyColumnType(c.dataType) === "date").map((c) => c.name));

    // Data preview lewat JSON -> tanggal jadi string ISO, konversi balik ke Date sebelum di-bind
    const toParams = (row) => colNames.map((n) => {
      const v = Object.prototype.hasOwnProperty.call(row, n) ? row[n] : null;
      if (v === null || v === undefined || v === "") return null;
      if (dateCols.has(n)) { const d = parseLooseDate(v); return d; }
      return v;
    });

    const runInserts = async (execOne) => {
      let inserted = 0;
      const errors = [];
      for (let i = 0; i < rows.length; i++) {
        try {
          await execOne(toParams(rows[i]));
          inserted++;
        } catch (err) {
          errors.push(`Baris ${i + 1}: ${err.message}`);
          if (atomic) break; // sudah pasti di-rollback, tidak perlu lanjut
        }
      }
      return { inserted, errors };
    };
    const summarize = ({ inserted, errors }) => {
      const rolledBack = atomic && errors.length > 0;
      return { inserted: rolledBack ? 0 : inserted, failed: rolledBack ? rows.length : errors.length, errors: errors.slice(0, 10), rolledBack };
    };

    let result;
    if (engine === "mysql") {
      const conn = await mysqlConnect({ host, port, user, password, database });
      try {
        const query = `INSERT INTO \`${table}\` (${colNames.map((n) => "`" + n.replace(/`/g, "``") + "`").join(",")}) VALUES (${colNames.map(() => "?").join(",")})`;
        await conn.beginTransaction();
        const outcome = await runInserts((params) => conn.execute(query, params));
        if (atomic && outcome.errors.length > 0) await conn.rollback(); else await conn.commit();
        result = summarize(outcome);
      } finally {
        await conn.end();
      }
    } else if (engine === "oracle") {
      const conn = await oracleConnect({ host, port, user, password, serviceName });
      try {
        const query = `INSERT INTO ${table} (${colNames.map((n) => '"' + n.replace(/"/g, '""') + '"').join(",")}) VALUES (${colNames.map((_, i) => ":" + (i + 1)).join(",")})`;
        const outcome = await runInserts((params) => conn.execute(query, params));
        if (atomic && outcome.errors.length > 0) await conn.rollback(); else await conn.commit();
        result = summarize(outcome);
      } finally {
        await conn.close();
      }
    } else {
      return res.status(400).json({ error: "Engine tidak dikenali." });
    }
    res.json({ success: true, table, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: "Gagal insert: " + err.message });
  }
});

module.exports = { router, getTableSchema };
