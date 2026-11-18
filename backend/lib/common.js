const multer = require("multer");

const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-4-6";

// Upload file ke memori (maks 10 MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// Validasi format tanggal YYYY-MM-DD (dan benar-benar tanggal yang ada). Wajib dipakai sebelum
// nilai tanggal masuk ke perintah SSH / parameter script.
function isValidDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

module.exports = { CLAUDE_MODEL, upload, isValidDateString };
