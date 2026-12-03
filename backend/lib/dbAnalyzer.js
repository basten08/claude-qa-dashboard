// ══════════════════════════════════════════════════════════
// ── DB ANALYST: analisa murni atas metadata database ──────
// ══════════════════════════════════════════════════════════
// Semua fungsi di sini murni (tanpa koneksi DB) supaya mudah dites. Input berupa metadata
// ternormalisasi (lihat routes/dbAnalyst.js), output berupa topologi, alur data, lineage kolom,
// dan temuan (findings) yang dipakai frontend maupun prompt AI.

const BODY_MAX_CHARS = 20000;

const up = (s) => String(s || "").toUpperCase();

// Hapus komentar & sembunyikan isi string literal supaya regex tidak tertipu teks di dalamnya.
// Satu pass (komentar & literal dikenali berurutan dari kiri). Jika `literals` diberikan, literal
// disimpan di sana dan diganti placeholder '~LITn~' agar bisa dipulihkan (restoreLiterals).
function stripSql(sql, literals) {
  return String(sql || "")
    .slice(0, BODY_MAX_CHARS)
    .replace(/'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|--[^\n]*|(?:^|(?<=\s))#[^\n]*/g, (m) => {
      if (m[0] !== "'") return " ";
      if (!literals) return "''";
      literals.push(m.length > 42 ? m.slice(0, 40) + "…'" : m);
      return `'~LIT${literals.length - 1}~'`;
    });
}

const restoreLiterals = (expr, literals) => expr.replace(/'~LIT(\d+)~'/g, (_, i) => literals[Number(i)] ?? "''");

