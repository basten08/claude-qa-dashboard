const mysql = require("mysql2/promise");
const oracledb = require("oracledb");

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

function isValidIdentifier(name) {
  return typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(name);
}

async function mysqlConnect({ host, port, user, password, database }) {
  return mysql.createConnection({ host, port: port || 3306, user, password, database, connectTimeout: 10000 });
}

async function oracleConnect({ host, port, user, password, serviceName }) {
  const connectString = `${host}:${port || 1521}/${serviceName}`;
  return oracledb.getConnection({ user, password, connectString });
}

// Terjemahkan error koneksi umum menjadi petunjuk yang bisa ditindaklanjuti tester.
function explainDbError(err, { host, port } = {}) {
  const code = err && (err.code || "");
  const msg = String((err && err.message) || err);
  const target = host ? `${host}:${port || ""}`.replace(/:$/, "") : "server database";
  if (code === "ETIMEDOUT" || /ETIMEDOUT|NJS-510|timed out/i.test(msg))
    return `${msg} — ${target} tidak terjangkau dari mesin backend (timeout jaringan). Pastikan terhubung ke VPN/jaringan kantor yang punya akses ke segmen server, lalu cek firewall untuk port tersebut.`;
  if (code === "ECONNREFUSED" || /ECONNREFUSED|NJS-503/i.test(msg))
    return `${msg} — host terjangkau tapi port ${port || ""} menolak koneksi. Cek port & apakah layanan database berjalan.`;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `${msg} — nama host tidak dikenali. Cek penulisan host.`;
  if (code === "ER_ACCESS_DENIED_ERROR" || /ORA-01017/.test(msg)) return `${msg} — user/password salah atau user tidak diizinkan dari IP mesin backend.`;
  if (code === "ER_BAD_DB_ERROR") return `${msg} — nama database tidak ditemukan.`;
  if (/ORA-12514|NJS-518/.test(msg)) return `${msg} — Service Name tidak dikenali listener Oracle.`;
  return msg;
}

module.exports = { isValidIdentifier, mysqlConnect, oracleConnect, explainDbError };
