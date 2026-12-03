import { useState, useRef, useEffect } from "react";
import { C } from "./theme";
import { SIDEBAR_MENU, QUICK_ACTIONS, REPORT_TYPES, CLAIM_TYPES, FEATURE_PROMPTS, ACTIVITY_META, STAT_DEFS, SQL_ENGINES, INPUT_MODES, RUNNER_SOURCE_MODES } from "./constants";
import { loadActivityLog, persistActivityLog, isToday, formatRelativeTime, buildGeneratorDetail, parseJsonResponse } from "./utils";
import DummyDataGenerator from "./features/DummyDataGenerator";
import JiraMonitor from "./features/JiraMonitor";
import DbAnalyst from "./features/DbAnalyst";

export default function App() {
  const [activeMenu, setActiveMenu]   = useState("dashboard");
  const [activityLog, setActivityLog] = useState(() => loadActivityLog());
  const [apiStatus,   setApiStatus]   = useState("checking"); // "checking" | "connected" | "disconnected"

  useEffect(() => {
    let cancelled = false;
    const checkHealth = () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      fetch("/health", { signal: controller.signal })
        .then((res) => {
          if (!cancelled) setApiStatus(res.ok ? "connected" : "disconnected");
        })
        .catch(() => {
          if (!cancelled) setApiStatus("disconnected");
        })
        .finally(() => clearTimeout(timeoutId));
    };
    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  const logActivity = (type, detail) => {
    setActivityLog((prev) => {
      const next = [...prev, { type, detail, timestamp: Date.now() }];
      persistActivityLog(next);
      return next;
    });
  };

  // ── State untuk fitur generator biasa (testcase, rca, sql, testdata) ──
  const [inputMode,  setInputMode]    = useState("manual");
  const [input,      setInput]        = useState("");
  const [jiraInput,  setJiraInput]    = useState("");
  const [output,     setOutput]       = useState("");
  const [loading,    setLoading]      = useState(false);
  const [fetching,   setFetching]     = useState(false);
  const [uploading,  setUploading]    = useState(false);
  const [error,      setError]        = useState("");
  const [info,       setInfo]         = useState("");
  const [copied,     setCopied]       = useState(false);
  const [fileInfo,   setFileInfo]     = useState(null);
  const fileRef = useRef();

  // ── State khusus SQL Query Generator — kredensial hanya di memori (tidak disimpan ke storage apa pun) ──
  const [sqlEngine,      setSqlEngine]      = useState("mysql");
  const [sqlHost,        setSqlHost]        = useState("");
  const [sqlPort,        setSqlPort]        = useState("3306");
  const [sqlUser,        setSqlUser]        = useState("");
  const [sqlPassword,    setSqlPassword]    = useState("");
  const [sqlDatabase,    setSqlDatabase]    = useState("");
  const [sqlServiceName, setSqlServiceName] = useState("");
  const [sqlTableFilter, setSqlTableFilter] = useState("");
  const [sqlConnecting,  setSqlConnecting]  = useState(false);
  const [sqlSchema,      setSqlSchema]      = useState(null); // { tableCount, schemaText }

  const resetSqlConnection = () => {
    setSqlHost(""); setSqlUser(""); setSqlPassword(""); setSqlDatabase(""); setSqlServiceName(""); setSqlTableFilter(""); setSqlSchema(null);
  };

  const handleSqlConnect = async () => {
    const missing = !sqlHost.trim() || !sqlUser.trim() || !sqlPassword || (sqlEngine === "mysql" ? !sqlDatabase.trim() : !sqlServiceName.trim());
    if (missing) { setError("Lengkapi kredensial database terlebih dahulu."); return; }
    setSqlConnecting(true); setError(""); setInfo(""); setSqlSchema(null);
    try {
      const res = await fetch("/api/sql-gen/schema", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine: sqlEngine, host: sqlHost.trim(), port: sqlPort, user: sqlUser.trim(), password: sqlPassword,
          database: sqlEngine === "mysql" ? sqlDatabase.trim() : undefined,
          serviceName: sqlEngine === "oracle" ? sqlServiceName.trim() : undefined,
          tables: sqlTableFilter.trim(),
        }),
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error || "Error " + res.status);
      setSqlSchema({ tableCount: data.tableCount, schemaText: data.schemaText });
      setSqlPassword(""); // password tidak perlu disimpan setelah schema terbaca
      setInfo(`✓ Terhubung — ${data.tableCount} tabel terbaca. Password sudah dibuang dari memori.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSqlConnecting(false);
    }
  };

  // ── State khusus untuk API Test Runner ──
  const [runnerSourceMode, setRunnerSourceMode] = useState("file");
  const [baseUrl,          setBaseUrl]          = useState("");
  const [sheetLink,        setSheetLink]        = useState("");
  const [testCases,        setTestCases]        = useState([]);
  const [parsingFile,      setParsingFile]      = useState(false);
  const [parsingLink,      setParsingLink]      = useState(false);
  const [running,          setRunning]          = useState(false);
  const [runResults,       setRunResults]       = useState(null);
  const [runnerError,      setRunnerError]      = useState("");
  const [runnerInfo,       setRunnerInfo]       = useState("");
  const runnerFileRef = useRef();

  // ── State khusus untuk Report Generator ──
  const [rgReportType, setRgReportType] = useState(REPORT_TYPES[0].id);
  const [rgBusinessDate, setRgBusinessDate] = useState("");
  const [rgRefNumber,   setRgRefNumber]   = useState("");
  const [rgRegistrationNumber, setRgRegistrationNumber] = useState("");
  const [rgChecking,    setRgChecking]    = useState(false);
  const [rgGenerating,  setRgGenerating]  = useState(false);
  const [rgCheckResult, setRgCheckResult] = useState(null);
  const [rgGenResult,   setRgGenResult]   = useState(null);
  const [rgError,       setRgError]       = useState("");
  const [rgMeta,        setRgMeta]        = useState({});
  const [rgScriptOptions, setRgScriptOptions] = useState([]);
  const [rgScriptFile,    setRgScriptFile]    = useState("");
  const [rgLoadingScripts, setRgLoadingScripts] = useState(false);

  useEffect(() => {
    fetch("/api/report-gen/meta")
      .then((res) => res.json())
      .then(setRgMeta)
      .catch(() => {});
  }, []);

  const rgCurrentMeta = rgMeta[rgReportType] || {};

  useEffect(() => {
    setRgScriptFile(""); setRgScriptOptions([]);
    if (rgCurrentMeta.needsScriptSelection) {
      setRgLoadingScripts(true);
      fetch("/api/report-gen/list-scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportType: rgReportType }),
      })
        .then((res) => res.json())
        .then((data) => setRgScriptOptions(data.files || []))
        .catch(() => setRgScriptOptions([]))
        .finally(() => setRgLoadingScripts(false));
    }
  }, [rgReportType, rgCurrentMeta.needsScriptSelection]);

  // ── State khusus untuk Claim Online ECP ──
  const [coClaimType,   setCoClaimType]   = useState(CLAIM_TYPES[0].id);
  const [coCardNumber,  setCoCardNumber]  = useState("");
  const [coTerminalId,  setCoTerminalId]  = useState("");
  const [coRefNumber,   setCoRefNumber]   = useState("");
  const [coAmount,      setCoAmount]      = useState("");
  const [coAcquirer,    setCoAcquirer]    = useState("");
  const [coIssuer,      setCoIssuer]      = useState("");
  const [coError,       setCoError]       = useState("");

  // ── State khusus untuk Performance Test ──
  const [perfMode,          setPerfMode]          = useState("api"); // "api" | "reportgen"
  // -- mode: API --
  const [perfBaseUrl,       setPerfBaseUrl]       = useState("");
  const [perfPath,          setPerfPath]          = useState("");
  const [perfMethod,        setPerfMethod]        = useState("GET");
  const [perfBody,          setPerfBody]          = useState("");
  const [perfConcurrency,   setPerfConcurrency]   = useState("5");
  const [perfTotalRequests, setPerfTotalRequests] = useState("20");
  // -- mode: Report ATMC --
  const [perfReportType,    setPerfReportType]    = useState(REPORT_TYPES[0].id);
  const [perfBusinessDate,  setPerfBusinessDate]  = useState("");
  const [perfRefNumber,     setPerfRefNumber]     = useState("");
  const [perfRegistrationNumber, setPerfRegistrationNumber] = useState("");
  const [perfIterations,    setPerfIterations]    = useState("1");
  const [perfScriptFile,    setPerfScriptFile]    = useState("");
  const [perfScriptOptions, setPerfScriptOptions] = useState([]);
  const [perfLoadingScripts, setPerfLoadingScripts] = useState(false);
  // -- shared --
  const [perfRunning,       setPerfRunning]       = useState(false);
  const [perfResult,        setPerfResult]        = useState(null);
  const [perfError,         setPerfError]         = useState("");

  const perfCurrentMeta = rgMeta[perfReportType] || {};

  useEffect(() => {
    setPerfScriptFile(""); setPerfScriptOptions([]);
    if (perfMode === "reportgen" && perfCurrentMeta.needsScriptSelection) {
      setPerfLoadingScripts(true);
      fetch("/api/report-gen/list-scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportType: perfReportType }),
      })
        .then((res) => res.json())
        .then((data) => setPerfScriptOptions(data.files || []))
        .catch(() => setPerfScriptOptions([]))
        .finally(() => setPerfLoadingScripts(false));
    }
  }, [perfReportType, perfMode, perfCurrentMeta.needsScriptSelection]);



  const currentFeature = FEATURE_PROMPTS[activeMenu];
  const isApiRunner = activeMenu === "apitest";
  const isReportGen = activeMenu === "reportgen";
  const isClaimOnline = activeMenu === "claimonline";
  const isPerfTest = activeMenu === "perftest";
  const isDummyData = activeMenu === "dummydata";
  const isJiraRecap = activeMenu === "jirarecap";
  const isDbAnalyst = activeMenu === "dbanalyst";

  const dashboardStats = STAT_DEFS.map((def) => {
    const entries = activityLog.filter((e) => e.type === def.type);
    const todayCount = entries.filter((e) => isToday(e.timestamp)).length;
    return { ...def, value: entries.length, trend: `+${todayCount} today` };
  });

  const recentActivities = [...activityLog]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 6)
    .map((e) => ({
      action: ACTIVITY_META[e.type]?.action || e.type,
      detail: e.detail,
      time: formatRelativeTime(e.timestamp),
      icon: ACTIVITY_META[e.type]?.icon || "📌",
      color: ACTIVITY_META[e.type]?.color || C.textMuted,
    }));

  const handleMenuChange = (id) => {
    setActiveMenu(id);
    setInput(""); setOutput(""); setError(""); setInfo("");
    setJiraInput(""); setFileInfo(null); setInputMode("manual");
    setTestCases([]); setRunResults(null); setRunnerError(""); setRunnerInfo("");
    setRgBusinessDate(""); setRgRefNumber(""); setRgRegistrationNumber(""); setRgCheckResult(null); setRgGenResult(null); setRgError("");
    setCoClaimType(CLAIM_TYPES[0].id); setCoCardNumber(""); setCoTerminalId(""); setCoRefNumber(""); setCoAmount(""); setCoAcquirer(""); setCoIssuer(""); setCoError("");
    setPerfBusinessDate(""); setPerfRefNumber(""); setPerfRegistrationNumber(""); setPerfResult(null); setPerfError("");
    resetSqlConnection();
  };

  const handleJiraFetch = async () => {
    if (!jiraInput.trim()) { setError("Masukkan Jira issue key atau URL."); return; }
    setFetching(true); setError(""); setInfo("");
    try {
      const res = await fetch("/api/jira/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: jiraInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setInput(data.formatted);
      setInfo("✓ Berhasil fetch: " + data.key + " — " + data.summary + " [" + data.status + "]");
      setInputMode("manual");
    } catch (err) {
      setError(err.message);
    } finally {
      setFetching(false);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true); setError(""); setInfo(""); setFileInfo(null);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const rawText = await res.text();
      if (!rawText || rawText.trim() === "") throw new Error("Server tidak merespon.");
      let data;
      try { data = JSON.parse(rawText); }
      catch (e) { throw new Error("Response tidak valid: " + rawText.slice(0, 100)); }
      if (!res.ok) throw new Error(data.error || "Server error " + res.status);
      if (!data.text) throw new Error("File berhasil dibaca tapi isinya kosong.");
      setInput(data.text);
      setFileInfo({ name: data.filename, words: data.wordCount, chars: data.charCount });
      setInfo("✓ File dibaca: " + data.filename + " (" + data.wordCount + " kata)");
      setInputMode("manual");
    } catch (err) {
      setError("Upload gagal: " + err.message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleGenerate = async () => {
    if (!input.trim()) { setError("Isi input terlebih dahulu."); return; }
    if (activeMenu === "sql" && !sqlSchema) { setError("Hubungkan ke database terlebih dahulu (isi kredensial lalu klik Hubungkan)."); return; }
    const userContent = activeMenu === "sql"
      ? `Database engine: ${SQL_ENGINES.find((en) => en.id === sqlEngine).label}\n\nDatabase schema:\n${sqlSchema.schemaText}\n\nData yang dibutuhkan:\n${input.trim()}`
      : input;
    setLoading(true); setOutput(""); setError("");
    try {
      const res = await fetch("/api/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system: currentFeature.systemPrompt,
          messages: [{ role: "user", content: userContent }],
          max_tokens: 4000,
        }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || "Error " + res.status); }
      const data = await res.json();
      const text = data.content?.map((c) => c.text || "").join("") || "Tidak ada response.";
      setOutput(text);
      logActivity(activeMenu, buildGeneratorDetail(activeMenu, text));
    } catch (err) {
      setError("Error: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => { navigator.clipboard.writeText(output); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const handleClear = () => { setInput(""); setOutput(""); setError(""); setInfo(""); setFileInfo(null); };

  const handleExportExcel = () => {
    if (!output) return;
    const lines = output.split("\n");
    const tableLines = lines.filter((l) => l.trim().startsWith("|"));
    let headers = [], csvRows = [];
    if (tableLines.length >= 2) {
      headers = tableLines[0].split("|").map((h) => h.trim()).filter(Boolean);
      const dataLines = tableLines.slice(2);
      csvRows = dataLines.map((line) => {
        const cells = line.split("|").slice(1, headers.length + 1);
        return cells.map((cell) => '"' + cell.replace(/<[^>]*>/g, " ").trim().replace(/"/g, '""') + '"');
      });
    } else {
      headers = ["No", "Content"];
      csvRows = lines.filter((l) => l.trim()).map((line, i) => ['"' + (i + 1) + '"', '"' + line.replace(/"/g, '""').trim() + '"']);
    }
    const featureTitle = currentFeature ? currentFeature.title : "Output";
    const timestamp = new Date().toLocaleString("id-ID");
    const metaLine = '"AI QA - ' + featureTitle + '","Generated: ' + timestamp + '"';
    const headerRow = headers.map((h) => '"' + h + '"').join(",");
    const dataRows = csvRows.map((r) => r.join(",")).join("\n");
    const csvContent = metaLine + "\n\n" + headerRow + "\n" + dataRows;
    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = featureTitle.replace(/\s+/g, "_") + "_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  };

  const renderOutput = (text) =>
    text.split("\n").map((line, i) => {
      if (line.startsWith("# "))  return <h2 key={i} style={{ color: C.textDark,  fontSize: 16, fontWeight: 700, margin: "14px 0 6px" }}>{line.slice(2)}</h2>;
      if (line.startsWith("## ")) return <h3 key={i} style={{ color: C.textMid,   fontSize: 14, fontWeight: 600, margin: "10px 0 4px" }}>{line.slice(3)}</h3>;
      if (line.startsWith("**") && line.endsWith("**")) return <p key={i} style={{ color: C.blue, fontWeight: 700, margin: "6px 0 3px" }}>{line.slice(2, -2)}</p>;
      if (line.startsWith("- ") || line.startsWith("* ")) return <li key={i} style={{ color: C.textMid, marginLeft: 16, marginBottom: 3 }}>{line.slice(2)}</li>;
      if (line.startsWith("|"))  return <code key={i} style={{ display: "block", color: "#1565C0", fontFamily: "monospace", fontSize: 12, lineHeight: 1.6, background: "#F0F5FC", padding: "2px 4px" }}>{line}</code>;
      if (line.startsWith("```")) return <div key={i} style={{ borderTop: "1px solid " + C.border, margin: "8px 0" }} />;
      if (!line.trim())          return <div key={i} style={{ height: 5 }} />;
      return <p key={i} style={{ color: C.textMid, lineHeight: 1.7, marginBottom: 2, fontSize: 13 }}>{line}</p>;
    });

  // Output SQL: isi blok ``` dirender monospace apa adanya; di luar blok pakai renderer biasa.
  const renderSqlOutput = (text) => {
    const parts = text.split(/```[a-zA-Z]*\n?/);
    return parts.map((part, i) => i % 2 === 1
      ? <pre key={i} style={{ background: "#0A1628", color: "#E1E8F0", fontFamily: "Consolas, monospace", fontSize: 12, lineHeight: 1.6, padding: 12, borderRadius: 8, margin: "8px 0", overflowX: "auto", whiteSpace: "pre" }}>{part.replace(/\n$/, "")}</pre>
      : <div key={i}>{renderOutput(part)}</div>);
  };

  const tabStyle = (active) => ({
    padding: "6px 14px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 12,
    fontWeight: active ? 600 : 400,
    background: active ? C.blueGlow : "transparent",
    color: active ? C.blue : C.textMuted,
    borderBottom: active ? "2px solid " + C.blue : "2px solid transparent",
    transition: "all 0.15s",
  });

  // ══════════════════════════════════════════════════════════
  // ── HANDLERS: API TEST RUNNER ──────────────────────────────
  // ══════════════════════════════════════════════════════════

  const handleRunnerFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsingFile(true); setRunnerError(""); setRunnerInfo(""); setTestCases([]); setRunResults(null);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await fetch("/api/parse-testcases", { method: "POST", body: formData });
      const rawText = await res.text();
      if (!rawText) throw new Error("Server tidak merespon.");
      let data;
      try { data = JSON.parse(rawText); } catch (e) { throw new Error("Response tidak valid."); }
      if (!res.ok) throw new Error(data.error || "Gagal parse file.");
      setTestCases(data.testCases);
      setRunnerInfo("✓ " + data.count + " test case terbaca dari " + data.filename);
    } catch (err) {
      setRunnerError("Parse gagal: " + err.message);
    } finally {
      setParsingFile(false);
      if (runnerFileRef.current) runnerFileRef.current.value = "";
    }
  };

  const handleRunnerLinkParse = async () => {
    if (!sheetLink.trim()) { setRunnerError("Masukkan link Google Sheet."); return; }
    setParsingLink(true); setRunnerError(""); setRunnerInfo(""); setTestCases([]); setRunResults(null);
    try {
      const res = await fetch("/api/parse-testcases-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: sheetLink.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setTestCases(data.testCases);
      setRunnerInfo("✓ " + data.count + " test case terbaca dari link");
    } catch (err) {
      setRunnerError(err.message);
    } finally {
      setParsingLink(false);
    }
  };

  const handleRunTests = async () => {
    if (!baseUrl.trim()) { setRunnerError("Isi Base URL terlebih dahulu."); return; }
    if (testCases.length === 0) { setRunnerError("Belum ada test case. Upload file atau link dulu."); return; }
    setRunning(true); setRunnerError(""); setRunResults(null);
    try {
      const res = await fetch("/api/run-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), testCases }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRunResults(data);
      logActivity("apitest", `${baseUrl.trim()} — ${data.summary.passed}/${data.summary.total} passed`);
    } catch (err) {
      setRunnerError("Eksekusi gagal: " + err.message);
    } finally {
      setRunning(false);
    }
  };

  const handleExportRunResults = () => {
    if (!runResults) return;
    const headers = ["TC ID", "Scenario", "Method", "URL", "Actual HTTP Status", "Pass/Fail", "Response Time (ms)", "Notes"];
    const rows = runResults.results.map((r) => [
      r.tcId, r.scenario, r.method, r.url,
      r.actualHttpStatus ?? "N/A",
      r.pass ? "PASS" : "FAIL",
      r.responseTime,
      r.notes,
    ]);
    const csvLines = [headers, ...rows].map((row) =>
      row.map((cell) => '"' + String(cell).replace(/"/g, '""') + '"').join(",")
    );
    const meta = '"API Test Runner Results","Generated: ' + new Date().toLocaleString("id-ID") + '"';
    const csvContent = meta + "\n\n" + csvLines.join("\n");
    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "API_Test_Results_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  };

  const handleRunnerClear = () => {
    setTestCases([]); setRunResults(null); setRunnerError(""); setRunnerInfo("");
    setSheetLink("");
  };

  // ══════════════════════════════════════════════════════════
  // ── HANDLERS: REPORT GENERATOR ─────────────────────────────
  // ══════════════════════════════════════════════════════════

  const handleRgCheck = async () => {
    if (!rgBusinessDate && !rgRefNumber.trim() && !rgRegistrationNumber.trim()) {
      setRgError("Isi minimal satu filter: Business Date, Ref Number, atau Registration Number."); return;
    }
    if (rgCurrentMeta.checkOnlyDate && !rgBusinessDate) {
      setRgError(`Business Date wajib diisi — report type ini hanya cek berdasarkan ${rgCurrentMeta.checkDateColumn}.`); return;
    }
    setRgChecking(true); setRgError(""); setRgCheckResult(null); setRgGenResult(null);
    try {
      const res = await fetch("/api/report-gen/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: rgReportType,
          businessDate: rgBusinessDate || null,
          refNumber: rgRefNumber.trim() || null,
          registrationNumber: rgRegistrationNumber.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRgCheckResult(data);
    } catch (err) {
      setRgError(err.message);
    } finally {
      setRgChecking(false);
    }
  };

  const handleRgGenerate = async () => {
    if (!rgBusinessDate && !rgRefNumber.trim() && !rgRegistrationNumber.trim()) {
      setRgError("Isi minimal satu filter: Business Date, Ref Number, atau Registration Number."); return;
    }
    if (rgCurrentMeta.needsScriptSelection && !rgScriptFile) {
      setRgError("Pilih script yang ingin dieksekusi terlebih dahulu."); return;
    }
    setRgGenerating(true); setRgError(""); setRgGenResult(null);
    try {
      const res = await fetch("/api/report-gen/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: rgReportType,
          businessDate: rgBusinessDate || null,
          refNumber: rgRefNumber.trim() || null,
          registrationNumber: rgRegistrationNumber.trim() || null,
          scriptFile: rgScriptFile || null,
        }),
      });
      const data = await res.json();
      setRgGenResult(data);
      if (data.success) {
        const reportLabel = REPORT_TYPES.find((rt) => rt.id === rgReportType)?.label || rgReportType;
        logActivity("reportgen", `${reportLabel} — ${rgBusinessDate || rgRefNumber.trim() || rgRegistrationNumber.trim()}`);
      }
      if (!res.ok && !data.steps) throw new Error(data.error || "Gagal generate report.");
    } catch (err) {
      setRgError(err.message);
    } finally {
      setRgGenerating(false);
    }
  };

  const handleRgClear = () => {
    setRgBusinessDate(""); setRgRefNumber(""); setRgRegistrationNumber(""); setRgCheckResult(null); setRgGenResult(null); setRgError("");
  };

  // ══════════════════════════════════════════════════════════
  // ── HANDLERS: PERFORMANCE TEST ──────────────────────────────
  // ══════════════════════════════════════════════════════════

  const handlePerfApiRun = async () => {
    if (!perfBaseUrl.trim()) { setPerfError("Isi Base URL terlebih dahulu."); return; }
    if (!perfPath.trim()) { setPerfError("Isi endpoint path terlebih dahulu."); return; }
    setPerfRunning(true); setPerfError(""); setPerfResult(null);
    try {
      const res = await fetch("/api/perf/api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: perfBaseUrl.trim(),
          path: perfPath.trim(),
          method: perfMethod,
          body: perfBody.trim() || null,
          concurrency: perfConcurrency,
          totalRequests: perfTotalRequests,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPerfResult({ mode: "api", ...data });
      logActivity("perftest", `API — ${data.method} ${data.url} (${data.totalRequests} req, ${data.requestsPerSecond} req/s)`);
    } catch (err) {
      setPerfError(err.message);
    } finally {
      setPerfRunning(false);
    }
  };

  const handlePerfReportRun = async () => {
    if (!perfBusinessDate && !perfRefNumber.trim() && !perfRegistrationNumber.trim()) {
      setPerfError("Isi minimal satu filter: Business Date, Ref Number, atau Registration Number."); return;
    }
    if (perfCurrentMeta.needsScriptSelection && !perfScriptFile) {
      setPerfError("Pilih script yang ingin dieksekusi terlebih dahulu."); return;
    }
    setPerfRunning(true); setPerfError(""); setPerfResult(null);
    try {
      const res = await fetch("/api/perf/report-gen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: perfReportType,
          businessDate: perfBusinessDate || null,
          refNumber: perfRefNumber.trim() || null,
          registrationNumber: perfRegistrationNumber.trim() || null,
          scriptFile: perfScriptFile || null,
          iterations: perfIterations,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPerfResult({ mode: "reportgen", ...data });
      const reportLabel = REPORT_TYPES.find((rt) => rt.id === perfReportType)?.label || perfReportType;
      logActivity("perftest", `Report ATMC — ${reportLabel} (${data.iterations}x, avg ${data.summary.total.avg}ms)`);
    } catch (err) {
      setPerfError(err.message);
    } finally {
      setPerfRunning(false);
    }
  };

  const handlePerfClear = () => {
    setPerfBaseUrl(""); setPerfPath(""); setPerfMethod("GET"); setPerfBody(""); setPerfConcurrency("5"); setPerfTotalRequests("20");
    setPerfBusinessDate(""); setPerfRefNumber(""); setPerfRegistrationNumber(""); setPerfIterations("1");
    setPerfResult(null); setPerfError("");
  };

  return (
    <div style={{ display: "flex", height: "100vh", background: C.bgMain, fontFamily: "'Inter', system-ui, sans-serif", color: C.textDark, overflow: "hidden" }}>

      {/* SIDEBAR */}
      <div style={{ width: 220, background: C.sideBg, borderRight: "1px solid " + C.sideBorder, display: "flex", flexDirection: "column", flexShrink: 0 }}>
        <div style={{ padding: "18px 16px 14px", borderBottom: "1px solid " + C.sideBorder }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 36, height: 36, background: "linear-gradient(135deg, #1565C0, #1976D2)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, boxShadow: "0 4px 12px rgba(25,118,210,0.4)" }}>🤖</div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#FFFFFF" }}>GenAI QA</div>
              <div style={{ fontSize: 10, color: C.accent }}>AI Assistance</div>
            </div>
          </div>
        </div>

        <nav style={{ flex: 1, padding: "12px 8px", overflowY: "auto" }}>
          {SIDEBAR_MENU.map((item) => {
            const active = activeMenu === item.id;
            return (
              <button key={item.id} onClick={() => handleMenuChange(item.id)} style={{
                width: "100%", display: "flex", alignItems: "center", gap: 10,
                padding: "9px 12px", borderRadius: 8, border: "none", cursor: "pointer",
                background: active ? "rgba(25,118,210,0.2)" : "transparent",
                color: active ? "#FFFFFF" : C.sideMuted,
                fontSize: 13, fontWeight: active ? 600 : 400, marginBottom: 2, textAlign: "left",
                borderLeft: "2px solid " + (active ? C.blueLight : "transparent"),
                transition: "all 0.15s",
              }}>
                <span style={{ fontSize: 14 }}>{item.icon}</span>{item.label}
              </button>
            );
          })}
        </nav>

        <div style={{ padding: 12, borderTop: "1px solid " + C.sideBorder }}>
          <div style={{ background: "rgba(25,118,210,0.15)", borderRadius: 8, padding: "10px 12px", border: "1px solid rgba(25,118,210,0.3)" }}>
            <div style={{ fontSize: 11, color: C.blueLight, fontWeight: 600, marginBottom: 2 }}>GenAI Agent</div>
            <div style={{ fontSize: 10, color: C.sideMuted }}>AI Engine Active</div>
          </div>
        </div>
      </div>

      {/* MAIN */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: C.bgMain }}>

        <div style={{ background: C.bgCard, borderBottom: "1px solid " + C.border, padding: "14px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0, boxShadow: "0 1px 3px rgba(0,0,0,0.04)" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 700, color: C.textDark }}>
              {activeMenu === "dashboard" ? "Dashboard" : isApiRunner ? "API Test Runner" : isReportGen ? "Report Generator" : isClaimOnline ? "Claim Online ECP" : isPerfTest ? "Performance Test" : isDummyData ? "Dummy Data Generator" : isJiraRecap ? "Monitoring Tiket Jira" : isDbAnalyst ? "DB Analyst" : currentFeature?.title}
            </div>
            <div style={{ fontSize: 11, color: C.textMuted }}>
              {activeMenu === "dashboard" ? "Generative AI Overview" : isApiRunner ? "Eksekusi test case langsung ke API endpoint" : isReportGen ? "Automation generate report via DB check + SSH execute" : isClaimOnline ? "Ajukan Claim Online — cek data transaksi ke database" : isPerfTest ? "Uji performance API atau aplikasi Report ATMC" : isDummyData ? "Generate & insert dummy data ke database mana saja (MySQL/Oracle)" : isJiraRecap ? "Monitoring progress tiket Jira per Kanban board, near real-time" : isDbAnalyst ? "System/Database Analyst — struktur, topologi, alur data & sumber nilai kolom" : "Powered by AI Agent"}
            </div>
          </div>
          {(() => {
            const statusStyle = {
              checking:     { bg: "rgba(158,158,158,0.15)", border: "rgba(158,158,158,0.3)", dot: "#9E9E9E", text: "#616161", label: "Checking..." },
              connected:    { bg: C.successBg, border: "rgba(46,125,50,0.25)", dot: C.success, text: C.success, label: "API Connected" },
              disconnected: { bg: "rgba(211,47,47,0.1)", border: "rgba(211,47,47,0.25)", dot: "#D32F2F", text: "#D32F2F", label: "API Disconnected" },
            }[apiStatus];
            return (
              <div title="Status koneksi ke backend (/health)" style={{ background: statusStyle.bg, border: "1px solid " + statusStyle.border, borderRadius: 20, padding: "5px 12px", fontSize: 11, color: statusStyle.text, display: "flex", alignItems: "center", gap: 5, fontWeight: 500 }}>
                <div style={{ width: 6, height: 6, borderRadius: "50%", background: statusStyle.dot }} />
                {statusStyle.label}
              </div>
            );
          })()}
        </div>

        <div style={{ flex: 1, overflowY: "auto", padding: 24 }}>

          {/* ── DASHBOARD ── */}
          {activeMenu === "dashboard" && (
            <div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 16, marginBottom: 24 }}>
                {dashboardStats.map((stat, i) => (
                  <div key={i} style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, borderTop: "3px solid " + stat.color, position: "relative", overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ position: "absolute", right: 14, top: 14, fontSize: 26, opacity: 0.12 }}>{stat.icon}</div>
                    <div style={{ fontSize: 30, fontWeight: 800, color: C.textDark, marginBottom: 4 }}>{stat.value}</div>
                    <div style={{ fontSize: 11, color: C.textMuted, marginBottom: 8, fontWeight: 500 }}>{stat.label}</div>
                    <div style={{ fontSize: 11, color: C.success, fontWeight: 700 }}>{stat.trend}</div>
                  </div>
                ))}
              </div>

              <div style={{ marginBottom: 24 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 12, textTransform: "uppercase", letterSpacing: "0.08em" }}>Quick Actions</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                  {QUICK_ACTIONS.map((action) => (
                    <button key={action.id} onClick={() => handleMenuChange(action.id)}
                      style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: "16px 16px", cursor: "pointer", textAlign: "left", display: "flex", alignItems: "center", gap: 12, transition: "all 0.15s", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = action.color; e.currentTarget.style.boxShadow = "0 4px 12px " + action.color + "30"; e.currentTarget.style.transform = "translateY(-2px)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.boxShadow = "0 1px 3px rgba(0,0,0,0.06)"; e.currentTarget.style.transform = "translateY(0)"; }}
                    >
                      <div style={{ width: 40, height: 40, background: action.bg, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, flexShrink: 0, border: "1px solid " + action.color + "30" }}>{action.icon}</div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: C.textDark }}>{action.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 12, textTransform: "uppercase", letterSpacing: "0.08em" }}>Recent Activity</div>
                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  {recentActivities.length === 0 ? (
                    <div style={{ padding: "28px 16px", textAlign: "center", fontSize: 12, color: C.textMuted }}>
                      Belum ada aktivitas. Mulai generate test case, jalankan API test, atau fitur lainnya.
                    </div>
                  ) : recentActivities.map((act, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 16px", borderBottom: i < recentActivities.length - 1 ? "1px solid " + C.border : "none", transition: "background 0.15s" }}
                      onMouseEnter={(e) => e.currentTarget.style.background = C.bgCardHover}
                      onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
                    >
                      <div style={{ width: 38, height: 38, background: act.color + "15", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0, border: "1px solid " + act.color + "30" }}>{act.icon}</div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: C.textDark }}>{act.action}</div>
                        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>{act.detail}</div>
                      </div>
                      <div style={{ fontSize: 11, color: C.textMuted, background: C.bgInput, padding: "3px 8px", borderRadius: 10 }}>{act.time}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── API TEST RUNNER (fitur baru) ─────────────────── */}
          {/* ══════════════════════════════════════════════════ */}
          {isApiRunner && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

              {/* Config Panel */}
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>1. Konfigurasi Base URL</div>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="Contoh: https://api-sit.jalin.co.id"
                  style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                />
                <div style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>Base URL akan digabung dengan endpoint path dari setiap test case (contoh: baseURL + /api/v1/jalin-fast/network/sign-off)</div>
              </div>

              {/* Source Panel */}
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>2. Sumber Test Scenario</div>

                <div style={{ display: "flex", gap: 4, background: C.bgInput, border: "1px solid " + C.border, borderRadius: 10, padding: 4, marginBottom: 12 }}>
                  {RUNNER_SOURCE_MODES.map((mode) => (
                    <button key={mode.id} onClick={() => { setRunnerSourceMode(mode.id); setRunnerError(""); }}
                      style={{ ...tabStyle(runnerSourceMode === mode.id), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                      {mode.icon} {mode.label}
                    </button>
                  ))}
                </div>

                {runnerSourceMode === "file" && (
                  <div
                    onClick={() => runnerFileRef.current?.click()}
                    style={{ border: "2px dashed " + C.borderLight, borderRadius: 10, padding: "20px 16px", textAlign: "center", cursor: "pointer", transition: "all 0.15s", background: C.bgInput }}
                    onMouseEnter={(e) => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.background = C.blueGlow; }}
                    onMouseLeave={(e) => { e.currentTarget.style.borderColor = C.borderLight; e.currentTarget.style.background = C.bgInput; }}
                  >
                    <div style={{ fontSize: 26, marginBottom: 6 }}>📊</div>
                    <div style={{ fontSize: 13, color: C.textDark, fontWeight: 500 }}>{parsingFile ? "Membaca test case..." : "Klik untuk upload Excel test scenario"}</div>
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Format: TC ID, API Endpoint, Request Body, Expected Status, dll</div>
                    <input ref={runnerFileRef} type="file" accept=".xlsx,.xls" onChange={handleRunnerFileUpload} style={{ display: "none" }} />
                  </div>
                )}

                {runnerSourceMode === "link" && (
                  <div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        value={sheetLink}
                        onChange={(e) => setSheetLink(e.target.value)}
                        placeholder="Paste link Google Sheet (share: Anyone with link can view)"
                        style={{ flex: 1, background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "8px 12px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                      />
                      <button onClick={handleRunnerLinkParse} disabled={parsingLink}
                        style={{ background: parsingLink ? C.border : C.blue, border: "none", borderRadius: 8, padding: "8px 16px", color: "#fff", fontSize: 13, fontWeight: 600, cursor: parsingLink ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}>
                        {parsingLink ? "Membaca..." : "Load Sheet →"}
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 8 }}>⚠️ SharePoint belum didukung otomatis — gunakan Google Sheet publik atau upload Excel manual</div>
                  </div>
                )}

                {runnerInfo && <div style={{ marginTop: 10, background: C.successBg, border: "1px solid rgba(46,125,50,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.success }}>{runnerInfo}</div>}
                {runnerError && <div style={{ marginTop: 10, background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.error }}>⚠️ {runnerError}</div>}
              </div>

              {/* Preview Test Cases */}
              {testCases.length > 0 && (
                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{ padding: "10px 16px", borderBottom: "1px solid " + C.border, background: C.bgInput, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, textTransform: "uppercase" }}>Preview: {testCases.length} Test Case Siap Dijalankan</span>
                    <button onClick={handleRunnerClear} style={{ background: "transparent", border: "none", color: C.textMuted, cursor: "pointer", fontSize: 11 }}>Clear</button>
                  </div>
                  <div style={{ maxHeight: 180, overflowY: "auto" }}>
                    {testCases.map((tc, i) => (
                      <div key={i} style={{ display: "flex", gap: 10, padding: "8px 16px", borderBottom: i < testCases.length - 1 ? "1px solid " + C.border : "none", fontSize: 12 }}>
                        <span style={{ fontWeight: 700, color: C.blue, minWidth: 140 }}>{tc.tcId}</span>
                        <span style={{ color: C.textMuted, minWidth: 60 }}>{tc.method}</span>
                        <span style={{ color: C.textDark, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tc.path}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Run Button */}
              <button onClick={handleRunTests} disabled={running || testCases.length === 0}
                style={{
                  background: (running || testCases.length === 0) ? "#CBD5E1" : "linear-gradient(135deg, #6A1B9A, #9C27B0)",
                  border: "none", borderRadius: 10, padding: "14px 20px",
                  color: (running || testCases.length === 0) ? "#94A3B8" : "#fff",
                  fontSize: 14, fontWeight: 700, cursor: (running || testCases.length === 0) ? "not-allowed" : "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                  boxShadow: (running || testCases.length === 0) ? "none" : "0 4px 16px rgba(156,39,176,0.35)",
                }}>
                {running
                  ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Menjalankan {testCases.length} Test Case...</>
                  : <>▶️ Run All Test Cases ({testCases.length})</>}
              </button>

              {/* Results */}
              {runResults && (
                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{ padding: "14px 16px", borderBottom: "1px solid " + C.border, background: C.bgInput, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", gap: 16 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: C.textDark }}>Total: {runResults.summary.total}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: C.success }}>✓ Pass: {runResults.summary.passed}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: C.error }}>✗ Fail: {runResults.summary.failed}</div>
                    </div>
                    <button onClick={handleExportRunResults}
                      style={{ background: C.successBg, border: "1px solid rgba(46,125,50,0.3)", borderRadius: 6, padding: "6px 12px", color: C.success, fontSize: 12, cursor: "pointer", fontWeight: 600 }}>
                      📊 Export Hasil
                    </button>
                  </div>

                  <div style={{ maxHeight: 400, overflowY: "auto" }}>
                    {runResults.results.map((r, i) => (
                      <div key={i} style={{ padding: "12px 16px", borderBottom: i < runResults.results.length - 1 ? "1px solid " + C.border : "none" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{
                              fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 4,
                              background: r.pass ? C.successBg : C.errorBg,
                              color: r.pass ? C.success : C.error,
                            }}>{r.pass ? "PASS" : "FAIL"}</span>
                            <span style={{ fontSize: 13, fontWeight: 700, color: C.textDark }}>{r.tcId}</span>
                            <span style={{ fontSize: 11, color: C.textMuted }}>{r.method}</span>
                          </div>
                          <span style={{ fontSize: 11, color: C.textMuted }}>{r.responseTime}ms · HTTP {r.actualHttpStatus ?? "N/A"}</span>
                        </div>
                        <div style={{ fontSize: 12, color: C.textMid, marginBottom: 3 }}>{r.scenario}</div>
                        <div style={{ fontSize: 11, color: r.pass ? C.textMuted : C.error, fontFamily: "monospace" }}>{r.notes}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── REPORT GENERATOR (fitur baru) ────────────────── */}
          {/* ══════════════════════════════════════════════════ */}
          {isReportGen && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 760 }}>

              {/* Input Panel */}
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Pilih Report</div>

                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>🗂️ Report Type</div>
                  <select
                    value={rgReportType}
                    onChange={(e) => setRgReportType(e.target.value)}
                    style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}
                  >
                    {REPORT_TYPES.map((rt) => (
                      <option key={rt.id} value={rt.id}>{rt.label}</option>
                    ))}
                  </select>
                  {!rgCurrentMeta.hasCheck && !rgCurrentMeta.hasGenerate && (
                    <div style={{ fontSize: 11, color: C.warning, marginTop: 4 }}>⚠️ Cek Database & Generate Report belum dikonfigurasi untuk report type ini.</div>
                  )}
                </div>

                {rgCurrentMeta.needsScriptSelection && (
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>📜 Pilih Script (.sh)</div>
                    <select
                      value={rgScriptFile}
                      onChange={(e) => setRgScriptFile(e.target.value)}
                      disabled={rgLoadingScripts}
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: rgLoadingScripts ? "not-allowed" : "pointer" }}
                    >
                      <option value="">
                        {rgLoadingScripts ? "Memuat daftar script dari server..." : rgScriptOptions.length === 0 ? "Tidak ada script ditemukan" : "-- Pilih script --"}
                      </option>
                      {rgScriptOptions.map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Folder ini punya beberapa script — pilih dulu yang mau dieksekusi via Generate Report.</div>
                  </div>
                )}

                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Filter Data (isi salah satu atau lebih)</div>

                <div style={{ display: "grid", gridTemplateColumns: rgCurrentMeta.claimSearch ? "1fr 1fr 1fr" : "1fr 1fr", gap: 14 }}>
                  {/* Business Date */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>📅 Business Date</div>
                    <input
                      type="date"
                      value={rgBusinessDate}
                      onChange={(e) => setRgBusinessDate(e.target.value)}
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>
                      {rgCurrentMeta.checkOnlyDate && `ℹ️ Wajib diisi — cek database HANYA berdasarkan kolom ${rgCurrentMeta.checkDateColumn}`}
                      {!rgCurrentMeta.checkOnlyDate && rgCurrentMeta.dateMode === "h1" && "ℹ️ Wajib diisi — parameter script = H+1 dari tanggal ini"}
                      {!rgCurrentMeta.checkOnlyDate && rgCurrentMeta.dateMode === "h0" && "ℹ️ Wajib diisi — parameter script = H0 (tanggal ini apa adanya)"}
                      {!rgCurrentMeta.checkOnlyDate && rgCurrentMeta.dateMode === "server" && "ℹ️ Script ini tidak pakai parameter tanggal — otomatis ikut tanggal server"}
                      {!rgCurrentMeta.checkOnlyDate && !rgCurrentMeta.dateMode && "Dipakai untuk cek database saja"}
                    </div>
                  </div>

                  {/* Ref Number */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>🔢 Ref Number</div>
                    <input
                      type="text"
                      value={rgRefNumber}
                      onChange={(e) => setRgRefNumber(e.target.value)}
                      placeholder="Masukkan ref number"
                      disabled={rgCurrentMeta.checkOnlyDate}
                      style={{ width: "100%", background: rgCurrentMeta.checkOnlyDate ? C.border : C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: rgCurrentMeta.checkOnlyDate ? "not-allowed" : "text" }}
                    />
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>
                      {rgCurrentMeta.checkOnlyDate ? "Tidak dipakai untuk report type ini" : "Contoh: 000000000050"}
                    </div>
                  </div>

                  {/* Registration Number — hanya untuk report berbasis tabel CLAIM */}
                  {rgCurrentMeta.claimSearch && (
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>🧾 Registration Number</div>
                      <input
                        type="text"
                        value={rgRegistrationNumber}
                        onChange={(e) => setRgRegistrationNumber(e.target.value)}
                        placeholder="Masukkan registration number"
                        style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                      />
                      <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Filter khusus tabel CLAIM</div>
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                  <button onClick={handleRgClear}
                    style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "6px 16px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>
                    Clear All
                  </button>
                </div>
              </div>

              {rgError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {rgError}</div>}

              {/* Action Buttons */}
              <div style={{ display: "flex", gap: 10 }}>
                {(() => {
                  const checkDisabled = rgChecking || rgGenerating || !rgCurrentMeta.hasCheck;
                  return (
                    <button onClick={handleRgCheck} disabled={checkDisabled}
                      title={!rgCurrentMeta.hasCheck ? "Cek Database belum dikonfigurasi untuk report type ini" : undefined}
                      style={{
                        flex: 1, background: checkDisabled ? "#CBD5E1" : C.bgCard,
                        border: "1px solid " + (checkDisabled ? "#CBD5E1" : C.blueBorder),
                        borderRadius: 10, padding: "12px 20px", color: checkDisabled ? "#94A3B8" : C.blue,
                        fontSize: 13, fontWeight: 600, cursor: checkDisabled ? "not-allowed" : "pointer",
                        display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                      }}>
                      {rgChecking ? <><div style={{ width: 12, height: 12, border: "2px solid #94A3B8", borderTopColor: C.blue, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Mengecek...</> : "🔍 Cek Data di Database"}
                    </button>
                  );
                })()}

                {(() => {
                  const generateDisabled = rgGenerating || rgChecking || !rgCurrentMeta.hasGenerate || (rgCurrentMeta.needsScriptSelection && !rgScriptFile);
                  return (
                    <button onClick={handleRgGenerate} disabled={generateDisabled}
                      title={!rgCurrentMeta.hasGenerate ? "Generate Report belum dikonfigurasi untuk report type ini" : (rgCurrentMeta.needsScriptSelection && !rgScriptFile) ? "Pilih script dulu di atas" : undefined}
                      style={{
                        flex: 1,
                        background: generateDisabled ? "#CBD5E1" : "linear-gradient(135deg, #00695C, #00897B)",
                        border: "none", borderRadius: 10, padding: "12px 20px",
                        color: generateDisabled ? "#94A3B8" : "#fff",
                        fontSize: 13, fontWeight: 700, cursor: generateDisabled ? "not-allowed" : "pointer",
                        display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                        boxShadow: generateDisabled ? "none" : "0 4px 14px rgba(0,137,123,0.35)",
                      }}>
                      {rgGenerating ? <><div style={{ width: 12, height: 12, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Generating...</> : "🗂️ Generate Report"}
                    </button>
                  );
                })()}
              </div>

              {/* Check Result (preview) */}
              {rgCheckResult && (
                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{
                    fontSize: 13, fontWeight: 600,
                    color: rgCheckResult.found ? C.success : C.error,
                    marginBottom: 8,
                  }}>
                    {rgCheckResult.message}
                  </div>
                  {rgCheckResult.found && rgCheckResult.sample?.length > 0 && (
                    <div style={{ fontSize: 11, color: C.textMuted, fontFamily: "monospace", background: C.bgInput, padding: 10, borderRadius: 8, overflowX: "auto" }}>
                      <pre style={{ margin: 0 }}>{JSON.stringify(rgCheckResult.sample[0], null, 2)}</pre>
                    </div>
                  )}
                </div>
              )}

              {/* Generate Result (step-by-step progress) */}
              {rgGenResult && (
                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{
                    padding: "14px 16px", borderBottom: "1px solid " + C.border,
                    background: rgGenResult.success ? C.successBg : C.errorBg,
                  }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: rgGenResult.success ? C.success : C.error }}>
                      {rgGenResult.success ? "✅ " : "❌ "}{rgGenResult.message}
                    </div>
                  </div>

                  {rgGenResult.steps && (
                    <div>
                      {rgGenResult.steps.map((step, i) => (
                        <div key={i} style={{ padding: "12px 16px", borderBottom: i < rgGenResult.steps.length - 1 ? "1px solid " + C.border : "none" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                            <span style={{
                              fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 4,
                              background: step.status === "success" ? C.successBg : step.status === "failed" ? C.errorBg : C.infoBg,
                              color: step.status === "success" ? C.success : step.status === "failed" ? C.error : C.info,
                            }}>
                              {step.status === "success" ? "✓ DONE" : step.status === "failed" ? "✗ FAILED" : "⏳ RUNNING"}
                            </span>
                            <span style={{ fontSize: 13, fontWeight: 600, color: C.textDark }}>{step.step}</span>
                          </div>
                          {step.detail && <div style={{ fontSize: 12, color: C.textMuted, marginLeft: 4 }}>{step.detail}</div>}
                          {step.stdout && (
                            <div style={{ marginTop: 6, fontSize: 11, fontFamily: "monospace", background: C.bgInput, padding: 8, borderRadius: 6, color: C.textMid, maxHeight: 150, overflowY: "auto", whiteSpace: "pre-wrap" }}>
                              {step.stdout}
                            </div>
                          )}
                          {step.stderr && (
                            <div style={{ marginTop: 6, fontSize: 11, fontFamily: "monospace", background: C.errorBg, padding: 8, borderRadius: 6, color: C.error, maxHeight: 150, overflowY: "auto", whiteSpace: "pre-wrap" }}>
                              {step.stderr}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Info box - konfigurasi */}
              <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "10px 14px", fontSize: 11, color: C.info, lineHeight: 1.6 }}>
                ℹ️ Pastikan <code>.env</code> sudah diisi: <strong>MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE</strong> untuk cek database, dan <strong>SSH_HOST, SSH_USER, SSH_PASSWORD</strong> untuk eksekusi Start.sh di server report.
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── CLAIM ONLINE ECP (fitur baru) ────────────────── */}
          {/* ══════════════════════════════════════════════════ */}
          {isClaimOnline && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 760 }}>

              {/* Input Panel */}
              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Data Pengajuan Claim</div>

                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                    📑 Jenis Klaim <span style={{ color: C.error, fontSize: 11 }}>*Wajib</span>
                  </div>
                  <select
                    value={coClaimType}
                    onChange={(e) => setCoClaimType(e.target.value)}
                    style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}
                  >
                    {CLAIM_TYPES.map((ct) => (
                      <option key={ct.id} value={ct.id}>{ct.label}</option>
                    ))}
                  </select>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  {/* Card Number / PAN — Wajib */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      💳 Card Number / PAN <span style={{ color: C.error, fontSize: 11 }}>*Wajib</span>
                    </div>
                    <input
                      type="text"
                      value={coCardNumber}
                      onChange={(e) => setCoCardNumber(e.target.value)}
                      placeholder="Masukkan card number / PAN"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>

                  {/* Ref Number — Wajib */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      🔢 Ref Number <span style={{ color: C.error, fontSize: 11 }}>*Wajib</span>
                    </div>
                    <input
                      type="text"
                      value={coRefNumber}
                      onChange={(e) => setCoRefNumber(e.target.value)}
                      placeholder="Masukkan ref number"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>

                  {/* Acquirer — Wajib */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      🏦 Acquirer <span style={{ color: C.error, fontSize: 11 }}>*Wajib</span>
                    </div>
                    <input
                      type="text"
                      value={coAcquirer}
                      onChange={(e) => setCoAcquirer(e.target.value)}
                      placeholder="Contoh: BRI, BNI, MDR, BTN"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>

                  {/* Terminal ID — Opsional */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      🖥️ Terminal ID <span style={{ color: C.textMuted, fontSize: 11 }}>Opsional</span>
                    </div>
                    <input
                      type="text"
                      value={coTerminalId}
                      onChange={(e) => setCoTerminalId(e.target.value)}
                      placeholder="Masukkan terminal ID"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>

                  {/* Amount — Opsional */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      💵 Amount <span style={{ color: C.textMuted, fontSize: 11 }}>Opsional</span>
                    </div>
                    <input
                      type="text"
                      value={coAmount}
                      onChange={(e) => setCoAmount(e.target.value)}
                      placeholder="Masukkan amount"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>

                  {/* Issuer — Opsional */}
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6, display: "flex", alignItems: "center", gap: 5 }}>
                      🏛️ Issuer <span style={{ color: C.textMuted, fontSize: 11 }}>Opsional</span>
                    </div>
                    <input
                      type="text"
                      value={coIssuer}
                      onChange={(e) => setCoIssuer(e.target.value)}
                      placeholder="Masukkan issuer"
                      style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                    />
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                  <button onClick={() => { setCoClaimType(CLAIM_TYPES[0].id); setCoCardNumber(""); setCoTerminalId(""); setCoRefNumber(""); setCoAmount(""); setCoAcquirer(""); setCoIssuer(""); setCoError(""); }}
                    style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "6px 16px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>
                    Clear All
                  </button>
                </div>
              </div>

              {coError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {coError}</div>}

              <div style={{ display: "flex", gap: 10 }}>
                <button disabled
                  title="Menunggu detail alur/flow Claim Online ECP dari FSD"
                  style={{
                    flex: 1, background: "#CBD5E1", border: "none", borderRadius: 10, padding: "14px 20px",
                    color: "#94A3B8", fontSize: 14, fontWeight: 700, cursor: "not-allowed",
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                  }}>
                  🔍 Cek Data di Database
                </button>

                <button disabled
                  title="Menunggu detail alur/flow Claim Online ECP dari FSD"
                  style={{
                    flex: 1, background: "#CBD5E1", border: "none", borderRadius: 10, padding: "14px 20px",
                    color: "#94A3B8", fontSize: 14, fontWeight: 700, cursor: "not-allowed",
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                  }}>
                  📤 Eksekusi Klaim
                </button>
              </div>

              <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "10px 14px", fontSize: 11, color: C.info, lineHeight: 1.6 }}>
                ℹ️ Data di atas akan dicek ke tabel <strong>BRI_TARIK_TUNAI, BRI_NON_TUNAI, BNI_TARIK_TUNAI, BNI_NON_TUNAI, MDR_TARIK_TUNAI, MDR_NON_TUNAI, BTN_TARIK_TUNAI, BTN_NON_TUNAI</strong>.
                Tombol "Cek Data di Database" dan "Eksekusi Klaim" masih nonaktif — menunggu detail alur/flow pengajuan Claim Online ECP dari FSD (termasuk cara login &amp; submit ke <code>ClaimOnlineAtmc</code>).
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── PERFORMANCE TEST (fitur baru) ────────────────── */}
          {/* ══════════════════════════════════════════════════ */}
          {isPerfTest && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 820 }}>

              {/* Mode Tabs */}
              <div style={{ display: "flex", gap: 4, background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 4, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <button onClick={() => { setPerfMode("api"); setPerfResult(null); setPerfError(""); }}
                  style={{ ...tabStyle(perfMode === "api"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                  ▶️ API Performance
                </button>
                <button onClick={() => { setPerfMode("reportgen"); setPerfResult(null); setPerfError(""); }}
                  style={{ ...tabStyle(perfMode === "reportgen"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                  🗂️ Report ATMC Performance
                </button>
              </div>

              {/* ── Mode: API Performance ── */}
              {perfMode === "api" && (
                <>
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Konfigurasi Load Test</div>

                    <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 14, marginBottom: 14 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Base URL</div>
                        <input value={perfBaseUrl} onChange={(e) => setPerfBaseUrl(e.target.value)}
                          placeholder="Contoh: https://api-sit.jalin.co.id"
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Method</div>
                        <select value={perfMethod} onChange={(e) => setPerfMethod(e.target.value)}
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}>
                          <option>GET</option><option>POST</option><option>PUT</option><option>DELETE</option><option>PATCH</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ marginBottom: 14 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Endpoint Path</div>
                      <input value={perfPath} onChange={(e) => setPerfPath(e.target.value)}
                        placeholder="Contoh: /api/v1/jalin-fast/network/sign-off"
                        style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                    </div>

                    {["POST", "PUT", "PATCH"].includes(perfMethod) && (
                      <div style={{ marginBottom: 14 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Request Body (JSON, opsional)</div>
                        <textarea value={perfBody} onChange={(e) => setPerfBody(e.target.value)} rows={4}
                          placeholder='{"key": "value"}'
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "monospace", resize: "vertical" }} />
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Concurrency</div>
                        <input type="number" min="1" max="50" value={perfConcurrency} onChange={(e) => setPerfConcurrency(e.target.value)}
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Jumlah request bersamaan (maks 50)</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Total Requests</div>
                        <input type="number" min="1" max="500" value={perfTotalRequests} onChange={(e) => setPerfTotalRequests(e.target.value)}
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>Total request dikirim (maks 500)</div>
                      </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                      <button onClick={handlePerfClear}
                        style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "6px 16px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>
                        Clear All
                      </button>
                    </div>
                  </div>

                  {perfError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {perfError}</div>}

                  <button onClick={handlePerfApiRun} disabled={perfRunning}
                    style={{
                      background: perfRunning ? "#CBD5E1" : "linear-gradient(135deg, #F57F17, #F9A825)",
                      border: "none", borderRadius: 10, padding: "14px 20px",
                      color: perfRunning ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 700, cursor: perfRunning ? "not-allowed" : "pointer",
                      display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                      boxShadow: perfRunning ? "none" : "0 4px 16px rgba(249,168,37,0.35)",
                    }}>
                    {perfRunning
                      ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Menjalankan Load Test...</>
                      : <>⚡ Run Performance Test</>}
                  </button>
                </>
              )}

              {/* ── Mode: Report ATMC Performance ── */}
              {perfMode === "reportgen" && (
                <>
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Konfigurasi Performance Test</div>

                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Report Type</div>
                      <select value={perfReportType} onChange={(e) => setPerfReportType(e.target.value)}
                        style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: "pointer" }}>
                        {REPORT_TYPES.map((rt) => <option key={rt.id} value={rt.id}>{rt.label}</option>)}
                      </select>
                      {!perfCurrentMeta.hasGenerate && (
                        <div style={{ fontSize: 11, color: C.warning, marginTop: 4 }}>⚠️ Generate Report belum dikonfigurasi untuk report type ini — performance test tidak bisa dijalankan.</div>
                      )}
                    </div>

                    {perfCurrentMeta.needsScriptSelection && (
                      <div style={{ marginBottom: 16 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Pilih Script (.sh)</div>
                        <select value={perfScriptFile} onChange={(e) => setPerfScriptFile(e.target.value)} disabled={perfLoadingScripts}
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", cursor: perfLoadingScripts ? "not-allowed" : "pointer" }}>
                          <option value="">
                            {perfLoadingScripts ? "Memuat daftar script..." : perfScriptOptions.length === 0 ? "Tidak ada script ditemukan" : "-- Pilih script --"}
                          </option>
                          {perfScriptOptions.map((f) => <option key={f} value={f}>{f}</option>)}
                        </select>
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: perfCurrentMeta.claimSearch ? "1fr 1fr 1fr" : "1fr 1fr", gap: 14 }}>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Business Date</div>
                        <input type="date" value={perfBusinessDate} onChange={(e) => setPerfBusinessDate(e.target.value)}
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Ref Number</div>
                        <input type="text" value={perfRefNumber} onChange={(e) => setPerfRefNumber(e.target.value)}
                          placeholder="Masukkan ref number"
                          style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                      </div>
                      {perfCurrentMeta.claimSearch && (
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Registration Number</div>
                          <input type="text" value={perfRegistrationNumber} onChange={(e) => setPerfRegistrationNumber(e.target.value)}
                            placeholder="Masukkan registration number"
                            style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                        </div>
                      )}
                    </div>

                    <div style={{ marginTop: 14 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 }}>Jumlah Iterasi</div>
                      <input type="number" min="1" max="5" value={perfIterations} onChange={(e) => setPerfIterations(e.target.value)}
                        style={{ width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }} />
                      <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>⚠️ Maks 5x — tiap iterasi benar-benar mengeksekusi script report di server produksi via SSH.</div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                      <button onClick={handlePerfClear}
                        style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "6px 16px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>
                        Clear All
                      </button>
                    </div>
                  </div>

                  {perfError && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {perfError}</div>}

                  <button onClick={handlePerfReportRun} disabled={perfRunning || !perfCurrentMeta.hasGenerate}
                    style={{
                      background: (perfRunning || !perfCurrentMeta.hasGenerate) ? "#CBD5E1" : "linear-gradient(135deg, #F57F17, #F9A825)",
                      border: "none", borderRadius: 10, padding: "14px 20px",
                      color: (perfRunning || !perfCurrentMeta.hasGenerate) ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 700,
                      cursor: (perfRunning || !perfCurrentMeta.hasGenerate) ? "not-allowed" : "pointer",
                      display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                      boxShadow: (perfRunning || !perfCurrentMeta.hasGenerate) ? "none" : "0 4px 16px rgba(249,168,37,0.35)",
                    }}>
                    {perfRunning
                      ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Menjalankan...</>
                      : <>⚡ Run Performance Test</>}
                  </button>
                </>
              )}

              {/* ── Results: API mode ── */}
              {perfResult && perfResult.mode === "api" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
                    {[
                      { label: "Total Requests", value: perfResult.totalRequests, color: C.blue },
                      { label: "Success", value: perfResult.successCount, color: C.success },
                      { label: "Failed", value: perfResult.failCount, color: C.error },
                      { label: "Req/sec", value: perfResult.requestsPerSecond, color: C.warning },
                      { label: "Avg Latency", value: perfResult.latency.avg + " ms", color: C.textDark },
                      { label: "P95 Latency", value: perfResult.latency.p95 + " ms", color: C.textDark },
                    ].map((s, i) => (
                      <div key={i} style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                        <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.value}</div>
                        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>{s.label}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)", fontSize: 12, color: C.textMid }}>
                    <strong>{perfResult.method}</strong> {perfResult.url} — durasi total {perfResult.overallDurationMs}ms, concurrency {perfResult.concurrency}, min {perfResult.latency.min}ms / max {perfResult.latency.max}ms
                  </div>

                  {perfResult.failCount > 0 && (() => {
                    const groups = {};
                    perfResult.results.filter((r) => !r.success).forEach((r) => {
                      const key = (r.status ? "HTTP " + r.status : "Request error") + (r.error ? ": " + r.error : "");
                      groups[key] = (groups[key] || 0) + 1;
                    });
                    return (
                      <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 12, padding: 14 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: C.error, marginBottom: 8 }}>⚠️ Rincian {perfResult.failCount} Request Gagal</div>
                        {Object.entries(groups).map(([msg, count], i) => (
                          <div key={i} style={{ fontSize: 12, color: C.error, fontFamily: "monospace", marginBottom: 4 }}>
                            {count}x — {msg}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* ── Results: Report ATMC mode ── */}
              {perfResult && perfResult.mode === "reportgen" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
                    {[
                      { label: "Iterasi", value: perfResult.iterations, color: C.blue },
                      { label: "Avg Cek DB", value: perfResult.summary.dbCheck.avg + " ms", color: C.textDark },
                      { label: "Avg SSH Execute", value: perfResult.summary.sshExecute.avg + " ms", color: C.textDark },
                      { label: "Avg Total", value: perfResult.summary.total.avg + " ms", color: C.warning },
                      { label: "Min Total", value: perfResult.summary.total.min + " ms", color: C.success },
                      { label: "Max Total", value: perfResult.summary.total.max + " ms", color: C.error },
                    ].map((s, i) => (
                      <div key={i} style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                        <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.value}</div>
                        <div style={{ fontSize: 11, color: C.textMuted, marginTop: 2 }}>{s.label}</div>
                      </div>
                    ))}
                  </div>

                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ padding: "10px 16px", borderBottom: "1px solid " + C.border, background: C.bgInput, fontSize: 12, fontWeight: 700, color: C.textMuted, textTransform: "uppercase" }}>
                      Detail per Iterasi — {perfResult.scriptPath}{perfResult.scriptArg ? " " + perfResult.scriptArg : ""}
                    </div>
                    {perfResult.runs.map((r) => (
                      <div key={r.iteration} style={{ padding: "10px 16px", borderBottom: r.iteration < perfResult.runs.length ? "1px solid " + C.border : "none", display: "flex", gap: 16, fontSize: 12, alignItems: "center" }}>
                        <span style={{ fontWeight: 700, color: C.textDark, minWidth: 60 }}>#{r.iteration}</span>
                        <span style={{ color: C.textMid }}>Cek DB: {r.dbCheckTimeMs}ms{r.dbFound === false ? " (tidak ditemukan)" : ""}</span>
                        <span style={{ color: C.textMid }}>SSH Execute: {r.sshExecTimeMs}ms</span>
                        <span style={{
                          fontWeight: 700, padding: "2px 8px", borderRadius: 4,
                          background: r.sshExitCode === 0 ? C.successBg : C.errorBg,
                          color: r.sshExitCode === 0 ? C.success : C.error,
                        }}>
                          {r.sshExitCode === 0 ? "✓ exit 0" : `✗ exit ${r.sshExitCode ?? "?"}`}
                        </span>
                        {r.sshError && <span style={{ color: C.error, fontFamily: "monospace" }}>{r.sshError}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── DUMMY DATA GENERATOR (fitur baru) ────────────── */}
          {/* ══════════════════════════════════════════════════ */}
          {isDummyData && <DummyDataGenerator logActivity={logActivity} />}

          {/* ══════════════════════════════════════════════════ */}
          {/* ── MONITORING TIKET JIRA (Kanban board, near real-time) ── */}
          {/* ══════════════════════════════════════════════════ */}
          {isJiraRecap && <JiraMonitor />}

          {/* ── DB ANALYST (struktur, topologi, alur data, lineage kolom) ── */}
          {isDbAnalyst && <DbAnalyst logActivity={logActivity} renderMarkdown={renderOutput} />}

          {/* ── FEATURE VIEW (Generator biasa) ── */}
          {activeMenu !== "dashboard" && !isApiRunner && !isReportGen && !isClaimOnline && !isPerfTest && !isDummyData && !isJiraRecap && !isDbAnalyst && currentFeature && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, height: "calc(100vh - 140px)" }}>

              <div style={{ display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
                {activeMenu === "sql" && (
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.06)", flexShrink: 0 }}>
                    <div style={{ padding: "8px 14px", borderBottom: "1px solid " + C.border, background: C.bgInput, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: C.textMuted, textTransform: "uppercase", letterSpacing: "0.06em" }}>🗄️ Kredensial Database</span>
                      {sqlSchema && <button onClick={resetSqlConnection} style={{ background: "transparent", border: "none", color: C.textMuted, cursor: "pointer", fontSize: 11 }}>Putuskan</button>}
                    </div>
                    {sqlSchema ? (
                      <div style={{ padding: "10px 14px", fontSize: 12, color: C.success, background: C.successBg }}>
                        ✓ Terhubung ke <strong>{sqlEngine === "mysql" ? sqlDatabase : sqlServiceName}</strong> @ {sqlHost} — {sqlSchema.tableCount} tabel terbaca (hanya struktur, bukan isi data).
                      </div>
                    ) : (
                      <div style={{ padding: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <select value={sqlEngine} onChange={(e) => { setSqlEngine(e.target.value); setSqlPort(SQL_ENGINES.find((en) => en.id === e.target.value).port); }} style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }}>
                          {SQL_ENGINES.map((en) => <option key={en.id} value={en.id}>{en.label}</option>)}
                        </select>
                        <input value={sqlHost} onChange={(e) => setSqlHost(e.target.value)} placeholder="Host" autoComplete="off" style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <input value={sqlPort} onChange={(e) => setSqlPort(e.target.value)} placeholder="Port" autoComplete="off" style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <input value={sqlEngine === "mysql" ? sqlDatabase : sqlServiceName} onChange={(e) => sqlEngine === "mysql" ? setSqlDatabase(e.target.value) : setSqlServiceName(e.target.value)} placeholder={sqlEngine === "mysql" ? "Nama database" : "Service name (mis. ORCLPDB1)"} autoComplete="off" style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <input value={sqlUser} onChange={(e) => setSqlUser(e.target.value)} placeholder="Username" autoComplete="off" style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <input type="password" value={sqlPassword} onChange={(e) => setSqlPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleSqlConnect()} placeholder="Password" autoComplete="new-password" style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <input value={sqlTableFilter} onChange={(e) => setSqlTableFilter(e.target.value)} placeholder="Filter tabel (opsional, pisahkan koma)" autoComplete="off" style={{ gridColumn: "1 / 2", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 10px", fontSize: 12, color: C.textDark, outline: "none", fontFamily: "inherit", minWidth: 0 }} />
                        <button onClick={handleSqlConnect} disabled={sqlConnecting}
                          style={{ background: sqlConnecting ? C.border : C.blue, border: "none", borderRadius: 6, padding: "6px 12px", color: "#fff", fontSize: 12, fontWeight: 600, cursor: sqlConnecting ? "not-allowed" : "pointer" }}>
                          {sqlConnecting ? "Menghubungkan..." : "Hubungkan →"}
                        </button>
                        <div style={{ gridColumn: "1 / -1", fontSize: 11, color: C.textMuted }}>🔒 Kredensial hanya dipakai untuk membaca struktur tabel, tidak disimpan di browser maupun server.</div>
                      </div>
                    )}
                  </div>
                )}
                {activeMenu !== "sql" && <div style={{ display: "flex", gap: 4, background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 4, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  {INPUT_MODES.map((mode) => (
                    <button key={mode.id} onClick={() => { setInputMode(mode.id); setError(""); setInfo(""); }}
                      style={{ ...tabStyle(inputMode === mode.id), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                      {mode.icon} {mode.label}
                    </button>
                  ))}
                </div>}

                {inputMode === "jira" && activeMenu !== "sql" && (
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ fontSize: 12, color: C.textMuted, marginBottom: 8 }}>Masukkan <strong style={{ color: C.textDark }}>Issue Key</strong> atau <strong style={{ color: C.textDark }}>link Jira</strong>:</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input value={jiraInput} onChange={(e) => setJiraInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleJiraFetch()}
                        placeholder="PROJ-123 atau https://company.atlassian.net/browse/PROJ-123"
                        style={{ flex: 1, background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "8px 12px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit" }}
                      />
                      <button onClick={handleJiraFetch} disabled={fetching}
                        style={{ background: fetching ? C.border : C.blue, border: "none", borderRadius: 8, padding: "8px 16px", color: "#fff", fontSize: 13, fontWeight: 600, cursor: fetching ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}>
                        {fetching ? "Fetching..." : "Fetch →"}
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: C.textMuted, marginTop: 8 }}>⚠️ Pastikan JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN sudah diisi di file .env</div>
                  </div>
                )}

                {inputMode === "file" && activeMenu !== "sql" && (
                  <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 10, padding: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                    <div style={{ fontSize: 12, color: C.textMuted, marginBottom: 10 }}>Upload file <strong style={{ color: C.textDark }}>FSD / TSD / dokumen requirement</strong>:</div>
                    <div onClick={() => fileRef.current?.click()}
                      style={{ border: "2px dashed " + C.borderLight, borderRadius: 10, padding: "24px 16px", textAlign: "center", cursor: "pointer", transition: "all 0.15s", background: C.bgInput }}
                      onMouseEnter={(e) => { e.currentTarget.style.borderColor = C.blue; e.currentTarget.style.background = C.blueGlow; }}
                      onMouseLeave={(e) => { e.currentTarget.style.borderColor = C.borderLight; e.currentTarget.style.background = C.bgInput; }}
                    >
                      <div style={{ fontSize: 28, marginBottom: 8 }}>📄</div>
                      <div style={{ fontSize: 13, color: C.textDark, fontWeight: 500 }}>{uploading ? "Membaca file..." : "Klik untuk pilih file"}</div>
                      <div style={{ fontSize: 11, color: C.textMuted, marginTop: 4 }}>PDF, DOCX, TXT — maks 10MB</div>
                    </div>
                    <input ref={fileRef} type="file" accept={currentFeature.acceptFiles} onChange={handleFileUpload} style={{ display: "none" }} />
                    {fileInfo && (
                      <div style={{ marginTop: 10, background: C.successBg, border: "1px solid rgba(46,125,50,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.success }}>
                        📄 {fileInfo.name} — {fileInfo.words} kata ({fileInfo.chars} karakter)
                      </div>
                    )}
                  </div>
                )}

                {info && <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.info }}>{info}</div>}

                <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", flex: 1, display: "flex", flexDirection: "column", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                  <div style={{ padding: "10px 14px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center", background: C.bgInput }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: C.textMuted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{activeMenu === "sql" ? "Data yang dibutuhkan" : inputMode !== "manual" ? "Preview Konten" : "Input"}</span>
                    <button onClick={handleClear} style={{ background: "transparent", border: "none", color: C.textMuted, cursor: "pointer", fontSize: 11 }}>Clear</button>
                  </div>
                  <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder={currentFeature.placeholder}
                    style={{ flex: 1, background: "transparent", border: "none", padding: 14, color: C.textDark, fontSize: 13, lineHeight: 1.75, resize: "none", outline: "none", fontFamily: "inherit" }}
                  />
                </div>

                {error && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.error }}>⚠️ {error}</div>}

                <button onClick={handleGenerate} disabled={loading}
                  style={{ background: loading ? "#CBD5E1" : "linear-gradient(135deg, #1565C0, #1976D2)", border: "none", borderRadius: 10, padding: "13px 20px", color: loading ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: loading ? "none" : "0 4px 16px rgba(25,118,210,0.35)", transition: "all 0.15s" }}>
                  {loading ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Generating...</> : currentFeature.buttonLabel}
                </button>
              </div>

              <div style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
                <div style={{ padding: "10px 14px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center", background: C.bgInput }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: C.textMuted, textTransform: "uppercase", letterSpacing: "0.06em" }}>Output</span>
                  {output && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button onClick={handleCopy}
                        style={{ background: copied ? C.successBg : C.blueGlow, border: "1px solid " + (copied ? "rgba(46,125,50,0.3)" : C.blueBorder), borderRadius: 6, padding: "4px 10px", color: copied ? C.success : C.blue, fontSize: 11, cursor: "pointer", fontWeight: 500 }}>
                        {copied ? "✓ Copied!" : "Copy"}
                      </button>
                      <button onClick={handleExportExcel}
                        style={{ background: C.successBg, border: "1px solid rgba(46,125,50,0.3)", borderRadius: 6, padding: "4px 10px", color: C.success, fontSize: 11, cursor: "pointer", fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                        📊 Export Excel
                      </button>
                    </div>
                  )}
                </div>
                <div style={{ flex: 1, overflowY: "auto", padding: 16 }}>
                  {!output && !loading && (
                    <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
                      <div style={{ fontSize: 40, marginBottom: 12, opacity: 0.15 }}>🤖</div>
                      <div style={{ fontSize: 14, color: C.textMuted }}>Output akan muncul di sini</div>
                      <div style={{ fontSize: 12, color: C.textMuted, marginTop: 6, opacity: 0.7 }}>Isi input dan klik Generate</div>
                    </div>
                  )}
                  {loading && (
                    <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12 }}>
                      <div style={{ width: 32, height: 32, border: "3px solid " + C.border, borderTopColor: C.blue, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
                      <div style={{ fontSize: 13, color: C.textMuted }}>AI Agent sedang berpikir...</div>
                    </div>
                  )}
                  {output && !loading && <div style={{ fontSize: 13, lineHeight: 1.7 }}>{activeMenu === "sql" ? renderSqlOutput(output) : renderOutput(output)}</div>}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        ::-webkit-scrollbar { width: 6px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #C5D3E5; border-radius: 4px; }
        * { box-sizing: border-box; }
        input::placeholder { color: #8798AF; }
        textarea::placeholder { color: #8798AF; }
      `}</style>
    </div>
  );
}
