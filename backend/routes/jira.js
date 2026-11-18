const { createRouter } = require("../lib/asyncRouter");
const axios = require("axios");

const router = createRouter();

// ── Jira fetch ─────────────────────────────────────────────
router.post("/api/jira/fetch", async (req, res) => {
  const input = req.body.input;
  if (typeof input !== "string" || !input.trim())
    return res.status(400).json({ error: "Isi key atau link issue Jira terlebih dahulu." });
  if (!process.env.JIRA_BASE_URL || !process.env.JIRA_EMAIL || !process.env.JIRA_API_TOKEN)
    return res.status(400).json({ error: "Jira belum dikonfigurasi di .env" });

  let issueKey = input.trim();
  const urlMatch =
    input.match(/\/browse\/([A-Z]+-\d+)/i) || input.match(/([A-Z]+-\d+)$/i);
  if (urlMatch) issueKey = urlMatch[1].toUpperCase();
  if (!issueKey.match(/^[A-Z]+-\d+$/i))
    return res.status(400).json({ error: "Format tidak valid. Gunakan: PROJ-123" });

  try {
    const auth = Buffer.from(
      `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
    ).toString("base64");
    const response = await axios.get(
      `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${issueKey}`,
      { headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" } }
    );
    const fields = response.data.fields;
    const extractADF = (node) => {
      if (!node) return "";
      if (node.type === "text") return node.text || "";
      if (node.content) return node.content.map(extractADF).join(" ");
      return "";
    };
    const description = fields.description
      ? extractADF(fields.description)
      : "Tidak ada deskripsi.";
    res.json({
      key: issueKey,
      summary: fields.summary || "",
      status: fields.status?.name || "",
      description,
      formatted: `Story: ${issueKey} - ${fields.summary}\n\nDeskripsi:\n${description}`,
    });
  } catch (error) {
    const status = error.response?.status;
    if (status === 404)
      return res.status(404).json({ error: `Issue ${issueKey} tidak ditemukan.` });
    if (status === 401)
      return res.status(401).json({ error: "Jira credentials tidak valid." });
    res.status(500).json({ error: error.message });
  }
});

// ── Jira recap: JQL search + rekap tiket per project ──────
function escapeJql(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function jiraAuthHeader() {
  const auth = Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
  return { Authorization: `Basic ${auth}`, "Content-Type": "application/json" };
}

// Endpoint lama GET/POST /rest/api/3/search sudah di-deprecate Atlassian (return 410 Gone).
// Endpoint pengganti /search/jql tidak lagi mengembalikan "total" keseluruhan hasil JQL —
// hanya isLast/nextPageToken untuk pagination, jadi truncated dihitung dari isLast.
async function jiraSearchIssues(jql, maxResults = 100) {
  const response = await axios.post(
    `${process.env.JIRA_BASE_URL}/rest/api/3/search/jql`,
    {
      jql,
      maxResults,
      fields: ["summary", "status", "priority", "assignee", "reporter", "issuetype", "created", "updated"],
    },
    { headers: jiraAuthHeader() }
  );

  const issues = response.data.issues.map((issue) => ({
    key: issue.key,
    summary: issue.fields.summary || "",
    status: issue.fields.status?.name || "Unknown",
    priority: issue.fields.priority?.name || "Unset",
    assignee: issue.fields.assignee?.displayName || "Unassigned",
    reporter: issue.fields.reporter?.displayName || "",
    issueType: issue.fields.issuetype?.name || "",
    created: issue.fields.created || "",
    updated: issue.fields.updated || "",
    url: `${process.env.JIRA_BASE_URL}/browse/${issue.key}`,
  }));

  return { issues, truncated: response.data.isLast === false };
}

function countBy(items, key) {
  return items.reduce((acc, i) => { acc[i[key]] = (acc[i[key]] || 0) + 1; return acc; }, {});
}

function handleJiraSearchError(error, res) {
  const status = error.response?.status;
  if (status === 400)
    return res.status(400).json({ error: "JQL tidak valid: " + (error.response?.data?.errorMessages?.join(", ") || error.message) });
  if (status === 401)
    return res.status(401).json({ error: "Jira credentials tidak valid." });
  res.status(500).json({ error: error.message });
}

// Terima input link board Kanban Jira (atau project key polos) dan resolve ke project key:
// - link berisi "/projects/<KEY>/"                 -> pakai KEY langsung
// - link berisi "rapidView=<id>" atau "/boards/<id>" -> resolve via Jira Agile API (board -> project)
// - input polos yang match format key (mis. "STP")  -> pakai langsung
async function resolveProjectKeyFromKanbanInput(input) {
  const raw = String(input || "").trim();
  if (!raw) return "STP"; // default kalau input kosong

  const projectPathMatch = raw.match(/\/projects\/([A-Za-z0-9_]+)/i);
  if (projectPathMatch) return projectPathMatch[1].toUpperCase();

  const boardIdMatch = raw.match(/[?&]rapidView=(\d+)/i) || raw.match(/\/boards\/(\d+)/i);
  if (boardIdMatch) {
    const boardId = boardIdMatch[1];
    const response = await axios.get(`${process.env.JIRA_BASE_URL}/rest/agile/1.0/board/${boardId}`, {
      headers: jiraAuthHeader(),
    });
    const projectKey = response.data.location?.projectKey;
    if (!projectKey) {
      const err = new Error(`Tidak menemukan project key dari board ID ${boardId}. Board ini mungkin bukan board single-project.`);
      err.badInput = true;
      throw err;
    }
    return projectKey.toUpperCase();
  }

  if (/^[A-Za-z0-9_]+$/.test(raw)) return raw.toUpperCase();

  const err = new Error('Format link Kanban tidak dikenali. Gunakan link board Jira (contoh: .../projects/STP/boards/123) atau project key langsung (contoh: "STP").');
  err.badInput = true;
  throw err;
}

// ── Jira monitoring: kanban-style progress board (default project STP) ──
// JQL default persis mengikuti request: project = STP AND priority IN
// (Low, Medium, High) AND status NOT IN ("DROP", Done) ORDER BY created DESC
router.post("/api/jira/monitor", async (req, res) => {
  const { boardLink, projectKey, priorities, excludeStatuses } = req.body;

  if (!process.env.JIRA_BASE_URL || !process.env.JIRA_EMAIL || !process.env.JIRA_API_TOKEN)
    return res.status(400).json({ error: "Jira belum dikonfigurasi di .env" });

  let project;
  try {
    project = await resolveProjectKeyFromKanbanInput(boardLink ?? projectKey);
  } catch (error) {
    if (error.badInput) return res.status(400).json({ error: error.message });
    return handleJiraSearchError(error, res);
  }
  if (!/^[A-Za-z0-9_]+$/.test(project))
    return res.status(400).json({ error: "Format Project Key tidak valid. Contoh: STP" });

  const prioList = (Array.isArray(priorities) && priorities.length > 0) ? priorities : ["Low", "Medium", "High"];
  const excludeList = (Array.isArray(excludeStatuses) && excludeStatuses.length > 0) ? excludeStatuses : ["DROP", "Done"];

  const jql =
    `project = "${escapeJql(project)}"` +
    ` AND priority IN (${prioList.map((p) => `"${escapeJql(p)}"`).join(", ")})` +
    ` AND status NOT IN (${excludeList.map((s) => `"${escapeJql(s)}"`).join(", ")})` +
    ` ORDER BY created DESC`;

  try {
    const { issues, truncated } = await jiraSearchIssues(jql);
    res.json({
      jql,
      projectKey: project,
      boardLinkResolvedFrom: boardLink || null,
      fetched: issues.length,
      truncated,
      issues,
      byStatus: countBy(issues, "status"),
      byPriority: countBy(issues, "priority"),
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleJiraSearchError(error, res);
  }
});

module.exports = { router, escapeJql, jiraAuthHeader, jiraSearchIssues, countBy, handleJiraSearchError, resolveProjectKeyFromKanbanInput };
