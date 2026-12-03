require("dotenv").config(); // harus paling awal: modul lain membaca process.env saat di-load

const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors({ origin: "http://localhost:5173" }));
app.use(express.json({ limit: "10mb" }));

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.use(require("./routes/claude").router);
app.use(require("./routes/jira").router);
app.use(require("./routes/upload").router);
app.use(require("./routes/testRunner").router);
app.use(require("./routes/reportGen").router);
app.use(require("./routes/perf").router);
app.use(require("./routes/dummyData").router);
app.use(require("./routes/sqlGen").router);
app.use(require("./routes/dbAnalyst").router);

// Error handler terakhir: tangkap error dari handler async (lihat lib/asyncRouter.js) supaya proses tidak mati.
app.use((err, req, res, next) => {
  console.error(`Unhandled error di ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: status === 500 ? "Terjadi kesalahan di server: " + err.message : err.message });
});

module.exports = app;
