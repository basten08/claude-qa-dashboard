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

module.exports = { isValidIdentifier, mysqlConnect, oracleConnect };
