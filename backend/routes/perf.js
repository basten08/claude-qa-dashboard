const { createRouter } = require("../lib/asyncRouter");
const axios = require("axios");
const https = require("https");
const { isValidDateString } = require("../lib/common.js");
const { REPORT_CONFIG, checkDataExists, executeRemoteScript, getBusinessDatePlus1 } = require("./reportGen");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── PERFORMANCE TEST ────────────────────────────────────────
// ══════════════════════════════════════════════════════════

function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeTimings(timings) {
  if (timings.length === 0) return { count: 0, avg: 0, min: 0, max: 0, p95: 0 };
  const sum = timings.reduce((a, b) => a + b, 0);
  return {
    count: timings.length,
    avg: Math.round(sum / timings.length),
    min: Math.min(...timings),
    max: Math.max(...timings),
    p95: percentile(timings, 95),
  };
}

// Endpoint: load/performance test untuk endpoint API apapun (mirip API Test Runner,
// tapi fokus ke metrik latency/throughput, bukan pass/fail assertion)
router.post("/api/perf/api", async (req, res) => {
  const { baseUrl, path, method, body, concurrency, totalRequests } = req.body;

  if (!baseUrl || !baseUrl.trim()) return res.status(400).json({ error: "Base URL tidak boleh kosong." });
  if (!path || !path.trim()) return res.status(400).json({ error: "Endpoint path tidak boleh kosong." });

  const total = Math.max(1, Math.min(parseInt(totalRequests, 10) || 10, 500));
  const conc = Math.max(1, Math.min(parseInt(concurrency, 10) || 1, 50));
  const httpMethod = (method || "GET").toUpperCase();

  const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  const fullUrl = cleanBaseUrl + (path.startsWith("/") ? path : "/" + path);

  let bodyObj = null;
  if (typeof body === "string" && body.trim()) {
    try { bodyObj = JSON.parse(body); } catch { bodyObj = null; }
  } else if (body && typeof body === "object") {
    bodyObj = body;
  }

  const results = [];
  const runOne = async () => {
    const start = Date.now();
    try {
      const axiosConfig = {
        method: httpMethod, url: fullUrl, timeout: 30000, validateStatus: () => true,
        headers: { "Content-Type": "application/json" },
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      };
      if (bodyObj && ["POST", "PUT", "PATCH"].includes(httpMethod)) axiosConfig.data = bodyObj;
      const response = await axios(axiosConfig);
      results.push({ time: Date.now() - start, status: response.status, success: response.status < 400 });
    } catch (err) {
      results.push({ time: Date.now() - start, status: err.response?.status || null, success: false, error: err.message });
    }
  };

  const overallStart = Date.now();
  let launched = 0, inFlight = 0;
  await new Promise((resolve) => {
    const launchNext = () => {
      if (launched >= total) { if (inFlight === 0) resolve(); return; }
      while (inFlight < conc && launched < total) {
        launched++; inFlight++;
        runOne().finally(() => { inFlight--; launchNext(); });
      }
    };
    launchNext();
  });
  const overallDurationMs = Date.now() - overallStart;

  const timings = results.map((r) => r.time);
  const successCount = results.filter((r) => r.success).length;
  const failCount = results.length - successCount;

  res.json({
    url: fullUrl,
    method: httpMethod,
    totalRequests: total,
    concurrency: conc,
    overallDurationMs,
    successCount,
    failCount,
    requestsPerSecond: overallDurationMs > 0 ? Math.round((results.length / overallDurationMs) * 1000 * 100) / 100 : 0,
    latency: summarizeTimings(timings),
    results: results.slice(0, 50),
  });
});

// Endpoint: performance test untuk aplikasi Report ATMC — ulangi alur cek DB +
// eksekusi SSH beberapa kali dan ukur waktu tiap fase. Dibatasi max 5 iterasi
// karena tiap iterasi benar-benar mengeksekusi script report di server produksi.
router.post("/api/perf/report-gen", async (req, res) => {
  const { reportType, businessDate, refNumber, registrationNumber, scriptFile, iterations } = req.body;
  const config = REPORT_CONFIG[reportType];

  if (!config) return res.status(400).json({ error: "Report type tidak dikenali: " + reportType });
  if (!businessDate && !refNumber && !registrationNumber)
    return res.status(400).json({ error: "Isi minimal satu filter: Business Date, Ref Number, atau Registration Number." });
  if (businessDate && !isValidDateString(businessDate))
    return res.status(400).json({ error: "Format Business Date tidak valid. Gunakan YYYY-MM-DD." });
  if (!config.script && !config.needsScriptSelection)
    return res.status(400).json({ error: "Generate Report belum dikonfigurasi untuk report type ini." });
  if ((config.dateMode === "h1" || config.dateMode === "h0") && !businessDate)
    return res.status(400).json({ error: "Business Date wajib diisi untuk report type ini." });

  if (!process.env.MYSQL_HOST) return res.status(500).json({ error: "MySQL belum dikonfigurasi di .env" });
  if (!process.env.SSH_HOST) return res.status(500).json({ error: "SSH belum dikonfigurasi di .env" });

  let scriptName = config.script;
  if (config.needsScriptSelection) {
    if (!scriptFile) return res.status(400).json({ error: "Pilih script yang ingin dieksekusi terlebih dahulu." });
    if (!/^[\w.-]+\.sh$/.test(scriptFile)) return res.status(400).json({ error: "Nama script tidak valid." });
    scriptName = scriptFile;
  }

  const iter = Math.max(1, Math.min(parseInt(iterations, 10) || 1, 5));
  let scriptArg = "";
  if (config.dateMode === "h1") scriptArg = getBusinessDatePlus1(businessDate);
  else if (config.dateMode === "h0") scriptArg = businessDate;

  const scriptPath = `/var/himbara/atmc/bin_atmc/${reportType}/${scriptName}`;
  const runs = [];

  for (let i = 0; i < iter; i++) {
    let dbCheckTimeMs = 0, dbFound = null, dbError = null;
    if (config.checkTables && config.checkTables.length > 0) {
      const dbStart = Date.now();
      try {
        const dbResult = await checkDataExists(reportType, businessDate, refNumber, registrationNumber);
        dbFound = dbResult.found;
      } catch (err) {
        dbError = err.message;
      }
      dbCheckTimeMs = Date.now() - dbStart;
    }

    const sshStart = Date.now();
    let sshExitCode = null, sshError = null;
    try {
      const sshResult = await executeRemoteScript(scriptPath, scriptArg);
      sshExitCode = sshResult.exitCode;
    } catch (err) {
      sshError = err.message;
    }
    const sshExecTimeMs = Date.now() - sshStart;

    runs.push({
      iteration: i + 1,
      dbCheckTimeMs, dbFound, dbError,
      sshExecTimeMs, sshExitCode, sshError,
      totalTimeMs: dbCheckTimeMs + sshExecTimeMs,
    });
  }

  const dbTimings = runs.filter((r) => r.dbCheckTimeMs > 0).map((r) => r.dbCheckTimeMs);
  const sshTimings = runs.map((r) => r.sshExecTimeMs);
  const totalTimings = runs.map((r) => r.totalTimeMs);

  res.json({
    reportType,
    scriptPath,
    scriptArg,
    iterations: iter,
    runs,
    summary: {
      dbCheck: summarizeTimings(dbTimings),
      sshExecute: summarizeTimings(sshTimings),
      total: summarizeTimings(totalTimings),
    },
  });
});

module.exports = { router, percentile, summarizeTimings };
