const { createRouter } = require("../lib/asyncRouter");
const mammoth = require("mammoth");
const PDFParser = require("pdf2json");
const XLSX = require("xlsx");
const { upload } = require("../lib/common.js");

const router = createRouter();

function safeDecode(str) {
  if (!str) return "";
  try { return decodeURIComponent(str); } catch (e) { return str; }
}

function formatExcelData(headers, rows) {
  let output = `Test Scenario Data (${rows.length} test cases):\n\n`;
  rows.forEach((row, idx) => {
    output += `--- Test Case ${idx + 1} ---\n`;
    headers.forEach((header, colIdx) => {
      const value = row[colIdx];
      if (value !== undefined && value !== null && value !== "") {
        let displayValue = value;
        if (value instanceof Date) displayValue = value.toISOString().split("T")[0];
        output += `${header}: ${displayValue}\n`;
      }
    });
    output += "\n";
  });
  return output;
}

// ── File upload: PDF, DOCX, TXT, XLSX ─────────────────────
router.post("/api/upload", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Tidak ada file." });
  const { originalname, buffer } = req.file;
  const ext = originalname.split(".").pop().toLowerCase();

  try {
    let text = "";

    if (ext === "pdf") {
      text = await new Promise((resolve, reject) => {
        const pdfParser = new PDFParser(null, 1);
        pdfParser.on("pdfParser_dataReady", (pdfData) => {
          try {
            const pages = pdfData.Pages || [];
            const allText = pages.map((page) =>
              (page.Texts || []).map((t) => safeDecode(t.R?.[0]?.T || "")).join(" ")
            ).join("\n");
            resolve(allText);
          } catch (e) { reject(e); }
        });
        pdfParser.on("pdfParser_dataError", (err) => reject(new Error(err.parserError || "PDF parse error")));
        pdfParser.parseBuffer(buffer);
      });
    } else if (ext === "docx") {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
    } else if (ext === "txt") {
      text = buffer.toString("utf-8");
    } else if (ext === "xlsx" || ext === "xls") {
      const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
      if (jsonData.length < 2) return res.status(400).json({ error: "File Excel kosong atau tidak ada data." });
      const headers = jsonData[0];
      const rows = jsonData.slice(1).filter((row) => row.some((cell) => cell !== ""));
      text = formatExcelData(headers, rows);
    } else {
      return res.status(400).json({ error: `Format tidak didukung: ${ext}. Gunakan PDF, DOCX, TXT, atau XLSX.` });
    }

    const cleaned = text.trim();
    if (!cleaned) return res.status(400).json({ error: "File kosong atau tidak bisa dibaca." });
    const maxLength = (ext === "xlsx" || ext === "xls") ? 15000 : 8000;

    res.json({
      filename: originalname,
      wordCount: cleaned.split(/\s+/).length,
      charCount: cleaned.length,
      text: cleaned.slice(0, maxLength),
    });
  } catch (err) {
    console.error("Upload error:", err.message);
    res.status(500).json({ error: "Gagal membaca file: " + err.message });
  }
});

module.exports = { router, safeDecode, formatExcelData };
