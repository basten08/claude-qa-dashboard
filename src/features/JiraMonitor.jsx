import { useState, useEffect } from "react";
import { C } from "../theme";
import { parseJsonResponse } from "../utils";
import { MONITOR_REFRESH_MS } from "../constants";
import MiniBarChart from "../components/MiniBarChart";

export default function JiraMonitor() {
  // ── State khusus untuk Monitoring Progress STP (Rekap Tiket Jira) ──
  const [monBoardLinkInput,  setMonBoardLinkInput]  = useState("STP"); // teks di kotak input
  const [monActiveBoardLink, setMonActiveBoardLink] = useState("STP"); // yang benar-benar dipakai untuk fetch
  const [monLoading,     setMonLoading]     = useState(false);
  const [monResult,      setMonResult]      = useState(null);
  const [monError,       setMonError]       = useState("");
  const [monLastUpdated, setMonLastUpdated] = useState(null);

  // ══════════════════════════════════════════════════════════
  // ── HANDLERS: MONITORING PROGRESS STP ──────────────────────
  // ══════════════════════════════════════════════════════════

  const handleMonRefresh = async () => {
    setMonLoading(true); setMonError("");
    try {
      const res = await fetch("/api/jira/monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boardLink: monActiveBoardLink }),
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error);
      setMonResult(data);
      setMonLastUpdated(new Date());
    } catch (err) {
      setMonError(err.message);
    } finally {
      setMonLoading(false);
    }
  };

  // Terapkan link/kanban board dari kotak input — restart siklus monitoring untuk target baru
  const handleMonApply = () => {
    setMonActiveBoardLink(monBoardLinkInput.trim() || "STP");
  };

  // Polling cepat (near real-time) selama menu Rekap Tiket Jira sedang dibuka. Bergantung ke
  // monActiveBoardLink (bukan monBoardLinkInput) supaya tidak fetch di tiap keystroke —
  // timer baru dimulai hanya saat board benar-benar di-"Terapkan". Polling dijeda saat tab
  // browser tidak aktif (background) biar tidak spam request ke Jira, dan langsung fetch
  // ulang begitu tab aktif kembali supaya tampilan tetap up-to-date.
  useEffect(() => {
        handleMonRefresh();
    let interval = setInterval(handleMonRefresh, MONITOR_REFRESH_MS);

    const handleVisibility = () => {
      clearInterval(interval);
      if (!document.hidden) {
        handleMonRefresh();
        interval = setInterval(handleMonRefresh, MONITOR_REFRESH_MS);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monActiveBoardLink]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1200 }}>
      {/* Input Link Kanban */}
      <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>Sumber Data Kanban</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            value={monBoardLinkInput}
            onChange={(e) => setMonBoardLinkInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleMonApply()}
            placeholder="Link board Jira (.../projects/STP/boards/123) atau project key langsung, contoh: STP"
            style={{ flex: 1, minWidth: 260, background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
          />
          <button onClick={handleMonApply} disabled={monLoading}
            style={{
              background: monLoading ? "#CBD5E1" : "linear-gradient(135deg, #01579B, #0277BD)",
              border: "none", borderRadius: 8, padding: "10px 20px",
              color: monLoading ? "#94A3B8" : "#fff", fontSize: 13, fontWeight: 700, cursor: monLoading ? "not-allowed" : "pointer", whiteSpace: "nowrap",
            }}>
            📡 Tampilkan
          </button>
        </div>
        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>
          Kosongkan &amp; klik Tampilkan untuk kembali ke default project <strong>STP</strong>. Board diresolve otomatis: link project, link board (rapidView/boards ID), atau project key polos.
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div style={{ fontSize: 12, color: C.textMuted }}>
          {monLastUpdated
            ? <>🕒 Terakhir update: <strong style={{ color: C.textDark }}>{monLastUpdated.toLocaleString("id-ID")}</strong> — <span style={{ color: C.success, fontWeight: 600 }}>● Live</span>, auto-refresh tiap 30 detik{monResult ? <> · project <strong style={{ color: C.textDark }}>{monResult.projectKey}</strong></> : ""}</>
            : "Memuat data monitoring..."}
        </div>
        <button onClick={handleMonRefresh} disabled={monLoading}
          style={{ background: monLoading ? C.border : C.bgCard, border: "1px solid " + (monLoading ? C.border : C.blueBorder), borderRadius: 8, padding: "6px 14px", color: monLoading ? "#94A3B8" : C.blue, fontSize: 12, fontWeight: 600, cursor: monLoading ? "not-allowed" : "pointer" }}>
          {monLoading ? "Memuat..." : "🔄 Refresh Sekarang"}
        </button>
      </div>

      {monError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {monError}</div>}

      {monResult && (() => {
        const preferredOrder = ["To Do", "In Progress", "QA", "Ready To Deploy", "Reject"];
        const statusNames = Object.keys(monResult.byStatus).sort((a, b) => {
          const ia = preferredOrder.indexOf(a), ib = preferredOrder.indexOf(b);
          if (ia !== -1 && ib !== -1) return ia - ib;
          if (ia !== -1) return -1;
          if (ib !== -1) return 1;
          return a.localeCompare(b);
        });
        const priorityColor = { High: C.error, Medium: C.warning, Low: C.success };
        return (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: C.blue }}>{monResult.fetched}</div>
                <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>Total Tiket Aktif ({monResult.projectKey})</div>
              </div>
              {["High", "Medium", "Low"].filter((p) => monResult.byPriority[p]).map((p) => (
                <div key={p} style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{ fontSize: 20, fontWeight: 800, color: priorityColor[p] || C.textDark }}>{monResult.byPriority[p]}</div>
                  <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>🚩 Priority {p}</div>
                </div>
              ))}
            </div>

            <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)", fontSize: 11, color: C.textMuted, fontFamily: "monospace", overflowX: "auto", whiteSpace: "nowrap" }}>
              JQL: {monResult.jql}
            </div>

            {/* Diagram — responsif: 2 kolom di layar lebar, tumpuk 1 kolom di layar sempit */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Tiket per Status</div>
                <MiniBarChart
                  rows={statusNames
                    .map((s) => ({ label: s, value: monResult.byStatus[s], color: C.blue }))
                    .sort((a, b) => b.value - a.value)}
                />
              </div>
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Tiket per Priority</div>
                <MiniBarChart
                  rows={["High", "Medium", "Low"]
                    .filter((p) => monResult.byPriority[p])
                    .map((p) => ({ label: p, value: monResult.byPriority[p], color: priorityColor[p] || C.textMuted, icon: "🚩" }))}
                />
              </div>
            </div>

            {/* Kanban board — responsif: kolom menyesuaikan lebar layar (auto-fit) */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, alignItems: "start" }}>
              {statusNames.map((status) => (
                <div key={status} style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{ padding: "10px 14px", borderBottom: "1px solid " + C.border, background: C.bgInput, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: C.textDark }}>{status}</span>
                    <span style={{ fontSize: 11, fontWeight: 700, color: C.blue, background: C.blueGlow, borderRadius: 10, padding: "2px 8px" }}>{monResult.byStatus[status]}</span>
                  </div>
                  <div style={{ maxHeight: 420, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
                    {monResult.issues.filter((i) => i.status === status).map((issue) => (
                      <a key={issue.key} href={issue.url} target="_blank" rel="noreferrer"
                        style={{ display: "block", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "8px 10px", textDecoration: "none" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: C.blue }}>{issue.key}</span>
                          <span style={{ fontSize: 9, fontWeight: 700, color: priorityColor[issue.priority] || C.textMuted }}>🚩 {issue.priority}</span>
                        </div>
                        <div style={{ fontSize: 12, color: C.textDark, marginBottom: 3, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{issue.summary}</div>
                        <div style={{ fontSize: 10, color: C.textMuted }}>👤 {issue.assignee}</div>
                      </a>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {monResult.truncated && (
              <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.info }}>
                ℹ️ Hasil melebihi 100 tiket — hanya 100 pertama yang ditampilkan di board ini.
              </div>
            )}
          </div>
        );
      })()}

      <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "10px 14px", fontSize: 11, color: C.info, lineHeight: 1.6 }}>
        ℹ️ Board ini otomatis refresh tiap 30 detik (near real-time) selama halaman ini terbuka &amp; aktif di browser — dijeda otomatis kalau tab sedang di-background, lalu langsung refresh lagi begitu kamu balik. Filter: priority Low/Medium/High, status selain DROP &amp; Done, project sesuai input di atas. Layout menyesuaikan lebar layar — kolom menyusut/menumpuk otomatis di layar sempit.
      </div>
    </div>
  );
}
