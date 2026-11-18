import { useState } from "react";
import { C } from "../theme";

export default function DummyDataGenerator({ logActivity }) {
  // ── State khusus untuk Dummy Data Generator ──
  const [ddEngine,       setDdEngine]       = useState("mysql"); // "mysql" | "oracle"
  const [ddHost,         setDdHost]         = useState("");
  const [ddPort,         setDdPort]         = useState("3306");
  const [ddUser,         setDdUser]         = useState("");
  const [ddPassword,     setDdPassword]     = useState("");
  const [ddDatabase,     setDdDatabase]     = useState("");     // MySQL
  const [ddServiceName,  setDdServiceName]  = useState("");     // Oracle
  const [ddTestingConn,  setDdTestingConn]  = useState(false);
  const [ddConnStatus,   setDdConnStatus]   = useState(null);   // null | "success" | "error"
  const [ddConnMessage,  setDdConnMessage]  = useState("");
  const [ddLoadingTables, setDdLoadingTables] = useState(false);
  const [ddTables,       setDdTables]       = useState([]);
  const [ddTable,        setDdTable]        = useState("");
  const [ddRowCount,     setDdRowCount]     = useState("5");
  const [ddRequirement,  setDdRequirement]  = useState("");
  const [ddPreviewing,  setDdPreviewing]   = useState(false);
  const [ddPreviewResult, setDdPreviewResult] = useState(null); // { table, columns, rows }
  const [ddPreviewError, setDdPreviewError] = useState("");
  const [ddInserting,    setDdInserting]    = useState(false);
  const [ddInsertResult, setDdInsertResult] = useState(null);
  const [ddInsertError,  setDdInsertError]  = useState("");

  const ddConnParams = () => ({
    engine: ddEngine, host: ddHost.trim(), port: ddPort, user: ddUser.trim(), password: ddPassword,
    database: ddEngine === "mysql" ? ddDatabase.trim() : undefined,
    serviceName: ddEngine === "oracle" ? ddServiceName.trim() : undefined,
  });

  // ══════════════════════════════════════════════════════════
  // ── HANDLERS: DUMMY DATA GENERATOR ──────────────────────────
  // ══════════════════════════════════════════════════════════

  const handleDdEngineChange = (engine) => {
    setDdEngine(engine);
    setDdPort(engine === "mysql" ? "3306" : "1521");
    setDdConnStatus(null); setDdConnMessage(""); setDdTables([]); setDdTable("");
    setDdPreviewResult(null); setDdInsertResult(null); setDdPreviewError(""); setDdInsertError("");
  };

  const handleDdTestConnection = async () => {
    if (!ddHost.trim() || !ddUser.trim()) { setDdConnStatus("error"); setDdConnMessage("Isi Host dan User terlebih dahulu."); return; }
    setDdTestingConn(true); setDdConnStatus(null); setDdConnMessage(""); setDdTables([]); setDdTable("");
    try {
      const res = await fetch("/api/dummy-data/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ddConnParams()),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Koneksi gagal.");
      setDdConnStatus("success"); setDdConnMessage(data.message);
    } catch (err) {
      setDdConnStatus("error"); setDdConnMessage(err.message);
    } finally {
      setDdTestingConn(false);
    }
  };

  const handleDdLoadTables = async () => {
    setDdLoadingTables(true); setDdTables([]);
    try {
      const res = await fetch("/api/dummy-data/list-tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ddConnParams()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setDdTables(data.tables || []);
    } catch (err) {
      setDdConnStatus("error"); setDdConnMessage(err.message);
    } finally {
      setDdLoadingTables(false);
    }
  };

  const handleDdPreview = async () => {
    if (!ddTable.trim()) { setDdPreviewError("Isi/pilih nama tabel terlebih dahulu."); return; }
    setDdPreviewing(true); setDdPreviewError(""); setDdPreviewResult(null); setDdInsertResult(null); setDdInsertError("");
    try {
      const res = await fetch("/api/dummy-data/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ddConnParams(), table: ddTable.trim(), rowCount: ddRowCount, requirement: ddRequirement.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setDdPreviewResult(data);
    } catch (err) {
      setDdPreviewError(err.message);
    } finally {
      setDdPreviewing(false);
    }
  };

  const handleDdInsert = async () => {
    if (!ddPreviewResult) return;
    setDdInserting(true); setDdInsertError(""); setDdInsertResult(null);
    try {
      const res = await fetch("/api/dummy-data/insert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...ddConnParams(),
          table: ddPreviewResult.table,
          columns: ddPreviewResult.columns,
          rows: ddPreviewResult.rows,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Gagal insert.");
      setDdInsertResult(data);
      logActivity("dummydata", `${ddEngine.toUpperCase()} ${ddPreviewResult.table} — ${data.inserted} baris`);
    } catch (err) {
      setDdInsertError(err.message);
    } finally {
      setDdInserting(false);
    }
  };

  const handleDdClear = () => {
    setDdTable(""); setDdRowCount("5"); setDdRequirement(""); setDdPreviewResult(null); setDdInsertResult(null);
    setDdPreviewError(""); setDdInsertError("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 900 }}>

      <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "10px 14px", fontSize: 11, color: C.info, lineHeight: 1.6 }}>
        ℹ️ Kredensial koneksi <strong>tidak disimpan</strong> — hanya dipakai untuk request saat ini dan hilang saat pindah menu / reload. Tool ini bisa menulis data ke database manapun yang kamu tunjuk (termasuk produksi kalau kamu arahkan ke sana) — pastikan target sudah benar sebelum klik Insert.
      </div>

      {/* Connection Config */}
      <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Konfigurasi Koneksi Database</div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr 1fr", gap: 14, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Engine</div>
            <select value={ddEngine} onChange={(e) => handleDdEngineChange(e.target.value)}
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}>
              <option value="mysql">MySQL</option>
              <option value="oracle">Oracle</option>
            </select>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Host</div>
            <input value={ddHost} onChange={(e) => setDdHost(e.target.value)} placeholder="Contoh: 10.132.131.57"
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Port</div>
            <input value={ddPort} onChange={(e) => setDdPort(e.target.value)}
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 14, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>User</div>
            <input value={ddUser} onChange={(e) => setDdUser(e.target.value)} placeholder="Username"
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Password</div>
            <input type="password" value={ddPassword} onChange={(e) => setDdPassword(e.target.value)} placeholder="Password"
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>{ddEngine === "mysql" ? "Database" : "Service Name"}</div>
            <input
              value={ddEngine === "mysql" ? ddDatabase : ddServiceName}
              onChange={(e) => ddEngine === "mysql" ? setDdDatabase(e.target.value) : setDdServiceName(e.target.value)}
              placeholder={ddEngine === "mysql" ? "Nama database" : "Contoh: ORCLPDB1"}
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button onClick={handleDdTestConnection} disabled={ddTestingConn}
            style={{ background: ddTestingConn ? "#CBD5E1" : C.bgCard, border: "1px solid " + (ddTestingConn ? "#CBD5E1" : C.blueBorder), borderRadius: 8, padding: "8px 16px", color: ddTestingConn ? "#94A3B8" : C.blue, fontSize: 12, fontWeight: 600, cursor: ddTestingConn ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            {ddTestingConn ? "Menguji..." : "🔌 Test Connection"}
          </button>
          {ddConnStatus === "success" && <span style={{ fontSize: 12, color: C.success, fontWeight: 600 }}>✓ {ddConnMessage}</span>}
          {ddConnStatus === "error" && <span style={{ fontSize: 12, color: C.error, fontWeight: 600 }}>✗ {ddConnMessage}</span>}
        </div>
      </div>

      {/* Table & Row Count */}
      <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Target Tabel</div>

        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 14, marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", justifyContent: "space-between" }}>
              <span>Nama Tabel</span>
              <button onClick={handleDdLoadTables} disabled={ddLoadingTables}
                style={{ background: "transparent", border: "none", color: C.blue, fontSize: 11, cursor: ddLoadingTables ? "not-allowed" : "pointer", fontWeight: 600 }}>
                {ddLoadingTables ? "Memuat..." : "🔄 Load daftar tabel"}
              </button>
            </div>
            {ddTables.length > 0 ? (
              <select value={ddTable} onChange={(e) => setDdTable(e.target.value)}
                style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}>
                <option value="">-- Pilih tabel --</option>
                {ddTables.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            ) : (
              <input value={ddTable} onChange={(e) => setDdTable(e.target.value)} placeholder="Ketik nama tabel, atau klik Load daftar tabel"
                style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
            )}
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Jumlah Baris</div>
            <input type="number" min="1" max="100" value={ddRowCount} onChange={(e) => setDdRowCount(e.target.value)}
              style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
            <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Maks 100</div>
          </div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Kebutuhan Data Spesifik <span style={{ fontWeight: 400, color: C.textMuted }}>(opsional)</span></div>
          <textarea value={ddRequirement} onChange={(e) => setDdRequirement(e.target.value)} rows={3} maxLength={2000}
            placeholder={"Contoh: status = 'FAILED' untuk semua baris, amount antara 1.000.000 - 5.000.000, tanggal transaksi bulan ini, nama pakai nama Indonesia."}
            style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", resize: "vertical" }} />
          <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>
            Kosongkan untuk generate otomatis dari schema &amp; data existing. Jika diisi, AI membuat data sesuai permintaan (schema &amp; maks 5 contoh baris dikirim ke Claude); kolom yang tidak disebut tetap diisi otomatis. Periksa preview sebelum Insert.
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button onClick={handleDdClear}
            style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "6px 16px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>
            Clear
          </button>
        </div>
      </div>

      {ddPreviewError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {ddPreviewError}</div>}

      <button onClick={handleDdPreview} disabled={ddPreviewing}
        style={{
          background: ddPreviewing ? "#CBD5E1" : "linear-gradient(135deg, #00695C, #00897B)",
          border: "none", borderRadius: 10, padding: "14px 20px",
          color: ddPreviewing ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 700, cursor: ddPreviewing ? "not-allowed" : "pointer",
          display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
          boxShadow: ddPreviewing ? "none" : "0 4px 16px rgba(0,137,123,0.35)",
        }}>
        {ddPreviewing
          ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Membaca schema & generate preview...</>
          : <>🧬 Generate Preview</>}
      </button>

      {/* Preview Result */}
      {ddPreviewResult && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <div style={{ padding: "10px 16px", borderBottom: "1px solid " + C.border, background: C.bgInput, fontSize: 12, fontWeight: 700, color: C.textMuted, textTransform: "uppercase", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span>Preview {ddPreviewResult.rows.length} Baris — Tabel {ddPreviewResult.table} ({ddPreviewResult.columns.length} kolom)</span>
              <span style={{
                fontSize: 10, fontWeight: 700, padding: "3px 8px", borderRadius: 4, textTransform: "none",
                background: ddPreviewResult.referencedFromExisting ? C.successBg : C.warningBg || "rgba(239,108,0,0.1)",
                color: ddPreviewResult.referencedFromExisting ? C.success : C.warning,
              }}>
                {ddPreviewResult.usedRequirement ? "✓ Sesuai kebutuhan spesifik (AI)" : ddPreviewResult.referencedFromExisting ? "✓ Berdasarkan data existing" : "⚠ Heuristik generik (tabel kosong)"}
              </span>
            </div>
            <div style={{ overflowX: "auto", maxHeight: 350 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, fontFamily: "monospace" }}>
                <thead>
                  <tr>
                    {ddPreviewResult.columns.map((c) => (
                      <th key={c.name} style={{ position: "sticky", top: 0, background: C.bgInput, padding: "6px 10px", textAlign: "left", borderBottom: "1px solid " + C.border, whiteSpace: "nowrap", color: C.textMid }}>
                        {c.name}{c.isIdentity ? " 🔑" : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ddPreviewResult.rows.map((row, i) => (
                    <tr key={i}>
                      {ddPreviewResult.columns.map((c) => (
                        <td key={c.name} style={{ padding: "6px 10px", borderBottom: "1px solid " + C.border, whiteSpace: "nowrap", color: C.textDark }}>
                          {c.isIdentity ? <em style={{ color: C.textMuted }}>auto</em> : String(row[c.name] ?? "")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {ddInsertError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {ddInsertError}</div>}

          {ddInsertResult && (
            <div style={{
              background: ddInsertResult.failed === 0 ? C.successBg : C.errorBg,
              border: "1px solid " + (ddInsertResult.failed === 0 ? "rgba(46,125,50,0.25)" : "rgba(198,40,40,0.25)"),
              borderRadius: 8, padding: "10px 14px", fontSize: 12,
              color: ddInsertResult.failed === 0 ? C.success : C.error,
            }}>
              {ddInsertResult.failed === 0 ? "✅" : "⚠️"} Berhasil insert {ddInsertResult.inserted} baris ke tabel {ddInsertResult.table}
              {ddInsertResult.rolledBack && " — ada baris yang gagal, SEMUA perubahan dibatalkan (rollback), tidak ada data yang masuk."}
              {ddInsertResult.failed > 0 && ` Detail: ${ddInsertResult.errors.join("; ")}`}
            </div>
          )}

          <button onClick={handleDdInsert} disabled={ddInserting}
            style={{
              background: ddInserting ? "#CBD5E1" : "linear-gradient(135deg, #C62828, #E53935)",
              border: "none", borderRadius: 10, padding: "14px 20px",
              color: ddInserting ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 700, cursor: ddInserting ? "not-allowed" : "pointer",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              boxShadow: ddInserting ? "none" : "0 4px 16px rgba(198,40,40,0.35)",
            }}>
            {ddInserting
              ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Inserting...</>
              : <>⚠️ Insert {ddPreviewResult.rows.length} Baris ke Database</>}
          </button>
        </div>
      )}
    </div>
  );
}
