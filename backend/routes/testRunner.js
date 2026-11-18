const { createRouter } = require("../lib/asyncRouter");
const axios = require("axios");
const https = require("https");
const XLSX = require("xlsx");
const { upload } = require("../lib/common.js");

const router = createRouter();

// ══════════════════════════════════════════════════════════
// ── API TEST RUNNER — Fitur baru untuk eksekusi test ──────
// ══════════════════════════════════════════════════════════

// Helper: parse Excel buffer/rows jadi array of test case objects
function parseTestCasesFromRows(headers, rows) {
  // Normalize header names (lowercase, no spaces) untuk matching fleksibel
  const normalizedHeaders = headers.map((h) => String(h).toLowerCase().trim());

  const findCol = (...keywords) => {
    for (const kw of keywords) {
      const idx = normalizedHeaders.findIndex((h) => h.includes(kw));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const idxTcId       = findCol("tc id", "test case id", "tcid");
  const idxEndpoint    = findCol("api endpoint", "endpoint");
  const idxScenario    = findCol("test scenario", "scenario");
  const idxHeader      = findCol("request header", "header");
  const idxBody        = findCol("request body", "body");
  const idxExpStatus   = findCol("expected http status", "expected status", "http status");
  const idxExpRespCode = findCol("expected responsecode", "responsecode");
  const idxExpStatCode = findCol("expected statuscode", "statuscode");
  const idxExpRespMsg  = findCol("expected responsemessage", "responsemessage");

  return rows.map((row, i) => {
    const rawEndpoint = String(row[idxEndpoint] || "").trim();
    // Parse method + path dari "POST /api/v1/xxx"
    const methodMatch = rawEndpoint.match(/^(GET|POST|PUT|DELETE|PATCH)\s+(.*)$/i);
    const method = methodMatch ? methodMatch[1].toUpperCase() : "POST";
    const path   = methodMatch ? methodMatch[2].trim() : rawEndpoint;

    // Parse request body (JSON string)
    let bodyObj = null;
    const rawBody = String(row[idxBody] || "").trim();
    if (rawBody) {
      try { bodyObj = JSON.parse(rawBody); } catch (e) { bodyObj = null; }
    }

    // Parse request header jadi object (skip yang butuh signature/token dinamis)
    const headerObj = {};
    const rawHeader = String(row[idxHeader] || "");
    rawHeader.split("\n").forEach((line) => {
      const [key, ...rest] = line.split(":");
      if (key && rest.length) {
        const val = rest.join(":").trim();
        // Skip header yang perlu value dinamis (placeholder <...>)
        if (!val.includes("<")) {
          headerObj[key.trim()] = val;
        }
      }
    });

    return {
      tcId: idxTcId !== -1 ? String(row[idxTcId] || `TC-${i + 1}`) : `TC-${i + 1}`,
      scenario: idxScenario !== -1 ? String(row[idxScenario] || "") : "",
      method,
      path,
      headers: headerObj,
      body: bodyObj,
      expected: {
        httpStatus: idxExpStatus !== -1 ? String(row[idxExpStatus] || "").trim() : "",
        responseCode: idxExpRespCode !== -1 ? String(row[idxExpRespCode] || "").trim() : "",
        statusCode: idxExpStatCode !== -1 ? String(row[idxExpStatCode] || "").trim() : "",
        responseMessage: idxExpRespMsg !== -1 ? String(row[idxExpRespMsg] || "").trim() : "",
      },
    };
  });
}

// Helper: bandingkan hasil aktual vs expected
function compareResult(actual, expected) {
  const notes = [];
  let pass = true;

  // Cek HTTP status (contoh expected: "200 OK" -> ambil angka 200)
  if (expected.httpStatus) {
    const expectedCode = parseInt(expected.httpStatus.match(/\d+/)?.[0] || "0", 10);
    if (expectedCode && actual.httpStatus !== expectedCode) {
      pass = false;
      notes.push(`HTTP Status: expected ${expectedCode}, got ${actual.httpStatus}`);
    }
  }

  // Cek responseCode di body (field umum: responseCode)
  if (expected.responseCode && actual.body) {
    const actualRespCode = actual.body.responseCode || actual.body.response_code;
    if (actualRespCode && String(actualRespCode) !== expected.responseCode) {
      pass = false;
      notes.push(`responseCode: expected ${expected.responseCode}, got ${actualRespCode}`);
    }
  }

  // Cek statusCode di body
  if (expected.statusCode && actual.body) {
    const actualStatCode = actual.body.statusCode || actual.body.status_code || actual.body.status;
    if (actualStatCode && String(actualStatCode) !== expected.statusCode) {
      pass = false;
      notes.push(`statusCode: expected ${expected.statusCode}, got ${actualStatCode}`);
    }
  }

  // Cek responseMessage di body
  if (expected.responseMessage && actual.body) {
    const actualMsg = actual.body.responseMessage || actual.body.response_message || actual.body.message;
    if (actualMsg && String(actualMsg).toLowerCase() !== expected.responseMessage.toLowerCase()) {
      pass = false;
      notes.push(`responseMessage: expected "${expected.responseMessage}", got "${actualMsg}"`);
    }
  }

  if (notes.length === 0 && pass) notes.push("Semua field expected sesuai dengan actual response.");

  return { pass, notes: notes.join(" | ") };
}

// Endpoint: eksekusi semua test case dari data yang di-parse frontend
router.post("/api/run-tests", async (req, res) => {
  const { baseUrl, testCases } = req.body;

  if (typeof baseUrl !== "string" || !baseUrl.trim())
    return res.status(400).json({ error: "Base URL tidak boleh kosong." });
  if (!testCases || !Array.isArray(testCases) || testCases.length === 0)
    return res.status(400).json({ error: "Tidak ada test case untuk dijalankan." });
  if (testCases.length > 200)
    return res.status(400).json({ error: `Maksimal 200 test case per run (diterima ${testCases.length}).` });
  const badIdx = testCases.findIndex((tc) => !tc || typeof tc.path !== "string" || typeof tc.method !== "string");
  if (badIdx !== -1)
    return res.status(400).json({ error: `Test case #${badIdx + 1} tidak valid: kolom path dan method wajib berupa teks.` });

  const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  const results = [];

  for (const tc of testCases) {
    const fullUrl = cleanBaseUrl + (tc.path.startsWith("/") ? tc.path : "/" + tc.path);
    const startTime = Date.now();

    try {
      const axiosConfig = {
        method: tc.method,
        url: fullUrl,
        headers: { "Content-Type": "application/json", ...tc.headers },
        timeout: 15000,
        validateStatus: () => true, // Jangan throw error untuk status non-2xx, kita mau lihat semua response
        // Bypass SSL certificate verification untuk environment SIT/internal
        // yang biasanya pakai self-signed certificate
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      };
      if (tc.body && ["POST", "PUT", "PATCH"].includes(tc.method)) {
        axiosConfig.data = tc.body;
      }

      const response = await axios(axiosConfig);
      const responseTime = Date.now() - startTime;

      const actual = {
        httpStatus: response.status,
        body: response.data,
      };

      const comparison = compareResult(actual, tc.expected);

      results.push({
        tcId: tc.tcId,
        scenario: tc.scenario,
        method: tc.method,
        url: fullUrl,
        actualHttpStatus: response.status,
        actualBody: response.data,
        responseTime,
        pass: comparison.pass,
        notes: comparison.notes,
        error: null,
      });
    } catch (err) {
      const responseTime = Date.now() - startTime;
      results.push({
        tcId: tc.tcId,
        scenario: tc.scenario,
        method: tc.method,
        url: fullUrl,
        actualHttpStatus: err.response?.status || null,
        actualBody: err.response?.data || null,
        responseTime,
        pass: false,
        notes: "Request gagal: " + err.message,
        error: err.message,
      });
    }
  }

  const summary = {
    total: results.length,
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
  };

  res.json({ summary, results });
});

// Endpoint: parse test case dari file upload (Excel) khusus untuk Test Runner
router.post("/api/parse-testcases", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Tidak ada file." });
  const { originalname, buffer } = req.file;
  const ext = originalname.split(".").pop().toLowerCase();

  if (ext !== "xlsx" && ext !== "xls")
    return res.status(400).json({ error: "Untuk Test Runner, gunakan file Excel (.xlsx/.xls)." });

  try {
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });

    if (jsonData.length < 2)
      return res.status(400).json({ error: "File Excel kosong atau tidak ada data." });

    const headers = jsonData[0];
    const rows = jsonData.slice(1).filter((row) => row.some((cell) => cell !== ""));
    const testCases = parseTestCasesFromRows(headers, rows);

    res.json({ filename: originalname, count: testCases.length, testCases });
  } catch (err) {
    res.status(500).json({ error: "Gagal parse Excel: " + err.message });
  }
});

