import { useMemo, useState } from "react";
import { C } from "../theme";
import { parseJsonResponse } from "../utils";

// ══════════════════════════════════════════════════════════
// ── DB ANALYST (System Analyst / Database Analyst) ────────
// ══════════════════════════════════════════════════════════
// Membaca metadata database (bukan isi data) lalu menyajikan: struktur/arsitektur, topologi relasi,
// alur data (lapisan + proses trigger/procedure/job), lineage kolom (nilai berasal dari mana),
// temuan desain, dan analisa naratif AI.

export const ROLE_INFO = {
  master:      { label: "Master / Referensi",     color: "#1976D2" },
  transaction: { label: "Transaksi",              color: "#EF6C00" },
  junction:    { label: "Penghubung (M:N)",       color: "#6A1B9A" },
  derived:     { label: "Turunan / Hasil Proses", color: "#00897B" },
  log:         { label: "Log / Audit / Staging",  color: "#78909C" },
  child:       { label: "Detail / Anak",          color: "#0277BD" },
  isolated:    { label: "Terisolasi",             color: "#90A4AE" },
};

export const SOURCE_KIND = {
  foreign_key: { label: "Foreign Key",       color: "#1976D2" },
  inferred:    { label: "Relasi Tersirat",   color: "#5C6BC0" },
  generated:   { label: "Auto/Identity",     color: "#6A1B9A" },
  sequence:    { label: "Sequence",          color: "#6A1B9A" },
  computed:    { label: "Kolom Terhitung",   color: "#00838F" },
  trigger:     { label: "Trigger",           color: "#C62828" },
  process:     { label: "Procedure/Job",     color: "#00897B" },
  default:     { label: "Default DB",        color: "#8D6E63" },
  input:       { label: "Input Aplikasi",    color: "#78909C" },
};

const SEVERITY = {
  high:   { label: "Tinggi", color: "#C62828" },
  medium: { label: "Sedang", color: "#EF6C00" },
  low:    { label: "Rendah", color: "#0277BD" },
  info:   { label: "Info",   color: "#78909C" },
};

const AI_SYSTEM_PROMPT = `You are a senior System Analyst and Database Analyst.
You receive metadata extracted from a live database (tables with role/level/row estimates, columns, relations, triggers/procedures/views/jobs with what they read and write, column lineage, and automatic findings). No row data is included.
Write the analysis in Indonesian using markdown headings (# and ##), bullet lists and tables. Sections:
# Ringkasan Arsitektur — purpose of the database (infer the business domain), size, style (normalized/denormalized, OLTP/reporting).
# Modul / Domain Data — group tables into business modules; list core tables per module.
# Topologi Database — master/reference vs transaction vs derived tables, hub tables (most referenced), relation chains.
# Alur Data End-to-End — step by step how data enters (application input), which tables are filled first, how triggers/procedures/jobs move/transform it, and which tables/views are final outputs (reports).
# Sumber Nilai Kolom Penting — markdown table: Tabel | Kolom | Sumber | Keterangan, for key columns (amounts, status, dates, foreign keys, computed fields).
# Temuan & Risiko — design problems (missing PK/FK/index, implicit relations, cycles, untracked writes) with impact.
# Rekomendasi — concrete, prioritized actions; plus QA test focus areas for data validation.
Rules: base every statement on the metadata; when inferring, say "kemungkinan". Never invent tables or columns.`;

const QA_SYSTEM_PROMPT = `You are a senior System Analyst and Database Analyst answering a specific question from a QA tester about a database.
You receive the database metadata (tables with role/level, columns, relations, triggers/procedures/views/jobs with what they read and write, column lineage, findings) and sometimes the full definition of objects mentioned in the question. No row data is included.
Rules:
- Answer in Indonesian, focused on the question; use markdown headings, bullets and tables only when helpful.
- Base every statement on the metadata. If the metadata cannot answer it (e.g. logic lives in the application), say so clearly and suggest how to verify (which table/column to check, which query to run).
- When useful, include SQL in fenced sql code blocks that is valid for the given engine; read-only SELECT unless the tester explicitly asks otherwise.
- Never invent tables or columns.`;

// Pertanyaan siap pakai untuk tester (diisi ke field pertanyaan saat diklik).
export const QA_EXAMPLES = [
  "Dari mana nilai kolom <TABEL>.<KOLOM> berasal dan kapan terisi?",
  "Jika data di tabel <TABEL> berubah, tabel/proses apa saja yang terdampak?",
  "Bagaimana urutan insert data uji yang benar agar tidak melanggar relasi untuk tabel <TABEL>?",
  "Buatkan query validasi untuk memastikan data <TABEL> konsisten dengan tabel referensinya.",
  "Tabel mana yang menyimpan status transaksi dan bagaimana alur perubahan statusnya?",
];