// Nama objek dari token SQL: buang quote/backtick, ambil bagian setelah titik terakhir (schema.tabel).
function cleanName(token) {
  const parts = String(token || "").replace(/[`"[\]]/g, "").split(".");
  return parts[parts.length - 1];
}

// Pecah daftar dipisah koma di level teratas (abaikan koma di dalam kurung).
function splitTopLevel(text) {
  const out = []; let depth = 0, cur = "";
  for (const ch of String(text)) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// "expr AS alias" / "expr alias" -> "expr" (jangan potong "a + b" atau "CASE ... END").
function stripAlias(e) {
  const m = /^([\s\S]+?)\s+(?:AS\s+)?([\w$#]+)$/i.exec(e);
  if (!m || /^(END|NULL)$/i.test(m[2]) || /[-+*/|,(=<>]$/.test(m[1].trim()) || /^(CASE|NOT|DISTINCT)$/i.test(m[1].trim())) return e;
  return m[1].trim();
}

// Ambil isi kurung yang seimbang mulai dari index posisi "(".
function balancedParen(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return { inner: text.slice(start + 1, i), end: i + 1 };
  }
  return null;
}

const NAME = "([`\"\\w$#.]+)";

/**
 * Baca body SQL (view / trigger / procedure / event) lalu kembalikan:
 * - reads: tabel yang dibaca (FROM/JOIN/USING)
 * - writes: tabel yang ditulis (INSERT/UPDATE/DELETE/MERGE/REPLACE/TRUNCATE)
 * - assignments: { table, column, expr } — kolom target & ekspresi sumbernya (lineage level kolom)
 * Hanya nama yang ada di knownNames (Set huruf besar) yang dihitung.
 */
function parseSqlRefs(sql, knownNames) {
  const literals = [];
  const text = stripSql(sql, literals);
  const isKnown = (n) => !knownNames || knownNames.has(up(n));
  const reads = new Set(), writes = new Set(), assignments = [];
  const add = (set, token) => { const n = cleanName(token); if (n && isKnown(n)) set.add(up(n)); };

  const writePatterns = [
    new RegExp(`\\bINSERT\\s+(?:IGNORE\\s+)?(?:INTO\\s+)?${NAME}`, "gi"),
    new RegExp(`\\bREPLACE\\s+(?:INTO\\s+)?${NAME}`, "gi"),
    new RegExp(`\\bMERGE\\s+INTO\\s+${NAME}`, "gi"),
    new RegExp(`\\bDELETE\\s+(?:FROM\\s+)?${NAME}`, "gi"),
    new RegExp(`\\bTRUNCATE\\s+TABLE\\s+${NAME}`, "gi"),
    new RegExp(`\\bUPDATE\\s+${NAME}(?:\\s+(?:AS\\s+)?\\w+)?\\s+SET\\b`, "gi"),
  ];
  for (const re of writePatterns) for (const m of text.matchAll(re)) add(writes, m[1]);

  // DELETE FROM x tidak dihitung sebagai "baca x".
  const readText = text.replace(/\bDELETE\s+FROM\b/gi, "DELETE ");
  for (const m of readText.matchAll(new RegExp(`\\b(?:FROM|JOIN|USING)\\s+${NAME}`, "gi"))) add(reads, m[1]);

  // INSERT INTO t (c1, c2) SELECT e1, e2 FROM ...  |  INSERT INTO t (c1, c2) VALUES (e1, e2)
  for (const m of text.matchAll(new RegExp(`\\bINSERT\\s+(?:IGNORE\\s+)?INTO\\s+${NAME}\\s*\\(`, "gi"))) {
    const table = cleanName(m[1]);
    if (!isKnown(table)) continue;
    const cols = balancedParen(text, m.index + m[0].length - 1);
    if (!cols) continue;
    const colNames = splitTopLevel(cols.inner).map(cleanName);
    const rest = text.slice(cols.end);
    let exprs = null;
    const values = /^\s*VALUES\s*\(/i.exec(rest);
    if (values) {
      const v = balancedParen(rest, values[0].length - 1);
      if (v) exprs = splitTopLevel(v.inner);
    } else {
      const sel = /^\s*SELECT\s+(?:DISTINCT\s+)?([\s\S]+?)\s+FROM\s/i.exec(rest);
      if (sel) exprs = splitTopLevel(sel[1]).map(stripAlias);
    }
    if (exprs && exprs.length === colNames.length) {
      colNames.forEach((c, i) => assignments.push({ table: up(table), column: up(c), expr: exprs[i] }));
    }
  }

  // UPDATE t SET a = expr, b = expr WHERE ...
  for (const m of text.matchAll(new RegExp(`\\bUPDATE\\s+${NAME}(?:\\s+(?:AS\\s+)?\\w+)?\\s+SET\\s+([\\s\\S]+?)(?=\\bWHERE\\b|;|\\bEND\\b|$)`, "gi"))) {
    const table = cleanName(m[1]);
    if (!isKnown(table)) continue;
    for (const part of splitTopLevel(m[2])) {
      const eq = /^([\w$#.`"]+)\s*=\s*([\s\S]+)$/.exec(part);
      if (eq) assignments.push({ table: up(table), column: up(cleanName(eq[1])), expr: eq[2].trim() });
    }
  }

  for (const a of assignments) a.expr = restoreLiterals(a.expr, literals);
  return { reads: [...reads], writes: [...writes], assignments };
}

// Trigger: assignment ke NEW.col (MySQL: SET NEW.x = ...; Oracle: :NEW.x := ...).
function parseTriggerNewAssignments(body) {
  const literals = [];
  const text = stripSql(body, literals);
  const out = [];
  for (const m of text.matchAll(/:?\bNEW\.([\w$#]+)\s*:?=\s*([^;]+);?/gi)) {
    out.push({ column: up(m[1]), expr: restoreLiterals(m[2].trim(), literals) });
  }
  return out;
}

const ROLE_INFO = {
  master:      { label: "Master / Referensi", color: "#1976D2" },
  transaction: { label: "Transaksi",          color: "#EF6C00" },
  junction:    { label: "Penghubung (M:N)",   color: "#6A1B9A" },
  derived:     { label: "Turunan / Hasil Proses", color: "#00897B" },
  log:         { label: "Log / Audit / Staging", color: "#78909C" },
  child:       { label: "Detail / Anak",      color: "#0277BD" },
  isolated:    { label: "Terisolasi",         color: "#B0BEC5" },
};

const LOG_NAME = /(^|_)(LOG|LOGS|AUDIT|HIST|HISTORY|ARCHIVE|ARC|BAK|BACKUP|TMP|TEMP|STG|STAGING|TRACE)(_|$|\d)/i;
const TRX_NAME = /(TRX|TRANS|TXN|ORDER|PAYMENT|JOURNAL|SETTLE|CLAIM|INVOICE|BILL|DISPUTE|REPAY|TRANSFER)/i;
const GENERIC_COLS = new Set(["ID", "CODE", "KODE", "NAME", "NAMA", "STATUS", "TYPE", "DESCRIPTION", "CREATED_AT", "UPDATED_AT", "CREATED_BY", "UPDATED_BY", "CREATED_DATE", "UPDATED_DATE"]);

function baseType(t) { return up(t).replace(/\(.*$/, "").replace(/\s+UNSIGNED.*$/, "").trim(); }
function typeFamily(t) {
  const b = baseType(t);
  if (/INT|NUMBER|NUMERIC|DECIMAL|FLOAT|DOUBLE|REAL/.test(b)) return "num";
  if (/CHAR|TEXT|CLOB/.test(b)) return "str";
  if (/DATE|TIME/.test(b)) return "date";
  return b;
}

/**
 * Analisa lengkap. meta = { engine, database, tables: [{ name, rows, comment, columns:[{name,type,nullable,default,extra,comment,generated,identity}], pk:[], fks:[{name,cols,refTable,refCols,onDelete,onUpdate}], indexes:[{name,unique,cols}] }],
 *                           views:[{name,definition}], triggers:[{name,table,timing,event,body}], routines:[{name,type,body}], events:[{name,schedule,body}], sequences:[{name}] }
 */
function analyzeSchema(meta) {
  const tables = meta.tables || [];
  const byName = new Map(tables.map((t) => [up(t.name), t]));
  const views = meta.views || [];
  const knownNames = new Set([...byName.keys(), ...views.map((v) => up(v.name))]);
  const displayName = new Map([...tables, ...views].map((o) => [up(o.name), o.name]));
  const disp = (n) => displayName.get(up(n)) || n;

  // ── Relasi: FK eksplisit + relasi tersirat (kolom bernama sama dengan PK tabel lain, tanpa constraint) ──
  const relations = [];
  for (const t of tables) for (const fk of t.fks || []) {
    if (!byName.has(up(fk.refTable))) continue;
    relations.push({ from: t.name, to: disp(fk.refTable), cols: fk.cols, refCols: fk.refCols, kind: "fk", name: fk.name, onDelete: fk.onDelete, onUpdate: fk.onUpdate });
  }
  // Nama kolom PK tunggal -> tabel pemilik. Jika beberapa tabel punya PK bernama sama, pilih tabel
  // yang namanya cocok dengan kolom (terminal_id -> terminal); kalau tetap ambigu, tidak ditebak.
  const pkCandidates = new Map();
  for (const t of tables) {
    if ((t.pk || []).length !== 1) continue;
    const col = up(t.pk[0]);
    if (GENERIC_COLS.has(col)) continue;
    if (!pkCandidates.has(col)) pkCandidates.set(col, []);
    pkCandidates.get(col).push(t);
  }
  const pkOwner = new Map();
  for (const [col, cands] of pkCandidates) {
    if (cands.length === 1) { pkOwner.set(col, cands[0]); continue; }
    const stem = col.replace(/^(ID|KD|KODE)_|_(ID|NO|CODE|KODE|KEY)$/g, "");
    const named = cands.filter((t) => [stem, stem + "S", "M_" + stem, "MST_" + stem, "MASTER_" + stem, "REF_" + stem, "TBL_" + stem].includes(up(t.name)));
    if (named.length === 1) pkOwner.set(col, named[0]);
  }
  for (const t of tables) {
    const fkCols = new Set((t.fks || []).flatMap((f) => f.cols.map(up)));
    for (const c of t.columns) {
      const cn = up(c.name);
      if (fkCols.has(cn) || (t.pk || []).map(up).includes(cn) && (t.pk || []).length === 1) continue;
      const owner = pkOwner.get(cn);
      if (!owner || owner === t) continue;
      const ownerCol = owner.columns.find((oc) => up(oc.name) === cn);
      if (ownerCol && typeFamily(ownerCol.type) !== typeFamily(c.type)) continue;
      relations.push({ from: t.name, to: owner.name, cols: [c.name], refCols: [owner.pk[0]], kind: "inferred" });
    }
  }

  // ── Objek proses: view, trigger, procedure/function, event/job ──
  const processes = [];
  for (const v of views) {
    const r = parseSqlRefs(v.definition, knownNames);
    processes.push({ kind: "view", name: v.name, reads: r.reads.map(disp).filter((n) => up(n) !== up(v.name)), writes: [v.name], assignments: [] });
  }
  for (const tr of meta.triggers || []) {
    const r = parseSqlRefs(tr.body, knownNames);
    const newAssign = parseTriggerNewAssignments(tr.body).map((a) => ({ table: up(tr.table), ...a }));
    processes.push({
      kind: "trigger", name: tr.name, table: tr.table, timing: tr.timing, event: tr.event,
      reads: [...new Set([tr.table, ...r.reads.map(disp)])],
      writes: [...new Set([...r.writes.map(disp), ...(newAssign.length ? [tr.table] : [])])],
      assignments: [...r.assignments, ...newAssign],
    });
  }
  for (const p of meta.routines || []) {
    const r = parseSqlRefs(p.body, knownNames);
    processes.push({ kind: up(p.type) === "FUNCTION" ? "function" : up(p.type).includes("PACKAGE") ? "package" : "procedure", name: p.name, reads: r.reads.map(disp), writes: r.writes.map(disp), assignments: r.assignments, hasBody: !!p.body });
  }
  for (const e of meta.events || []) {
    const r = parseSqlRefs(e.body, knownNames);
    processes.push({ kind: "job", name: e.name, schedule: e.schedule, reads: r.reads.map(disp), writes: r.writes.map(disp), assignments: r.assignments });
  }

  // ── Klasifikasi tabel & derajat ──
  const parentsOf = new Map(), childrenOf = new Map();
  for (const t of tables) { parentsOf.set(t.name, new Set()); childrenOf.set(t.name, new Set()); }
  for (const r of relations) {
    if (r.from === r.to) continue;
    parentsOf.get(r.from)?.add(r.to);
    childrenOf.get(r.to)?.add(r.from);
  }
  const writtenBy = new Map(), readBy = new Map();
  for (const p of processes) {
    if (p.kind === "view") continue;
    for (const w of p.writes) { if (!writtenBy.has(w)) writtenBy.set(w, []); writtenBy.get(w).push(`${p.kind}:${p.name}`); }
    for (const rd of p.reads) { if (!readBy.has(rd)) readBy.set(rd, []); readBy.get(rd).push(`${p.kind}:${p.name}`); }
  }

  const tableInfo = tables.map((t) => {
    const parents = [...parentsOf.get(t.name)], children = [...childrenOf.get(t.name)];
    const fkColSet = new Set((t.fks || []).flatMap((f) => f.cols.map(up)));
    const writers = (writtenBy.get(t.name) || []).filter((w) => !w.startsWith("trigger:") || !(meta.triggers || []).some((tr) => `trigger:${tr.name}` === w && up(tr.table) === up(t.name)));
    let role;
    if (LOG_NAME.test(t.name)) role = "log";
    else if ((t.fks || []).length >= 2 && (t.pk || []).length >= 2 && t.pk.every((c) => fkColSet.has(up(c)))) role = "junction";
    else if (writers.length && !parents.length && !children.length) role = "derived"; // murni diisi proses (bukan bagian rantai relasi)
    else if (!parents.length && !children.length) role = "isolated";
    else if (!parents.length) role = "master";
    else if (TRX_NAME.test(t.name) || parents.length >= 2) role = "transaction";
    else if (children.length && parents.length) role = "child";
    else role = "child";
    return { name: t.name, role, parents, children, rows: t.rows ?? null, columnCount: t.columns.length, writtenBy: writtenBy.get(t.name) || [], readBy: readBy.get(t.name) || [] };
  });

  // ── Level (lapisan alur data): 0 = tidak punya parent; level = 1 + max(level parent). Aman terhadap siklus. ──
  const level = new Map(tables.map((t) => [t.name, 0]));
  for (let iter = 0; iter < tables.length; iter++) {
    let changed = false;
    for (const t of tables) for (const p of parentsOf.get(t.name)) {
      const want = Math.min(level.get(p) + 1, tables.length);
      if (want > level.get(t.name)) { level.set(t.name, want); changed = true; }
    }
    if (!changed) break;
  }
  // Proses (trigger/procedure/job) memindahkan data dari sumber ke target: target minimal 1 level di atas sumber.
  for (let iter = 0; iter < 5; iter++) {
    for (const p of processes) {
      if (p.kind === "view") continue;
      for (const w of p.writes) for (const rd of p.reads) {
        if (w === rd || !level.has(w) || !level.has(rd)) continue;
        if (level.get(w) <= level.get(rd)) level.set(w, Math.min(level.get(rd) + 1, tables.length));
      }
    }
  }
  const cycles = findCycles(tables.map((t) => t.name), parentsOf);
  for (const ti of tableInfo) ti.level = level.get(ti.name);

  // ── Lineage kolom: dari mana nilai setiap kolom berasal ──
  const lineage = [];
  const assignIndex = new Map(); // "TABLE.COL" -> [{ via, expr }]
  for (const p of processes) for (const a of p.assignments) {
    const key = `${up(a.table)}.${up(a.column)}`;
    if (!assignIndex.has(key)) assignIndex.set(key, []);
    assignIndex.get(key).push({ via: `${p.kind}:${p.name}`, kind: p.kind === "trigger" ? "trigger" : "process", expr: a.expr });
  }
  for (const t of tables) {
    for (const c of t.columns) {
      const sources = [];
      const cn = up(c.name);
      if (c.identity || /AUTO_INCREMENT/i.test(c.extra || "")) sources.push({ kind: "generated", detail: c.identity ? "IDENTITY (dibuat otomatis oleh DB)" : "AUTO_INCREMENT (dibuat otomatis oleh DB)" });
      if (c.generated) sources.push({ kind: "computed", detail: `Kolom terhitung: ${c.generated}` });
      for (const r of relations) {
        if (r.from !== t.name) continue;
        const i = r.cols.map(up).indexOf(cn);
        if (i >= 0) sources.push({ kind: r.kind === "fk" ? "foreign_key" : "inferred", detail: `${r.to}.${r.refCols[i]}`, refTable: r.to });
      }
      for (const a of assignIndex.get(`${up(t.name)}.${cn}`) || []) sources.push({ kind: a.kind, detail: `${a.via} ← ${a.expr.slice(0, 200)}`, via: a.via });
      if (c.default != null && String(c.default).trim() !== "" && up(c.default) !== "NULL") {
        const d = String(c.default).trim();
        sources.push({ kind: /NEXTVAL/i.test(d) ? "sequence" : "default", detail: `DEFAULT ${d}` });
      }
      if (!sources.length) sources.push({ kind: "input", detail: "Diisi aplikasi / proses eksternal (ETL, API, user input) — tidak ada jejak di database" });
      lineage.push({ table: t.name, column: c.name, type: c.type, nullable: c.nullable, pk: (t.pk || []).map(up).includes(cn), comment: c.comment || "", sources });
    }
  }

  // ── Temuan / risiko desain ──
  const findings = [];
  for (const t of tables) {
    if (!(t.pk || []).length) findings.push({ severity: "high", table: t.name, message: "Tabel tidak memiliki Primary Key — risiko data duplikat & sulit direlasikan." });
    for (const fk of t.fks || []) {
      const indexed = (t.indexes || []).some((ix) => ix.cols.slice(0, fk.cols.length).map(up).join(",") === fk.cols.map(up).join(","))
        || (t.pk || []).slice(0, fk.cols.length).map(up).join(",") === fk.cols.map(up).join(",");
      if (!indexed) findings.push({ severity: "medium", table: t.name, message: `Kolom FK ${fk.cols.join(", ")} → ${fk.refTable} tidak di-index — JOIN/DELETE parent bisa lambat.` });
    }
  }
  for (const r of relations.filter((x) => x.kind === "inferred")) {
    findings.push({ severity: "low", table: r.from, message: `Relasi tersirat ${r.from}.${r.cols[0]} → ${r.to}.${r.refCols[0]} tanpa FK constraint — integritas referensial hanya dijaga aplikasi.` });
  }
  for (const ti of tableInfo.filter((x) => x.role === "isolated")) {
    findings.push({ severity: "info", table: ti.name, message: "Tabel terisolasi (tanpa relasi & tidak disentuh trigger/procedure) — cek apakah masih dipakai atau hanya diisi aplikasi." });
  }
  for (const cyc of cycles) findings.push({ severity: "medium", table: cyc[0], message: `Siklus relasi: ${cyc.join(" → ")} → ${cyc[0]} — perhatikan urutan insert/delete.` });
  for (const p of processes.filter((x) => x.kind !== "view" && x.hasBody === false)) {
    findings.push({ severity: "info", table: null, message: `Isi ${p.kind} ${p.name} tidak terbaca (hak akses kurang) — alur data dari objek ini tidak terlacak.` });
  }

  const stats = {
    tables: tables.length, views: views.length, triggers: (meta.triggers || []).length,
    routines: (meta.routines || []).length, jobs: (meta.events || []).length, sequences: (meta.sequences || []).length,
    columns: tables.reduce((s, t) => s + t.columns.length, 0),
    fkRelations: relations.filter((r) => r.kind === "fk").length,
    inferredRelations: relations.filter((r) => r.kind === "inferred").length,
    levels: Math.max(0, ...tableInfo.map((t) => t.level)) + 1,
    roles: Object.fromEntries(Object.keys(ROLE_INFO).map((k) => [k, tableInfo.filter((t) => t.role === k).length])),
  };

  return { stats, tableInfo, relations, processes: processes.map(({ assignments, ...p }) => ({ ...p, assignmentCount: assignments.length })), lineage, findings, cycles };
}

// Deteksi siklus sederhana (DFS) pada graf child -> parent. Dibatasi 20 siklus.
function findCycles(names, parentsOf) {
  const cycles = [], seen = new Set(), color = new Map();
  const stack = [];
  const dfs = (n) => {
    color.set(n, 1); stack.push(n);
    for (const p of parentsOf.get(n) || []) {
      if (cycles.length >= 20) break;
      if (color.get(p) === 1) {
        const cyc = stack.slice(stack.indexOf(p));
        const key = [...cyc].sort().join("|");
        if (!seen.has(key)) { seen.add(key); cycles.push(cyc); }
      } else if (!color.get(p)) dfs(p);
    }
    stack.pop(); color.set(n, 2);
  };
  for (const n of names) if (!color.get(n)) dfs(n);
  return cycles;
}

// Ringkasan teks ringkas untuk prompt AI — struktur saja, tanpa isi data.
function buildAnalysisText(meta, analysis, maxChars = 60000) {
  const L = [];
  L.push(`Engine: ${meta.engine}; Database/Schema: ${meta.database}`);
  L.push(`Statistik: ${JSON.stringify(analysis.stats)}`);
  L.push("\n## Tabel (role, level alur, estimasi baris, kolom; PK ditandai *)");
  const info = new Map(analysis.tableInfo.map((t) => [t.name, t]));
  for (const t of meta.tables) {
    const ti = info.get(t.name);
    const pk = new Set((t.pk || []).map(up));
    const cols = t.columns.map((c) => `${pk.has(up(c.name)) ? "*" : ""}${c.name} ${c.type}${c.comment ? ` "${c.comment.slice(0, 60)}"` : ""}`).join(", ");
    L.push(`- ${t.name} [${ti.role}, L${ti.level}, rows≈${t.rows ?? "?"}]${t.comment ? ` "${t.comment.slice(0, 100)}"` : ""}: ${cols}`);
  }
  L.push("\n## Relasi (child.kolom -> parent.kolom)");
  for (const r of analysis.relations) L.push(`- ${r.from}.${r.cols.join("+")} -> ${r.to}.${r.refCols.join("+")} (${r.kind === "fk" ? "FK" : "tersirat, tanpa constraint"})`);
  L.push("\n## Objek proses (baca -> tulis)");
  for (const p of analysis.processes) L.push(`- ${p.kind} ${p.name}${p.table ? ` on ${p.table} ${p.timing || ""} ${p.event || ""}` : ""}${p.schedule ? ` [${p.schedule}]` : ""}: reads [${p.reads.join(", ")}] -> writes [${p.writes.join(", ")}]`);
  L.push("\n## Lineage kolom yang tidak berasal dari input aplikasi");
  for (const l of analysis.lineage) {
    const s = l.sources.filter((x) => x.kind !== "input");
    if (s.length) L.push(`- ${l.table}.${l.column}: ${s.map((x) => `${x.kind}(${x.detail})`).join("; ")}`);
  }
  L.push("\n## Temuan otomatis");
  for (const f of analysis.findings.slice(0, 80)) L.push(`- [${f.severity}] ${f.table ? f.table + ": " : ""}${f.message}`);
  let text = L.join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n... (dipotong karena terlalu panjang)";
  return text;
}

module.exports = { analyzeSchema, parseSqlRefs, parseTriggerNewAssignments, buildAnalysisText, stripSql, splitTopLevel, findCycles, ROLE_INFO };