// Endpoint: parse test case dari link Google Sheet (publish as CSV)
router.post("/api/parse-testcases-link", async (req, res) => {
  const { link } = req.body;
  if (typeof link !== "string" || !link.trim()) return res.status(400).json({ error: "Link tidak boleh kosong." });

  try {
    let csvUrl = link.trim();

    if (csvUrl.includes("sharepoint.com")) {
      return res.status(400).json({
        error: "Link SharePoint memerlukan autentikasi khusus. Untuk saat ini, gunakan Google Sheet (public) atau upload file Excel langsung.",
      });
    }

    // Hanya Google Sheets yang diizinkan (cegah SSRF ke alamat internal).
    let parsedUrl;
    try { parsedUrl = new URL(csvUrl); } catch { parsedUrl = null; }
    if (!parsedUrl || parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "docs.google.com")
      return res.status(400).json({ error: "Hanya link Google Sheets (https://docs.google.com/spreadsheets/...) yang didukung." });

    // Link "publish to web" (/d/e/...) dipakai apa adanya; link biasa dikonversi ke export CSV.
    const gsheetMatch = parsedUrl.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (!gsheetMatch)
      return res.status(400).json({ error: "Hanya link Google Sheets (https://docs.google.com/spreadsheets/...) yang didukung." });
    if (!parsedUrl.pathname.startsWith("/spreadsheets/d/e/")) {
      const gidMatch = csvUrl.match(/gid=([0-9]+)/);
      const gid = gidMatch ? gidMatch[1] : "0";
      csvUrl = `https://docs.google.com/spreadsheets/d/${gsheetMatch[1]}/export?format=csv&gid=${gid}`;
    }

    const response = await axios.get(csvUrl, { responseType: "text", timeout: 15000, maxRedirects: 3 });
    const csvText = response.data;

    // Parse CSV pakai XLSX (bisa baca CSV juga)
    const workbook = XLSX.read(csvText, { type: "string" });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });

    if (jsonData.length < 2)
      return res.status(400).json({ error: "Data kosong atau sheet tidak dapat diakses. Pastikan sheet sudah di-share sebagai 'Anyone with link can view'." });

    const headers = jsonData[0];
    const rows = jsonData.slice(1).filter((row) => row.some((cell) => cell !== ""));
    const testCases = parseTestCasesFromRows(headers, rows);

    res.json({ filename: "Google Sheet", count: testCases.length, testCases });
  } catch (err) {
    console.error("Link parse error:", err.message);
    res.status(500).json({
      error: "Gagal mengakses link. Pastikan link valid dan sheet sudah di-share publik. Detail: " + err.message,
    });
  }
});

module.exports = { router, parseTestCasesFromRows, compareResult };