// Konteks untuk pertanyaan spesifik: metadata ringkas + definisi lengkap trigger/view yang disebut di pertanyaan.
export function buildQuestionContext(result, question) {
  const q = question.toUpperCase();
  const mentioned = (name) => {
    const n = String(name || "").toUpperCase();
    if (!n) return false;
    let i = q.indexOf(n);
    while (i >= 0) {
      const before = q[i - 1], after = q[i + n.length];
      if (!/[A-Z0-9_$#]/.test(before || " ") && !/[A-Z0-9_$#]/.test(after || " ")) return true;
      i = q.indexOf(n, i + 1);
    }
    return false;
  };
  const extra = [];
  for (const t of result.meta.triggers || []) if (t.body && (mentioned(t.name) || mentioned(t.table))) extra.push(`-- trigger ${t.name} (${t.timing} ${t.event} ON ${t.table})\n${t.body}`);
  for (const v of result.meta.views || []) if (v.definition && mentioned(v.name)) extra.push(`-- view ${v.name}\n${v.definition}`);
  let ctx = `Engine: ${result.engine}\n\n${result.analysisText}`;
  if (extra.length) ctx += `\n\n## Definisi objek yang disebut di pertanyaan\n${extra.join("\n\n").slice(0, 30000)}`;
  return ctx;
}

const card = { background: C.bgCard, border: "1px solid " + C.border, borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" };
const sectionTitle = { fontSize: 12, fontWeight: 700, color: C.textMuted, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" };
const label = { fontSize: 12, fontWeight: 600, color: C.textMid, marginBottom: 6 };
const inputStyle = { width: "100%", background: C.bgInput, border: "1px solid " + C.border, borderRadius: 8, padding: "10px 14px", color: C.textDark, fontSize: 13, outline: "none", fontFamily: "inherit", boxSizing: "border-box" };
const th = { position: "sticky", top: 0, background: C.bgInput, padding: "7px 10px", textAlign: "left", borderBottom: "1px solid " + C.border, color: C.textMid, fontSize: 11, whiteSpace: "nowrap", zIndex: 1 };
const td = { padding: "6px 10px", borderBottom: "1px solid " + C.border, color: C.textDark, fontSize: 12, verticalAlign: "top" };

const Badge = ({ color, children }) => (
  <span style={{ display: "inline-block", fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 4, background: color + "1A", color, whiteSpace: "nowrap", marginRight: 4, marginBottom: 2 }}>{children}</span>
);

const TABS = [
  { id: "summary",  label: "Ringkasan",     icon: "📊" },
  { id: "structure", label: "Struktur",     icon: "🏛️" },
  { id: "topology", label: "Topologi",      icon: "🕸️" },
  { id: "flow",     label: "Alur Data",     icon: "🔀" },
  { id: "lineage",  label: "Sumber Nilai",  icon: "🧭" },
  { id: "findings", label: "Temuan",        icon: "⚠️" },
  { id: "ai",       label: "Analisa AI",    icon: "🤖" },
  { id: "ask",      label: "Tanya Spesifik", icon: "❓" },
];

// Kumpulan tabel hulu (upstream) / hilir (downstream) dari satu tabel, lewat relasi & proses.
export function traceTable(result, start, direction) {
  const edges = []; // [from(source data), to(target data), via]
  for (const r of result.analysis.relations) if (r.from !== r.to) edges.push([r.to, r.from, `${r.kind === "fk" ? "FK" : "relasi tersirat"} ${r.cols.join("+")}`]);
  for (const p of result.analysis.processes) for (const rd of p.reads) for (const w of p.writes) if (rd !== w) edges.push([rd, w, `${p.kind} ${p.name}`]);
  const seen = new Map([[start, 0]]), steps = [], queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const [src, dst, via] of edges) {
      const [here, next] = direction === "up" ? [dst, src] : [src, dst];
      if (here !== cur) continue;
      steps.push({ from: direction === "up" ? next : cur, to: direction === "up" ? cur : next, via, depth: seen.get(cur) + 1 });
      if (!seen.has(next)) { seen.set(next, seen.get(cur) + 1); queue.push(next); }
    }
  }
  return steps;
}

export function buildMarkdownReport(result, aiText, qaHistory = []) {
  const { analysis, meta } = result;
  const L = [`# Laporan Analisa Database — ${result.database} (${result.engine})`, `Dibuat: ${new Date(result.generatedAt).toLocaleString("id-ID")}`, ""];
  L.push("## Ringkasan", ...Object.entries(analysis.stats).filter(([k]) => k !== "roles").map(([k, v]) => `- ${k}: ${v}`), "");
  L.push("## Tabel", "| Tabel | Peran | Level Alur | Est. Baris | Kolom | Parent | Child |", "|---|---|---|---|---|---|---|");
  for (const t of analysis.tableInfo) L.push(`| ${t.name} | ${ROLE_INFO[t.role]?.label || t.role} | L${t.level} | ${t.rows ?? "-"} | ${t.columnCount} | ${t.parents.join(", ")} | ${t.children.join(", ")} |`);
  L.push("", "## Relasi", "| Child | Kolom | Parent | Kolom Parent | Jenis |", "|---|---|---|---|---|");
  for (const r of analysis.relations) L.push(`| ${r.from} | ${r.cols.join(", ")} | ${r.to} | ${r.refCols.join(", ")} | ${r.kind === "fk" ? "FK" : "Tersirat"} |`);
  L.push("", "## Objek Proses", "| Jenis | Nama | Membaca | Menulis |", "|---|---|---|---|");
  for (const p of analysis.processes) L.push(`| ${p.kind} | ${p.name} | ${p.reads.join(", ")} | ${p.writes.join(", ")} |`);
  L.push("", "## Sumber Nilai Kolom", "| Tabel | Kolom | Tipe | Sumber | Detail |", "|---|---|---|---|---|");
  for (const l of analysis.lineage) L.push(`| ${l.table} | ${l.column} | ${l.type} | ${l.sources.map((s) => SOURCE_KIND[s.kind]?.label || s.kind).join(", ")} | ${l.sources.map((s) => s.detail).join("; ").replace(/\|/g, "\\|").replace(/\n/g, " ")} |`);
  L.push("", "## Temuan", ...analysis.findings.map((f) => `- [${SEVERITY[f.severity]?.label || f.severity}] ${f.table ? f.table + ": " : ""}${f.message}`));
  if (meta.views.length) L.push("", "## Definisi View", ...meta.views.map((v) => `### ${v.name}\n\`\`\`sql\n${v.definition || "(tidak terbaca)"}\n\`\`\``));
  if (aiText) L.push("", "---", "", aiText);
  if (qaHistory.length) {
    L.push("", "---", "", "# Tanya Jawab Spesifik");
    qaHistory.forEach((h, i) => L.push("", `## Q${i + 1}: ${h.q}`, "", h.a));
  }
  return L.join("\n");
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
}

// ── Topologi: layout berlapis (kolom = level alur data, kiri = sumber, kanan = turunan) ──
function TopologyGraph({ result, focus, depth, onSelect }) {
  const { tableInfo, relations, processes } = result.analysis;
  const visible = useMemo(() => {
    if (!focus) return new Set(tableInfo.map((t) => t.name));
    const adj = new Map(tableInfo.map((t) => [t.name, new Set()]));
    const link = (a, b) => { adj.get(a)?.add(b); adj.get(b)?.add(a); };
    for (const r of relations) link(r.from, r.to);
    for (const p of processes) if (p.kind !== "view") for (const rd of p.reads) for (const w of p.writes) link(rd, w);
    const seen = new Set([focus]); let frontier = [focus];
    for (let d = 0; d < depth; d++) {
      const next = [];
      for (const n of frontier) for (const m of adj.get(n) || []) if (!seen.has(m)) { seen.add(m); next.push(m); }
      frontier = next;
    }
    return seen;
  }, [focus, depth, tableInfo, relations, processes]);

  const NODE_W = 180, NODE_H = 30, GAP_X = 90, GAP_Y = 12, PAD = 20;
  const nodes = tableInfo.filter((t) => visible.has(t.name));
  const levels = [...new Set(nodes.map((n) => n.level))].sort((a, b) => a - b);
  const pos = new Map();
  levels.forEach((lv, ci) => {
    nodes.filter((n) => n.level === lv).sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name))
      .forEach((n, ri) => pos.set(n.name, { x: PAD + ci * (NODE_W + GAP_X), y: PAD + 24 + ri * (NODE_H + GAP_Y) }));
  });
  const width = PAD * 2 + Math.max(1, levels.length) * (NODE_W + GAP_X) - GAP_X;
  const height = PAD * 2 + 24 + Math.max(1, ...levels.map((lv) => nodes.filter((n) => n.level === lv).length)) * (NODE_H + GAP_Y);

  const edges = [];
  for (const r of relations) if (pos.has(r.from) && pos.has(r.to) && r.from !== r.to) edges.push({ src: r.to, dst: r.from, color: r.kind === "fk" ? "#90A4AE" : "#5C6BC0", dash: r.kind === "fk" ? "" : "5,4", title: `${r.to} → ${r.from} (${r.kind === "fk" ? "FK" : "tersirat"}: ${r.cols.join("+")})` });
  for (const p of processes) if (p.kind !== "view") for (const rd of p.reads) for (const w of p.writes)
    if (rd !== w && pos.has(rd) && pos.has(w)) edges.push({ src: rd, dst: w, color: "#00897B", dash: "2,3", title: `${rd} → ${w} via ${p.kind} ${p.name}` });

  if (!nodes.length) return <div style={{ fontSize: 12, color: C.textMuted }}>Tidak ada tabel untuk ditampilkan.</div>;
  return (
    <div style={{ overflow: "auto", maxHeight: 620, border: "1px solid " + C.border, borderRadius: 8, background: "#FBFCFE" }}>
      <svg width={width} height={height} style={{ display: "block", fontFamily: "inherit" }}>
        <defs>
          {["#90A4AE", "#5C6BC0", "#00897B"].map((c) => (
            <marker key={c} id={"arrow" + c.slice(1)} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
            </marker>
          ))}
        </defs>
        {levels.map((lv, ci) => (
          <text key={lv} x={PAD + ci * (NODE_W + GAP_X)} y={PAD + 10} fontSize="11" fontWeight="700" fill={C.textMuted}>Level {lv}</text>
        ))}
        {edges.map((e, i) => {
          const a = pos.get(e.src), b = pos.get(e.dst);
          const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
          const sameCol = Math.abs(x1 - NODE_W - x2) < 1;
          const d = sameCol
            ? `M ${x1} ${y1} C ${x1 + 40} ${y1}, ${x1 + 40} ${y2}, ${x1} ${y2}`
            : `M ${x1} ${y1} C ${x1 + GAP_X / 2} ${y1}, ${x2 - GAP_X / 2} ${y2}, ${x2} ${y2}`;
          const highlight = focus && (e.src === focus || e.dst === focus);
          return <path key={i} d={d} fill="none" stroke={e.color} strokeWidth={highlight ? 2 : 1.2} strokeDasharray={e.dash} opacity={focus && !highlight ? 0.45 : 0.9} markerEnd={`url(#arrow${e.color.slice(1)})`}><title>{e.title}</title></path>;
        })}
        {nodes.map((n) => {
          const p = pos.get(n.name), color = ROLE_INFO[n.role]?.color || "#999";
          const active = n.name === focus;
          return (
            <g key={n.name} transform={`translate(${p.x},${p.y})`} style={{ cursor: "pointer" }} onClick={() => onSelect(n.name)}>
              <title>{`${n.name}\nPeran: ${ROLE_INFO[n.role]?.label}\nEst. baris: ${n.rows ?? "-"}\nParent: ${n.parents.join(", ") || "-"}\nChild: ${n.children.join(", ") || "-"}`}</title>
              <rect width={NODE_W} height={NODE_H} rx="6" fill={active ? color : "#fff"} stroke={color} strokeWidth={active ? 2 : 1.3} />
              <rect width="5" height={NODE_H} rx="2" fill={color} />
              <text x="12" y={NODE_H / 2 + 4} fontSize="11" fontWeight="600" fill={active ? "#fff" : C.textDark}>{n.name.length > 24 ? n.name.slice(0, 23) + "…" : n.name}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function DbAnalyst({ logActivity = () => {}, renderMarkdown }) {
  const [engine, setEngine] = useState("mysql");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("3306");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [database, setDatabase] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [schema, setSchema] = useState("");
  const [tableFilter, setTableFilter] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState("summary");

  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);
  const [focus, setFocus] = useState("");
  const [depth, setDepth] = useState(1);
  const [traceTarget, setTraceTarget] = useState("");
  const [lineageTable, setLineageTable] = useState("");
  const [lineageKind, setLineageKind] = useState("");
  const [aiText, setAiText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [question, setQuestion] = useState("");
  const [qaHistory, setQaHistory] = useState([]); // [{ q, a, at }]
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState("");

  const handleEngineChange = (e) => { setEngine(e); setPort(e === "mysql" ? "3306" : "1521"); };

  const handleAnalyze = async () => {
    setError("");
    if (!host.trim() || !user.trim()) { setError("Isi Host dan User terlebih dahulu."); return; }
    if (engine === "mysql" && !database.trim()) { setError("Isi nama Database."); return; }
    if (engine === "oracle" && !serviceName.trim()) { setError("Isi Service Name."); return; }
    setAnalyzing(true); setResult(null); setAiText(""); setAiError(""); setQaHistory([]); setQaError(""); setFocus(""); setTraceTarget(""); setExpanded(null);
    try {
      const res = await fetch("/api/db-analyst/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine, host: host.trim(), port, user: user.trim(), password,
          database: engine === "mysql" ? database.trim() : undefined,
          serviceName: engine === "oracle" ? serviceName.trim() : undefined,
          schema: engine === "oracle" ? schema.trim() || undefined : undefined,
          tables: tableFilter.trim(),
        }),
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error || "Error " + res.status);
      setResult(data); setTab("summary");
      logActivity("dbanalyst", `${engine.toUpperCase()} ${data.database} — ${data.analysis.stats.tables} tabel dianalisa`);
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAi = async () => {
    if (!result) return;
    setAiLoading(true); setAiError(""); setAiText("");
    try {
      const res = await fetch("/api/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system: AI_SYSTEM_PROMPT, messages: [{ role: "user", content: result.analysisText }], max_tokens: 8000 }),
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error || "Error " + res.status);
      setAiText(data.content?.map((c) => c.text || "").join("") || "Tidak ada response.");
    } catch (err) {
      setAiError(err.message);
    } finally {
      setAiLoading(false);
    }
  };

  const handleAsk = async () => {
    const q = question.trim();
    if (!result) return;
    if (!q) { setQaError("Tulis pertanyaan terlebih dahulu."); return; }
    setQaLoading(true); setQaError("");
    try {
      // Konteks metadata dikirim di pesan pertama; 3 tanya-jawab terakhir disertakan agar bisa bertanya lanjutan.
      const recent = qaHistory.slice(-3);
      const messages = [{ role: "user", content: `${buildQuestionContext(result, [q, ...recent.map((h) => h.q)].join(" "))}\n\n---\nPertanyaan: ${recent.length ? recent[0].q : q}` }];
      recent.forEach((h, i) => {
        messages.push({ role: "assistant", content: h.a });
        messages.push({ role: "user", content: i + 1 < recent.length ? `Pertanyaan: ${recent[i + 1].q}` : `Pertanyaan: ${q}` });
      });
      const res = await fetch("/api/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system: QA_SYSTEM_PROMPT, messages, max_tokens: 4000 }),
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error || "Error " + res.status);
      const a = data.content?.map((c) => c.text || "").join("") || "Tidak ada response.";
      setQaHistory((h) => [...h, { q, a, at: Date.now() }]);
      setQuestion("");
    } catch (err) {
      setQaError(err.message);
    } finally {
      setQaLoading(false);
    }
  };

  const tableMeta = useMemo(() => new Map((result?.meta.tables || []).map((t) => [t.name, t])), [result]);
  const tableNames = useMemo(() => (result?.analysis.tableInfo || []).map((t) => t.name).sort(), [result]);

  const conn = (
    <div style={card}>
      <div style={sectionTitle}>Koneksi Database (hanya baca metadata)</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr 1fr", gap: 14, marginBottom: 14 }}>
        <div>
          <div style={label}>Engine</div>
          <select value={engine} onChange={(e) => handleEngineChange(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
            <option value="mysql">MySQL / MariaDB</option>
            <option value="oracle">Oracle</option>
          </select>
        </div>
        <div><div style={label}>Host</div><input value={host} onChange={(e) => setHost(e.target.value)} placeholder="Contoh: 10.132.131.57" style={inputStyle} /></div>
        <div><div style={label}>Port</div><input value={port} onChange={(e) => setPort(e.target.value)} style={inputStyle} /></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: engine === "oracle" ? "1fr 1fr 1fr 1fr" : "1fr 1fr 1fr", gap: 14, marginBottom: 14 }}>
        <div><div style={label}>User</div><input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Username" style={inputStyle} /></div>
        <div><div style={label}>Password</div><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="off" style={inputStyle} /></div>
        {engine === "mysql"
          ? <div><div style={label}>Database</div><input value={database} onChange={(e) => setDatabase(e.target.value)} placeholder="Nama database" style={inputStyle} /></div>
          : <>
              <div><div style={label}>Service Name</div><input value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="Contoh: ORCLPDB1" style={inputStyle} /></div>
              <div><div style={label}>Schema / Owner <span style={{ fontWeight: 400, color: C.textMuted }}>(opsional)</span></div><input value={schema} onChange={(e) => setSchema(e.target.value)} placeholder="Default = user" style={inputStyle} /></div>
            </>}
      </div>
      <div style={{ marginBottom: 14 }}>
        <div style={label}>Filter Tabel <span style={{ fontWeight: 400, color: C.textMuted }}>(opsional — pisahkan koma, prefix pakai *, contoh: ATMC_*, TRX_*, M_BANK)</span></div>
        <input value={tableFilter} onChange={(e) => setTableFilter(e.target.value)} placeholder="Kosongkan untuk semua tabel (maks 500)" style={inputStyle} />
      </div>
      <div style={{ background: C.infoBg, border: "1px solid rgba(2,119,189,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 11, color: C.info, lineHeight: 1.6 }}>
        ℹ️ Kredensial <strong>tidak disimpan</strong>. Yang dibaca hanya <strong>data dictionary</strong> (tabel, kolom, PK/FK, index, view, trigger, procedure, job, sequence) — tidak ada SELECT ke isi tabel dan tidak ada perintah tulis. Gunakan user dengan hak baca metadata (read-only) bila memungkinkan.
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 1200 }}>
      {conn}

      {error && <div style={{ background: C.errorBg, border: "1px solid rgba(198,40,40,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {error}</div>}

      <button onClick={handleAnalyze} disabled={analyzing}
        style={{ background: analyzing ? "#CBD5E1" : "linear-gradient(135deg, #283593, #3949AB)", border: "none", borderRadius: 10, padding: "14px 20px", color: analyzing ? "#94A3B8" : "#fff", fontSize: 14, fontWeight: 700, cursor: analyzing ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: analyzing ? "none" : "0 4px 16px rgba(57,73,171,0.35)" }}>
        {analyzing
          ? <><div style={{ width: 14, height: 14, border: "2px solid #94A3B8", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} /> Membaca metadata & menganalisa...</>
          : <>🔬 Analisa Database</>}
      </button>

      {result && (
        <div style={{ ...card, padding: 0, overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderBottom: "1px solid " + C.border, background: C.bgInput, flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {TABS.map((t) => (
                <button key={t.id} onClick={() => setTab(t.id)}
                  style={{ background: tab === t.id ? C.blue : "transparent", color: tab === t.id ? "#fff" : C.textMid, border: "1px solid " + (tab === t.id ? C.blue : C.border), borderRadius: 6, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                  {t.icon} {t.label}{t.id === "findings" ? ` (${result.analysis.findings.length})` : ""}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => download(`DB_Analysis_${result.database}_${result.generatedAt.slice(0, 10)}.md`, buildMarkdownReport(result, aiText, qaHistory), "text/markdown")}
                style={{ background: C.bgCard, border: "1px solid " + C.blueBorder, borderRadius: 6, padding: "6px 12px", fontSize: 12, color: C.blue, fontWeight: 600, cursor: "pointer" }}>⬇ Laporan .md</button>
              <button onClick={() => download(`DB_Analysis_${result.database}_${result.generatedAt.slice(0, 10)}.json`, JSON.stringify({ ...result, aiAnalysis: aiText || undefined, questions: qaHistory.length ? qaHistory : undefined }, null, 2), "application/json")}
                style={{ background: C.bgCard, border: "1px solid " + C.border, borderRadius: 6, padding: "6px 12px", fontSize: 12, color: C.textMid, fontWeight: 600, cursor: "pointer" }}>⬇ JSON</button>
            </div>
          </div>

          <div style={{ padding: 18 }}>
            {/* ── RINGKASAN ── */}
            {tab === "summary" && (() => {
              const s = result.analysis.stats;
              const statCards = [
                ["Tabel", s.tables], ["Kolom", s.columns], ["Relasi FK", s.fkRelations], ["Relasi Tersirat", s.inferredRelations],
                ["View", s.views], ["Trigger", s.triggers], ["Procedure/Function", s.routines], ["Job/Event", s.jobs], ["Lapisan Alur", s.levels],
              ];
              const hubs = [...result.analysis.tableInfo].sort((a, b) => b.children.length - a.children.length).filter((t) => t.children.length).slice(0, 8);
              const biggest = [...result.analysis.tableInfo].filter((t) => t.rows != null).sort((a, b) => b.rows - a.rows).slice(0, 8);
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                  <div style={{ fontSize: 13, color: C.textMid }}>Database <strong>{result.database}</strong> ({result.engine}) — dianalisa {new Date(result.generatedAt).toLocaleString("id-ID")}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 10 }}>
                    {statCards.map(([k, v]) => (
                      <div key={k} style={{ border: "1px solid " + C.border, borderRadius: 8, padding: "10px 12px" }}>
                        <div style={{ fontSize: 20, fontWeight: 800, color: C.textDark }}>{v}</div>
                        <div style={{ fontSize: 11, color: C.textMuted }}>{k}</div>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div style={sectionTitle}>Komposisi Peran Tabel (Arsitektur)</div>
                    {Object.entries(ROLE_INFO).filter(([k]) => s.roles[k]).map(([k, r]) => (
                      <div key={k} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                        <div style={{ width: 170, fontSize: 12, color: C.textMid }}>{r.label}</div>
                        <div style={{ flex: 1, background: C.bgInput, borderRadius: 4, height: 14 }}>
                          <div style={{ width: `${(s.roles[k] / s.tables) * 100}%`, background: r.color, height: 14, borderRadius: 4 }} />
                        </div>
                        <div style={{ width: 40, fontSize: 12, fontWeight: 700, color: C.textDark, textAlign: "right" }}>{s.roles[k]}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
                    <div>
                      <div style={sectionTitle}>Tabel Pusat (paling banyak direferensikan)</div>
                      {hubs.length ? hubs.map((t) => <div key={t.name} style={{ fontSize: 12, color: C.textDark, marginBottom: 4 }}><Badge color={ROLE_INFO[t.role].color}>{t.children.length} child</Badge>{t.name}</div>) : <div style={{ fontSize: 12, color: C.textMuted }}>Tidak ada relasi.</div>}
                    </div>
                    <div>
                      <div style={sectionTitle}>Tabel Terbesar (estimasi baris)</div>
                      {biggest.map((t) => <div key={t.name} style={{ fontSize: 12, color: C.textDark, marginBottom: 4 }}><Badge color={C.textMuted}>{Number(t.rows).toLocaleString("id-ID")}</Badge>{t.name}</div>)}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ── STRUKTUR ── */}
            {tab === "structure" && (
              <div>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari tabel / kolom..." style={{ ...inputStyle, marginBottom: 12 }} />
                <div style={{ maxHeight: 600, overflow: "auto", border: "1px solid " + C.border, borderRadius: 8 }}>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead><tr>{["Tabel", "Peran", "Level", "Est. Baris", "Kolom", "PK", "Parent (FK ke)", "Child (direferensikan oleh)"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {result.analysis.tableInfo.filter((t) => {
                        const q = search.trim().toLowerCase();
                        return !q || t.name.toLowerCase().includes(q) || tableMeta.get(t.name)?.columns.some((c) => c.name.toLowerCase().includes(q));
                      }).map((t) => {
                        const m = tableMeta.get(t.name);
                        const open = expanded === t.name;
                        return [
                          <tr key={t.name} onClick={() => setExpanded(open ? null : t.name)} style={{ cursor: "pointer", background: open ? C.blueGlow : "transparent" }}>
                            <td style={{ ...td, fontWeight: 700 }}>{open ? "▾" : "▸"} {t.name}{m.comment ? <div style={{ fontWeight: 400, fontSize: 11, color: C.textMuted }}>{m.comment}</div> : null}</td>
                            <td style={td}><Badge color={ROLE_INFO[t.role].color}>{ROLE_INFO[t.role].label}</Badge></td>
                            <td style={td}>L{t.level}</td>
                            <td style={td}>{t.rows == null ? "-" : Number(t.rows).toLocaleString("id-ID")}</td>
                            <td style={td}>{t.columnCount}</td>
                            <td style={{ ...td, fontFamily: "monospace", fontSize: 11 }}>{m.pk.join(", ") || <span style={{ color: C.error }}>—</span>}</td>
                            <td style={{ ...td, fontSize: 11 }}>{t.parents.join(", ")}</td>
                            <td style={{ ...td, fontSize: 11 }}>{t.children.join(", ")}</td>
                          </tr>,
                          open && (
                            <tr key={t.name + "-detail"}>
                              <td colSpan={8} style={{ ...td, background: "#FAFBFD", padding: 14 }}>
                                <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 10 }}>
                                  <thead><tr>{["Kolom", "Tipe", "Null", "Key", "Default / Extra", "Komentar"].map((h) => <th key={h} style={{ ...th, position: "static" }}>{h}</th>)}</tr></thead>
                                  <tbody>
                                    {m.columns.map((c) => {
                                      const fk = m.fks.find((f) => f.cols.includes(c.name));
                                      return (
                                        <tr key={c.name}>
                                          <td style={{ ...td, fontFamily: "monospace", fontWeight: 600 }}>{c.name}</td>
                                          <td style={{ ...td, fontFamily: "monospace", fontSize: 11 }}>{c.type}</td>
                                          <td style={td}>{c.nullable ? "YES" : "NO"}</td>
                                          <td style={td}>
                                            {m.pk.includes(c.name) && <Badge color="#6A1B9A">PK</Badge>}
                                            {fk && <Badge color="#1976D2">FK → {fk.refTable}.{fk.refCols[fk.cols.indexOf(c.name)]}</Badge>}
                                          </td>
                                          <td style={{ ...td, fontFamily: "monospace", fontSize: 11 }}>{[c.default != null ? `DEFAULT ${c.default}` : "", c.extra, c.identity ? "IDENTITY" : "", c.generated ? `AS (${c.generated})` : ""].filter(Boolean).join(" ")}</td>
                                          <td style={{ ...td, fontSize: 11, color: C.textMid }}>{c.comment}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                                {m.indexes.length > 0 && <div style={{ fontSize: 11, color: C.textMid, marginBottom: 4 }}><strong>Index:</strong> {m.indexes.map((ix) => `${ix.name}${ix.unique ? " (UNIQUE)" : ""} [${ix.cols.join(", ")}]`).join(" · ")}</div>}
                                {m.fks.length > 0 && <div style={{ fontSize: 11, color: C.textMid, marginBottom: 4 }}><strong>FK:</strong> {m.fks.map((f) => `${f.name}: (${f.cols.join(", ")}) → ${f.refTable}(${f.refCols.join(", ")})${f.onDelete ? ` ON DELETE ${f.onDelete}` : ""}`).join(" · ")}</div>}
                                {t.writtenBy.length > 0 && <div style={{ fontSize: 11, color: C.textMid, marginBottom: 4 }}><strong>Ditulis oleh:</strong> {t.writtenBy.join(", ")}</div>}
                                {t.readBy.length > 0 && <div style={{ fontSize: 11, color: C.textMid }}><strong>Dibaca oleh:</strong> {t.readBy.join(", ")}</div>}
                              </td>
                            </tr>
                          ),
                        ];
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── TOPOLOGI ── */}
            {tab === "topology" && (
              <div>
                <div style={{ display: "flex", gap: 12, alignItems: "flex-end", marginBottom: 12, flexWrap: "wrap" }}>
                  <div style={{ minWidth: 260 }}>
                    <div style={label}>Fokus Tabel</div>
                    <select value={focus} onChange={(e) => setFocus(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                      <option value="">— Semua tabel —</option>
                      {tableNames.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </div>
                  {focus && (
                    <div style={{ width: 140 }}>
                      <div style={label}>Kedalaman</div>
                      <select value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={{ ...inputStyle, cursor: "pointer" }}>
                        {[1, 2, 3].map((d) => <option key={d} value={d}>{d} langkah</option>)}
                      </select>
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: C.textMuted, lineHeight: 1.7 }}>
                    Kiri → kanan = arah aliran data (master → transaksi → turunan). Klik node untuk fokus.<br />
                    <span style={{ color: "#90A4AE" }}>━ FK</span> · <span style={{ color: "#5C6BC0" }}>╍ relasi tersirat</span> · <span style={{ color: "#00897B" }}>┅ proses (trigger/procedure/job)</span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                  {Object.entries(ROLE_INFO).filter(([k]) => result.analysis.stats.roles[k]).map(([k, r]) => <Badge key={k} color={r.color}>■ {r.label}</Badge>)}
                </div>
                {!focus && tableNames.length > 80 && <div style={{ fontSize: 11, color: C.warning, marginBottom: 8 }}>⚠ {tableNames.length} tabel — gunakan Fokus Tabel agar diagram lebih terbaca.</div>}
                <TopologyGraph result={result} focus={focus} depth={depth} onSelect={(n) => setFocus(n === focus ? "" : n)} />
              </div>
            )}

            {/* ── ALUR DATA ── */}
            {tab === "flow" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div>
                  <div style={sectionTitle}>Lapisan Alur Data (urutan data terbentuk)</div>
                  <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 6 }}>
                    {[...new Set(result.analysis.tableInfo.map((t) => t.level))].sort((a, b) => a - b).map((lv) => (
                      <div key={lv} style={{ minWidth: 190, border: "1px solid " + C.border, borderRadius: 8, padding: 10, background: C.bgInput }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: C.blue, marginBottom: 6 }}>Level {lv}{lv === 0 ? " — Sumber/Master" : ""}</div>
                        {result.analysis.tableInfo.filter((t) => t.level === lv).map((t) => (
                          <div key={t.name} style={{ fontSize: 11, color: C.textDark, padding: "3px 0", borderLeft: "3px solid " + ROLE_INFO[t.role].color, paddingLeft: 6, marginBottom: 3 }}>{t.name}</div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div style={sectionTitle}>Proses Pemindah Data (trigger / procedure / job / view)</div>
                  {result.analysis.processes.length === 0
                    ? <div style={{ fontSize: 12, color: C.textMuted }}>Tidak ada trigger/procedure/job/view — data kemungkinan sepenuhnya diisi oleh aplikasi/ETL di luar database.</div>
                    : (
                      <div style={{ maxHeight: 360, overflow: "auto", border: "1px solid " + C.border, borderRadius: 8 }}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead><tr>{["Jenis", "Nama", "Pemicu / Jadwal", "Membaca dari", "Menulis ke"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                          <tbody>
                            {result.analysis.processes.map((p) => (
                              <tr key={p.kind + p.name}>
                                <td style={td}><Badge color={p.kind === "trigger" ? "#C62828" : p.kind === "view" ? "#5C6BC0" : p.kind === "job" ? "#F9A825" : "#00897B"}>{p.kind}</Badge></td>
                                <td style={{ ...td, fontFamily: "monospace", fontWeight: 600 }}>{p.name}</td>
                                <td style={{ ...td, fontSize: 11 }}>{p.kind === "trigger" ? `${p.timing} ${p.event} ON ${p.table}` : p.schedule || "-"}</td>
                                <td style={{ ...td, fontSize: 11 }}>{p.reads.join(", ") || "-"}</td>
                                <td style={{ ...td, fontSize: 11, fontWeight: 600 }}>{p.writes.join(", ") || "-"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                </div>

                <div>
                  <div style={sectionTitle}>Lacak Asal-Usul & Dampak Tabel</div>
                  <select value={traceTarget} onChange={(e) => setTraceTarget(e.target.value)} style={{ ...inputStyle, maxWidth: 360, cursor: "pointer", marginBottom: 12 }}>
                    <option value="">— Pilih tabel —</option>
                    {tableNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  {traceTarget && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                      {[["up", "⬆ Hulu — data berasal dari"], ["down", "⬇ Hilir — data mengalir ke"]].map(([dir, title]) => {
                        const steps = traceTable(result, traceTarget, dir);
                        return (
                          <div key={dir} style={{ border: "1px solid " + C.border, borderRadius: 8, padding: 12 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: C.textDark, marginBottom: 8 }}>{title}</div>
                            {steps.length === 0
                              ? <div style={{ fontSize: 12, color: C.textMuted }}>{dir === "up" ? "Tidak ada sumber di database — data diisi langsung oleh aplikasi/ETL." : "Tidak ada tabel turunan."}</div>
                              : steps.map((s, i) => (
                                <div key={i} style={{ fontSize: 11, color: C.textMid, marginBottom: 4, paddingLeft: (s.depth - 1) * 14 }}>
                                  <strong style={{ color: C.textDark }}>{s.from}</strong> → <strong style={{ color: C.textDark }}>{s.to}</strong> <span style={{ color: C.textMuted }}>({s.via})</span>
                                </div>
                              ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── LINEAGE KOLOM ── */}
            {tab === "lineage" && (() => {
              const rows = result.analysis.lineage.filter((l) => (!lineageTable || l.table === lineageTable) && (!lineageKind || l.sources.some((s) => s.kind === lineageKind))
                && (!search.trim() || `${l.table}.${l.column}`.toLowerCase().includes(search.trim().toLowerCase())));
              const counts = {};
              for (const l of result.analysis.lineage) for (const s of l.sources) counts[s.kind] = (counts[s.kind] || 0) + 1;
              return (
                <div>
                  <div style={{ fontSize: 12, color: C.textMid, marginBottom: 12, lineHeight: 1.6 }}>
                    Menjawab <em>&quot;nilai kolom ini diambil dari mana?&quot;</em> — dari relasi (FK / tersirat), dibuat otomatis oleh DB (identity, sequence, default, kolom terhitung), diisi trigger / procedure / job, atau berasal dari input aplikasi.
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                    <button onClick={() => setLineageKind("")} style={{ border: "1px solid " + C.border, background: !lineageKind ? C.blue : "transparent", color: !lineageKind ? "#fff" : C.textMid, borderRadius: 6, padding: "4px 10px", fontSize: 11, cursor: "pointer" }}>Semua</button>
                    {Object.entries(SOURCE_KIND).filter(([k]) => counts[k]).map(([k, s]) => (
                      <button key={k} onClick={() => setLineageKind(k === lineageKind ? "" : k)}
                        style={{ border: "1px solid " + s.color, background: lineageKind === k ? s.color : "transparent", color: lineageKind === k ? "#fff" : s.color, borderRadius: 6, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontWeight: 600 }}>
                        {s.label} ({counts[k]})
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 10, marginBottom: 12 }}>
                    <select value={lineageTable} onChange={(e) => setLineageTable(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
                      <option value="">— Semua tabel —</option>
                      {tableNames.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari tabel.kolom..." style={inputStyle} />
                  </div>
                  <div style={{ maxHeight: 560, overflow: "auto", border: "1px solid " + C.border, borderRadius: 8 }}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr>{["Tabel", "Kolom", "Tipe", "Sumber Nilai", "Detail / Asal"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                      <tbody>
                        {rows.slice(0, 1500).map((l) => (
                          <tr key={l.table + "." + l.column}>
                            <td style={{ ...td, fontSize: 11 }}>{l.table}</td>
                            <td style={{ ...td, fontFamily: "monospace", fontWeight: 600 }}>{l.column}{l.pk ? " 🔑" : ""}{l.comment ? <div style={{ fontFamily: "inherit", fontWeight: 400, fontSize: 10, color: C.textMuted }}>{l.comment}</div> : null}</td>
                            <td style={{ ...td, fontFamily: "monospace", fontSize: 11 }}>{l.type}</td>
                            <td style={td}>{l.sources.map((s, i) => <Badge key={i} color={SOURCE_KIND[s.kind]?.color || "#999"}>{SOURCE_KIND[s.kind]?.label || s.kind}</Badge>)}</td>
                            <td style={{ ...td, fontSize: 11, fontFamily: "monospace", color: C.textMid, wordBreak: "break-word" }}>{l.sources.map((s, i) => <div key={i}>{s.detail}</div>)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {rows.length > 1500 && <div style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>Menampilkan 1500 dari {rows.length} kolom — persempit dengan filter, atau unduh laporan lengkap.</div>}
                </div>
              );
            })()}

            {/* ── TEMUAN ── */}
            {tab === "findings" && (
              result.analysis.findings.length === 0
                ? <div style={{ fontSize: 13, color: C.success }}>✓ Tidak ada temuan desain otomatis.</div>
                : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {["high", "medium", "low", "info"].flatMap((sev) => result.analysis.findings.filter((f) => f.severity === sev)).map((f, i) => (
                      <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", border: "1px solid " + C.border, borderLeft: "4px solid " + SEVERITY[f.severity].color, borderRadius: 6, padding: "8px 12px" }}>
                        <Badge color={SEVERITY[f.severity].color}>{SEVERITY[f.severity].label}</Badge>
                        <div style={{ fontSize: 12, color: C.textDark }}>{f.table && <strong>{f.table}: </strong>}{f.message}</div>
                      </div>
                    ))}
                  </div>
                )
            )}

            {/* ── TANYA SPESIFIK (pertanyaan bebas dari user/tester) ── */}
            {tab === "ask" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ fontSize: 12, color: C.textMid, lineHeight: 1.6 }}>
                  Ajukan pertanyaan spesifik tentang database ini — asal nilai kolom, dampak perubahan, urutan insert data uji, query validasi, dsb.
                  AI menjawab berdasarkan metadata hasil analisa (bukan isi data). Definisi trigger/view yang namanya (atau nama tabelnya) disebut di pertanyaan ikut dikirim agar jawaban lebih tepat.
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {QA_EXAMPLES.map((ex) => (
                    <button key={ex} onClick={() => setQuestion(ex)}
                      style={{ background: C.bgInput, border: "1px solid " + C.border, borderRadius: 14, padding: "4px 10px", fontSize: 11, color: C.textMid, cursor: "pointer", textAlign: "left" }}>
                      {ex}
                    </button>
                  ))}
                </div>
                {qaHistory.map((h, i) => (
                  <div key={h.at + "-" + i} style={{ border: "1px solid " + C.border, borderRadius: 8, overflow: "hidden" }}>
                    <div style={{ background: C.blueGlow, padding: "8px 12px", fontSize: 12, fontWeight: 700, color: C.textDark }}>❓ {h.q}</div>
                    <div style={{ padding: "8px 12px", fontSize: 13, lineHeight: 1.7 }}>{renderMarkdown ? renderMarkdown(h.a) : <pre style={{ whiteSpace: "pre-wrap" }}>{h.a}</pre>}</div>
                  </div>
                ))}
                {qaError && <div style={{ background: C.errorBg, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error }}>⚠️ {qaError}</div>}
                <div>
                  <div style={label}>Pertanyaan Spesifik{qaHistory.length > 0 && <span style={{ fontWeight: 400, color: C.textMuted }}> (lanjutan — 3 tanya-jawab terakhir ikut sebagai konteks)</span>}</div>
                  <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={4} maxLength={4000}
                    onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleAsk(); }}
                    placeholder={"Contoh: Kolom CLAIM.latest_status_id diisi dari mana, dan apa yang harus dicek kalau nilainya NULL?"}
                    style={{ ...inputStyle, resize: "vertical" }} />
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                    <div style={{ fontSize: 11, color: C.textMuted }}>Ctrl+Enter untuk kirim{qaHistory.length > 0 && " · Tanya-jawab ikut diunduh di Laporan .md / JSON"}</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {qaHistory.length > 0 && (
                        <button onClick={() => { setQaHistory([]); setQaError(""); }}
                          style={{ background: "transparent", border: "1px solid " + C.border, borderRadius: 8, padding: "8px 14px", color: C.textMuted, fontSize: 12, cursor: "pointer" }}>Hapus Riwayat</button>
                      )}
                      <button onClick={handleAsk} disabled={qaLoading}
                        style={{ background: qaLoading ? "#CBD5E1" : "linear-gradient(135deg, #1565C0, #1976D2)", border: "none", borderRadius: 8, padding: "8px 18px", color: qaLoading ? "#94A3B8" : "#fff", fontSize: 13, fontWeight: 700, cursor: qaLoading ? "not-allowed" : "pointer" }}>
                        {qaLoading ? "AI sedang menjawab..." : "❓ Tanya AI"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── ANALISA AI ── */}
            {tab === "ai" && (
              <div>
                <div style={{ fontSize: 12, color: C.textMid, marginBottom: 12, lineHeight: 1.6 }}>
                  AI menyusun narasi sebagai System/Database Analyst: arsitektur, modul data, topologi, alur data end-to-end, sumber nilai kolom penting, risiko & rekomendasi.
                  Yang dikirim ke Claude hanya <strong>metadata struktur</strong> ({Math.round(result.analysisText.length / 1000)}rb karakter), bukan isi data.
                </div>
                <button onClick={handleAi} disabled={aiLoading}
                  style={{ background: aiLoading ? "#CBD5E1" : "linear-gradient(135deg, #1565C0, #1976D2)", border: "none", borderRadius: 8, padding: "10px 18px", color: aiLoading ? "#94A3B8" : "#fff", fontSize: 13, fontWeight: 700, cursor: aiLoading ? "not-allowed" : "pointer", marginBottom: 14 }}>
                  {aiLoading ? "AI sedang menganalisa..." : aiText ? "🔄 Analisa Ulang" : "🤖 Generate Analisa AI"}
                </button>
                {aiError && <div style={{ background: C.errorBg, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.error, marginBottom: 12 }}>⚠️ {aiError}</div>}
                {aiText && <div style={{ fontSize: 13, lineHeight: 1.7 }}>{renderMarkdown ? renderMarkdown(aiText) : <pre style={{ whiteSpace: "pre-wrap" }}>{aiText}</pre>}</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
