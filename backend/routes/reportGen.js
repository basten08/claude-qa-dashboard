const { createRouter } = require("../lib/asyncRouter");
const mysql = require("mysql2/promise");
const { Client: SSHClient } = require("ssh2");
const { isValidDateString } = require("../lib/common.js");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── REPORT GENERATOR AUTOMATION ────────────────────────────
// ══════════════════════════════════════════════════════════
//
// Alur: input business_date/ref_number/registration_number -> cek
// MySQL (tabel per reportType) -> jika ditemukan, SSH ke server &
// eksekusi script report dengan parameter (per reportType).
//
// checkTables       : tabel yang dicek untuk "Cek Data di Database" (OR antar tabel)
// checkDateColumn   : nama kolom tanggal yang dipakai di WHERE (default "dt_server")
// checkOnlyDate     : true kalau tabel ini HANYA difilter pakai businessDate (ref_number/registration_number diabaikan)
// script            : nama file .sh tetap untuk digenerate (kalau folder punya banyak script, pakai needsScriptSelection)
// needsScriptSelection : true kalau user harus pilih dulu script mana yang mau dieksekusi (folder tidak punya nama script tetap)
// dateMode          : "h1" = parameter script = business_date + 1 hari; "h0" = parameter script = business_date apa adanya; "server" = tanpa parameter (script pakai tanggal server sendiri)
// dateParamName     : nama field bisnis yang direpresentasikan oleh businessDate untuk script ini (default "business date"), cuma buat label di step "Persiapan Parameter"
// claimSearch       : true kalau tabel yang dicek adalah CLAIM (didukung filter registration_number)
const REPORT_CONFIG = {
  ATMCTarikTunai:           { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI"], script: "Start.sh", dateMode: "h1" },
  NewACMEJH0:               { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI", "BNI_TARIK_TUNAI", "BNI_NON_TUNAI", "MDR_TARIK_TUNAI", "MDR_NON_TUNAI", "BTN_TARIK_TUNAI", "BTN_NON_TUNAI"], needsScriptSelection: true, dateMode: "h0" },
  NewACMEJFullDay:          { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI", "BNI_TARIK_TUNAI", "BNI_NON_TUNAI", "MDR_TARIK_TUNAI", "MDR_NON_TUNAI", "BTN_TARIK_TUNAI", "BTN_NON_TUNAI"], script: "Start.sh", dateMode: "h1" },
  ATMCFeeCashHandlingV2:    { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI", "BNI_TARIK_TUNAI", "BNI_NON_TUNAI", "MDR_TARIK_TUNAI", "MDR_NON_TUNAI", "BTN_TARIK_TUNAI", "BTN_NON_TUNAI"], script: "Start.sh", dateMode: "h1" },
  ATMCBOSettlementDetail:   { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI", "BNI_TARIK_TUNAI", "BNI_NON_TUNAI", "MDR_TARIK_TUNAI", "MDR_NON_TUNAI", "BTN_TARIK_TUNAI", "BTN_NON_TUNAI"], script: "Start.sh", dateMode: "h1" },
  ATMCReport83G:            { checkTables: ["BRI_TARIK_TUNAI", "BRI_NON_TUNAI", "BNI_TARIK_TUNAI", "BNI_NON_TUNAI", "MDR_TARIK_TUNAI", "MDR_NON_TUNAI", "BTN_TARIK_TUNAI", "BTN_NON_TUNAI"], script: "start.sh", dateMode: "h1" },
  ATMCInvoiceDetail:        { checkTables: ["TRX_DATA_CONS_ENC"], checkDateColumn: "business_date", needsScriptSelection: true, dateMode: "h1" },
  ATMCInvoiceHelper:        { checkTables: ["TRX_DATA_CONS_ENC"], checkDateColumn: "business_date", needsScriptSelection: true, dateMode: "h1" },
  ATMCInvoiceReport:        { checkTables: ["FEE_INVOICE_DAILY_SUMMARY"], checkDateColumn: "settlement_date", checkOnlyDate: true, needsScriptSelection: true, dateMode: "h1", dateParamName: "settlement_date" },
  ATMCSettlementDispute:    { checkTables: ["CLAIM"], claimSearch: true, script: "start.sh", dateMode: "server" },
  ATMCRawDispute:           { checkTables: ["CLAIM"], claimSearch: true, script: "Start.sh", dateMode: "server" },
  ClaimClearingAtmc:        { checkTables: ["CLAIM"], claimSearch: true, script: "start.sh", dateMode: "server" },
  ATMCRepayReport:          { needsScriptSelection: true, dateMode: "h1" },
  ATMCFileProcessor:        {},
};

// Endpoint: metadata report config untuk frontend (tabel/script belum tentu diexpose semua,
// tapi ini tool internal QA jadi aman)
router.get("/api/report-gen/meta", (req, res) => {
  const meta = {};
  for (const [type, cfg] of Object.entries(REPORT_CONFIG)) {
    meta[type] = {
      hasCheck: !!(cfg.checkTables && cfg.checkTables.length),
      hasGenerate: !!(cfg.script || cfg.needsScriptSelection),
      needsScriptSelection: !!cfg.needsScriptSelection,
      claimSearch: !!cfg.claimSearch,
      checkOnlyDate: !!cfg.checkOnlyDate,
      checkDateColumn: cfg.checkDateColumn || null,
      dateMode: cfg.dateMode || null,
    };
  }
  res.json(meta);
});

// Helper: koneksi ke MySQL dan cek apakah data ada di salah satu tabel reportType
async function checkDataExists(reportType, businessDate, refNumber, registrationNumber) {
  const config = REPORT_CONFIG[reportType];
  if (!config || !config.checkTables || config.checkTables.length === 0) {
    const err = new Error("Query database belum dikonfigurasi untuk report type ini.");
    err.notConfigured = true;
    throw err;
  }

  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST,
    port: process.env.MYSQL_PORT || 3306,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    connectTimeout: 10000,
  });

  try {
    const matched = [];
    const warnings = [];
    const dateColumn = config.checkDateColumn || "dt_server";
    for (const table of config.checkTables) {
      const conditions = [];
      const params = [];
      if (businessDate) { conditions.push(`DATE(${dateColumn}) = ?`); params.push(businessDate); }
      if (!config.checkOnlyDate) {
        if (refNumber) { conditions.push("ref_number = ?"); params.push(refNumber); }
        if (config.claimSearch && registrationNumber) { conditions.push("registration_number = ?"); params.push(registrationNumber); }
      }

      const whereClause = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
      // table berasal dari whitelist REPORT_CONFIG (bukan input user) -> aman diinterpolasi langsung
      const query = `SELECT * FROM ${table} ${whereClause} LIMIT 100`;
      try {
        const [rows] = await connection.execute(query, params);
        if (rows.length > 0) matched.push({ table, rows });
      } catch (err) {
        console.error(`Cek tabel ${table} gagal:`, err.message);
        warnings.push(`${table}: ${err.message}`);
      }
    }

    // Kalau SEMUA tabel error (kolom salah, DB bermasalah) jangan dilaporkan sebagai "data tidak ditemukan".
    if (warnings.length === config.checkTables.length)
      throw new Error("Semua query cek tabel gagal — " + warnings[0]);

    const count = matched.reduce((sum, m) => sum + m.rows.length, 0);
    return {
      warnings,
      found: count > 0,
      count,
      sample: matched[0]?.rows.slice(0, 5) || [],
      matchedTables: matched.map((m) => m.table),
    };
  } finally {
    await connection.end();
  }
}

// Helper: jalankan command apapun via SSH
const SSH_EXEC_TIMEOUT_MS = parseInt(process.env.SSH_EXEC_TIMEOUT_MS, 10) || 120000;
const SSH_OUTPUT_CAP = 200 * 1024; // batasi stdout/stderr yang ditampung di memori

function runSSHCommand(command) {
  return new Promise((resolve, reject) => {
    const conn = new SSHClient();
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.end();
      fn(value);
    };
    // Catatan: saat timeout, koneksi diputus tapi proses di server remote bisa saja tetap berjalan sampai selesai.
    const timer = setTimeout(
      () => finish(reject, new Error(`Eksekusi SSH melebihi batas waktu ${Math.round(SSH_EXEC_TIMEOUT_MS / 1000)} detik (script di server mungkin masih berjalan).`)),
      SSH_EXEC_TIMEOUT_MS
    );
    const append = (current, data) => (current.length < SSH_OUTPUT_CAP ? current + data.toString() : current);

    conn.on("ready", () => {
      conn.exec(command, (err, stream) => {
        if (err) return finish(reject, err);
        stream
          .on("close", (code, signal) => finish(resolve, { exitCode: code, signal, stdout, stderr }))
          .on("data", (data) => { stdout = append(stdout, data); })
          .stderr.on("data", (data) => { stderr = append(stderr, data); });
      });
    });

    conn.on("error", (err) => finish(reject, err));

    conn.connect({
      host: process.env.SSH_HOST,
      port: process.env.SSH_PORT || 22,
      username: process.env.SSH_USER,
      password: process.env.SSH_PASSWORD,
      readyTimeout: 15000,
    });
  });
}

// Helper: SSH ke server dan eksekusi script report (dengan/tanpa argumen tanggal)
function executeRemoteScript(scriptPath, scriptArg) {
  const command = scriptArg ? `${scriptPath} ${scriptArg}` : scriptPath;
  return runSSHCommand(command);
}

// Helper: hitung business_date H+1 dari tanggal input
function getBusinessDatePlus1(dateStr) {
  const date = new Date(dateStr);
  date.setDate(date.getDate() + 1);
  return date.toISOString().split("T")[0];
}

// Endpoint: list file .sh di folder report yang tidak punya nama script tetap
// (ATMCInvoiceHelper, ATMCInvoiceReport, ATMCInvoiceSummary, ATMCRepayReport)
router.post("/api/report-gen/list-scripts", async (req, res) => {
  const { reportType } = req.body;
  const config = REPORT_CONFIG[reportType];

  if (!config || !config.needsScriptSelection)
    return res.status(400).json({ error: "Report type ini tidak butuh pemilihan script." });
  if (!process.env.SSH_HOST)
    return res.status(500).json({ error: "SSH belum dikonfigurasi di .env (SSH_HOST, SSH_USER, SSH_PASSWORD)" });

  try {
    const folder = `/var/himbara/atmc/bin_atmc/${reportType}`;
    const result = await runSSHCommand(`ls -1 ${folder}/*.sh 2>/dev/null`);
    const files = result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((path) => path.split("/").pop());
    res.json({ files });
  } catch (err) {
    console.error("List scripts error:", err.message);
    res.status(500).json({ error: "Gagal mengambil daftar script: " + err.message });
  }
});

// Endpoint: cek data di DB (tanpa eksekusi, buat preview dulu)
router.post("/api/report-gen/check", async (req, res) => {
  const { businessDate, refNumber, registrationNumber, reportType } = req.body;
  const config = REPORT_CONFIG[reportType];

  if (!config)
    return res.status(400).json({ error: "Report type tidak dikenali: " + reportType });
  if (!businessDate && !refNumber && !registrationNumber)
    return res.status(400).json({ error: "Isi minimal satu filter: Business Date, Ref Number, atau Registration Number." });
  if (businessDate && !isValidDateString(businessDate))
    return res.status(400).json({ error: "Format Business Date tidak valid. Gunakan YYYY-MM-DD." });
  if (config.checkOnlyDate && !businessDate)
    return res.status(400).json({ error: `Business Date wajib diisi — report type ini hanya cek berdasarkan ${config.checkDateColumn}.` });

  if (!process.env.MYSQL_HOST)
    return res.status(500).json({ error: "MySQL belum dikonfigurasi di .env (MYSQL_HOST, MYSQL_USER, dst)." });

  try {
    const result = await checkDataExists(reportType, businessDate, refNumber, registrationNumber);
    const filterDesc = [
      businessDate ? "business_date: " + businessDate : "",
      refNumber ? "ref_number: " + refNumber : "",
      registrationNumber ? "registration_number: " + registrationNumber : "",
    ].filter(Boolean).join(", ");
    res.json({
      found: result.found,
      count: result.count,
      sample: result.sample,
      matchedTables: result.matchedTables,
      warnings: result.warnings,
      message: result.found
        ? `✓ Data ditemukan (${result.count} baris di tabel: ${result.matchedTables.join(", ")}) untuk ${filterDesc}`
        : `✗ Data tidak ditemukan untuk ${filterDesc}`,
    });
  } catch (err) {
    if (err.notConfigured) return res.status(400).json({ error: err.message });
    console.error("DB check error:", err.message);
    res.status(500).json({ error: "Gagal cek database: " + err.message });
  }
});

// Endpoint: full flow — cek DB, lalu kalau ada generate report via SSH
router.post("/api/report-gen/generate", async (req, res) => {
  const { businessDate, refNumber, registrationNumber, reportType, scriptFile } = req.body;
  const config = REPORT_CONFIG[reportType];

  if (!config)
    return res.status(400).json({ error: "Report type tidak dikenali: " + reportType });
  if (!businessDate && !refNumber && !registrationNumber)
    return res.status(400).json({ error: "Isi minimal satu filter: Business Date, Ref Number, atau Registration Number." });
  if (businessDate && !isValidDateString(businessDate))
    return res.status(400).json({ error: "Format Business Date tidak valid. Gunakan YYYY-MM-DD." });
  if (!config.script && !config.needsScriptSelection)
    return res.status(400).json({ error: "Generate Report belum dikonfigurasi untuk report type ini." });
  if (config.dateMode === "h1" && !businessDate)
    return res.status(400).json({ error: "Business Date wajib diisi untuk report type ini (parameter H+1)." });
  if (config.dateMode === "h0" && !businessDate)
    return res.status(400).json({ error: "Business Date wajib diisi untuk report type ini (parameter H0)." });

  if (!process.env.MYSQL_HOST)
    return res.status(500).json({ error: "MySQL belum dikonfigurasi di .env" });
  if (!process.env.SSH_HOST)
    return res.status(500).json({ error: "SSH belum dikonfigurasi di .env (SSH_HOST, SSH_USER, SSH_PASSWORD)" });

  let scriptName = config.script;
  if (config.needsScriptSelection) {
    if (!scriptFile) return res.status(400).json({ error: "Pilih script yang ingin dieksekusi terlebih dahulu." });
    if (!/^[\w.-]+\.sh$/.test(scriptFile)) return res.status(400).json({ error: "Nama script tidak valid." });
    scriptName = scriptFile;
  }

  const filterDesc = [
    businessDate ? "business_date: " + businessDate : "",
    refNumber ? "ref_number: " + refNumber : "",
    registrationNumber ? "registration_number: " + registrationNumber : "",
  ].filter(Boolean).join(", ");
  const steps = [];

  try {
    // Step 1: Cek DB (kalau reportType ini punya mapping tabel)
    steps.push({ step: "Cek Database", status: "running" });
    if (config.checkTables && config.checkTables.length > 0) {
      const dbResult = await checkDataExists(reportType, businessDate, refNumber, registrationNumber);
      steps[0].status = dbResult.found ? "success" : "failed";
      steps[0].detail = dbResult.found
        ? `Data ditemukan (${dbResult.count} baris di tabel: ${dbResult.matchedTables.join(", ")})`
        : "Data tidak ditemukan di database";

      if (!dbResult.found) {
        return res.json({
          success: false,
          steps,
          message: `Data tidak ditemukan untuk ${filterDesc}. Proses dihentikan.`,
        });
      }
    } else {
      steps[0].status = "success";
      steps[0].detail = "Query database belum dikonfigurasi untuk report type ini — cek dilewati.";
    }

    // Step 2: Tentukan parameter untuk script
    const dateParamName = config.dateParamName || "business date";
    let scriptArg = "";
    let paramDetail = "Tidak ada parameter (mengikuti tanggal server)";
    if (config.dateMode === "h1") {
      scriptArg = getBusinessDatePlus1(businessDate);
      paramDetail = `${scriptArg} (H+1 dari ${dateParamName} ${businessDate})`;
    } else if (config.dateMode === "h0") {
      scriptArg = businessDate;
      paramDetail = `${scriptArg} (H0 dari ${dateParamName} — tanggal input)`;
    }

    steps.push({
      step: "Persiapan Parameter",
      status: "success",
      detail: `Parameter untuk ${scriptName}: ${paramDetail}`,
    });

    // Step 3: SSH & eksekusi script
    steps.push({ step: "Generate Report (SSH Execute)", status: "running" });
    const scriptPath = `/var/himbara/atmc/bin_atmc/${reportType}/${scriptName}`;
    const sshResult = await executeRemoteScript(scriptPath, scriptArg);

    const sshSuccess = sshResult.exitCode === 0;
    steps[2].status = sshSuccess ? "success" : "failed";
    steps[2].detail = sshSuccess
      ? "Script berhasil dieksekusi (exit code 0)"
      : `Script gagal (exit code ${sshResult.exitCode})`;
    steps[2].stdout = sshResult.stdout;
    steps[2].stderr = sshResult.stderr;

    res.json({
      success: sshSuccess,
      steps,
      message: sshSuccess
        ? `✅ Report berhasil digenerate untuk ${filterDesc} (${scriptName}${scriptArg ? " " + scriptArg : ""})`
        : "❌ Gagal generate report. Cek detail error di step SSH Execute.",
    });
  } catch (err) {
    console.error("Report generation error:", err.message);
    const lastStep = steps[steps.length - 1];
    if (lastStep && lastStep.status === "running") {
      lastStep.status = "failed";
      lastStep.detail = err.message;
    }
    res.status(500).json({
      success: false,
      steps,
      error: "Proses gagal: " + err.message,
    });
  }
});

module.exports = { router, REPORT_CONFIG, checkDataExists, SSH_EXEC_TIMEOUT_MS, SSH_OUTPUT_CAP, runSSHCommand, executeRemoteScript, getBusinessDatePlus1 };
