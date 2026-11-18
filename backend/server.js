const app = require("./app");

const PORT = process.env.PORT || 3001;
// Default hanya listen di localhost — backend ini punya akses SSH/DB/API key & tanpa autentikasi.
// Set HOST=0.0.0.0 di .env hanya kalau memang sengaja dibuka ke jaringan (dan sudah ada proteksi lain).
const HOST = process.env.HOST || "127.0.0.1";

app.listen(PORT, HOST, () => {
  console.log(`Backend running at http://${HOST}:${PORT}`);
  console.log(`Anthropic Key : ${process.env.ANTHROPIC_API_KEY ? "Loaded v" : "NOT FOUND x"}`);
  console.log(`Jira URL      : ${process.env.JIRA_BASE_URL || "NOT SET"}`);
});
