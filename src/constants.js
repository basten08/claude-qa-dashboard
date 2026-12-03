export const SIDEBAR_MENU = [
  { id: "dashboard", label: "Dashboard",              icon: "⊞" },
  { id: "testcase",  label: "Test Case Generator",    icon: "📋" },
  { id: "apitest",   label: "API Test Runner",        icon: "▶️" },
  { id: "reportgen", label: "Report Generator ATMC",  icon: "🗂️" },
  { id: "rca",       label: "RCA Analyzer",           icon: "🔍" },
  { id: "jirarecap", label: "Monitoring Tiket Jira",  icon: "📡" },
  // { id: "claimonline", label: "Claim Online ECP",   icon: "💳" }, // nonaktif sementara — belum dibutuhkan
  { id: "sql",       label: "SQL Query Generator",  icon: "🗄️" },
  { id: "dbanalyst", label: "DB Analyst",             icon: "🔬" },
  // { id: "testdata",  label: "Test Data Generator",  icon: "🎲" }, // nonaktif sementara — belum dibutuhkan
  { id: "perftest",  label: "Performance Test",       icon: "⚡" },
  { id: "dummydata", label: "Dummy Data Generator",   icon: "🧬" },
];

export const QUICK_ACTIONS = [
  { id: "testcase",  label: "Generate Test Cases",     icon: "📋", color: "#1976D2", bg: "#1976D215" },
  { id: "apitest",   label: "Run API Tests",           icon: "▶️", color: "#9C27B0", bg: "#9C27B015" },
  { id: "rca",       label: "Analyze Failure",         icon: "🔍", color: "#D32F2F", bg: "#D32F2F15" },
  { id: "jirarecap", label: "Monitoring Tiket Jira",   icon: "📡", color: "#0277BD", bg: "#0277BD15" },
  // { id: "claimonline", label: "Claim Online ECP",    icon: "💳", color: "#2E7D32", bg: "#2E7D3215" }, // nonaktif sementara — belum dibutuhkan
  { id: "sql",       label: "Generate SQL Query",    icon: "🗄️", color: "#EF6C00", bg: "#EF6C0015" },
  { id: "dbanalyst", label: "Analisa Database",      icon: "🔬", color: "#3949AB", bg: "#3949AB15" },
  // { id: "testdata",  label: "Generate Test Data",    icon: "🎲", color: "#00838F", bg: "#00838F15" }, // nonaktif sementara — belum dibutuhkan
  { id: "reportgen", label: "Report Generator ATMC",   icon: "🗂️", color: "#6A1B9A", bg: "#6A1B9A15" },
  { id: "perftest",  label: "Performance Test",        icon: "⚡", color: "#F9A825", bg: "#F9A82515" },
  { id: "dummydata", label: "Dummy Data Generator",    icon: "🧬", color: "#00897B", bg: "#00897B15" },
];

export const REPORT_TYPES = [
  { id: "ATMCTarikTunai",          label: "ATMC Tarik Tunai" },
  { id: "ATMCBOSettlementDetail",  label: "ATMC BO Settlement Detail" },
  { id: "ATMCFeeCashHandlingV2",   label: "ATMC Fee Cash Handling V2" },
  { id: "ATMCFileProcessor",       label: "ATMC File Processor" },
  { id: "ATMCInvoiceDetail",       label: "ATMC Invoice Detail" },
  { id: "ATMCInvoiceHelper",       label: "ATMC Invoice Helper" },
  { id: "ATMCInvoiceReport",       label: "ATMC Invoice Report" },
  { id: "ATMCRawDispute",          label: "ATMC Raw Dispute" },
  { id: "ATMCRepayReport",         label: "ATMC Repay Report" },
  { id: "ATMCReport83G",          label: "ATMC Report 83G" },
  { id: "ATMCSettlementDispute",   label: "ATMC Settlement Dispute" },
  { id: "ClaimClearingAtmc",       label: "Claim Clearing ATMC" },
  { id: "NewACMEJFullDay",         label: "New ACMEJ Full Day" },
  { id: "NewACMEJH0",             label: "New ACMEJ H0" },
];

export const CLAIM_TYPES = [
  { id: "klaim",                label: "Klaim" },
  { id: "klaim_balik",          label: "Klaim Balik" },
  { id: "reklaim",              label: "Reklaim" },
  { id: "klaim_lain_transaksi", label: "Klaim Lain-lain Transaksi" },
  { id: "klaim_lain_cctv",      label: "Klaim Lain-lain Permintaan CCTV" },
  { id: "klaim_lain_biaya_cctv", label: "Klaim Lain-lain Permintaan Biaya CCTV" },
  { id: "klaim_proaktif",       label: "Klaim Proaktif" },
];

export const FEATURE_PROMPTS = {
  testcase: {
    title: "Test Case Generator",
    placeholder: "Paste requirement, atau fetch dari Jira / upload file FSD/TSD...",
    acceptFiles: ".pdf,.docx,.txt",
    systemPrompt: `You are a senior QA Engineer. Generate comprehensive test cases for phase SIT and UAT from the given requirement.
Format output as a structured markdown table with EXACTLY these columns in this order:
Test Case ID | Test Scenario | Phase |Preconditions | Test Steps | Expected Result | Actual Result | Status | Priority | Test Type | Test Data | Automation | Tester | Notes

Rules:
- Test Case ID: format TC-001, TC-002, etc.
- Test Steps: numbered steps (1. step one 2. step two)
- Expected Result: clear expected outcome
- Phase : SIT or UAT
- Actual Result: leave blank (fill during execution)
- Status: leave blank (Pass/Fail/Blocked - fill during execution)
- Priority: High / Medium / Low
- Test Type: Positive / Negative / Edge Case
- Test Data: specific data values used for this test case
- Automation: Yes / No (whether this test case can be automated)
- Tester: leave blank (fill with tester name)
- Notes: additional notes or references to FSD section

Generate at least 8-10 test cases covering positive, negative, and edge cases.`,
    buttonLabel: "Generate Test Cases",
  },
  rca: {
    title: "RCA Analyzer",
    placeholder: "Paste failure log, atau upload file log...\n\nContoh:\njava.lang.NullPointerException at LoginPage.java:45",
    acceptFiles: ".pdf,.docx,.txt",
    systemPrompt: `You are an expert QA Engineer specializing in Root Cause Analysis.
Return structured RCA: Problem Summary, Root Cause, Impact, Contributing Factors, Recommended Fix, Prevention, Confidence Level %.`,
    buttonLabel: "Analyze Failure",
  },
  sql: {
    title: "SQL Query Generator",
    placeholder: "Sebutkan data apa yang dibutuhkan, contoh:\nTransaksi tarik tunai berstatus gagal pada 2026-10-01 beserta data terminalnya...",
    acceptFiles: ".pdf,.docx,.txt",
    systemPrompt: `You are a QA Engineer expert in database testing.
The user provides: the target database engine, the database schema (read from the live database: tables, columns, types, PK/FK), and a description of the data needed.
Rules:
- Use ONLY tables and columns that exist in the provided schema. Never invent tables or columns. If the schema lacks something needed, state the assumption explicitly in a note.
- Write syntax valid for the specified database engine (e.g. LIMIT vs FETCH FIRST/ROWNUM, date functions, string concatenation, quoting).
- Generate what the request needs: verification (SELECT), setup (INSERT), update (UPDATE), cleanup (DELETE). Every UPDATE/DELETE must have a WHERE clause, and give a SELECT with the same WHERE to preview affected rows first.
- Put every query in its own fenced sql code block, with a short comment above it explaining its purpose.
- Use clear placeholders like :param or '<value>' for values the user did not provide.
- Write explanations in Indonesian; keep SQL and identifiers as-is.`,
    buttonLabel: "Generate SQL Queries",
  },
  testdata: {
    title: "Test Data Generator",
    placeholder: "Describe test data needs, atau fetch dari Jira / upload spec...\n\nContoh:\n10 user profiles Indonesia, valid + invalid",
    acceptFiles: ".pdf,.docx,.txt",
    systemPrompt: `You are a QA Engineer specializing in test data generation.
Generate realistic Indonesian test data in markdown table: valid, invalid, and edge case rows with purpose labels.`,
    buttonLabel: "Generate Test Data",
  },
};

// ── Activity log: sumber kebenaran untuk stats & recent activity di Dashboard ──
export const ACTIVITY_STORAGE_KEY = "qa_dashboard_activity_log";

export const ACTIVITY_META = {
  testcase:    { action: "Test Case Generated",   icon: "📋", color: "#1976D2" },
  apitest:     { action: "API Tests Executed",    icon: "▶️", color: "#9C27B0" },
  rca:         { action: "RCA Completed",         icon: "🔍", color: "#D32F2F" },
  claimonline: { action: "Claim Online Diajukan", icon: "💳", color: "#2E7D32" },
  sql:         { action: "SQL Query Generated",   icon: "🗄️", color: "#EF6C00" },
  dbanalyst:   { action: "Database Dianalisa",    icon: "🔬", color: "#3949AB" },
  testdata:    { action: "Test Data Generated",   icon: "🎲", color: "#00838F" },
  reportgen:   { action: "Report Generated",      icon: "🗂️", color: "#6A1B9A" },
  perftest:    { action: "Performance Test Dijalankan", icon: "⚡", color: "#F9A825" },
  dummydata:   { action: "Dummy Data Diinsert",   icon: "🧬", color: "#00897B" },
};

export const STAT_DEFS = [
  { type: "testcase",    label: "Test Cases Generated", icon: "📋", color: "#1976D2" },
  { type: "apitest",     label: "API Tests Executed",   icon: "▶️", color: "#9C27B0" },
  { type: "reportgen",   label: "Reports Generated",    icon: "🗂️", color: "#6A1B9A" },
  { type: "rca",         label: "RCA Analyzed",         icon: "🔍", color: "#D32F2F" },
  // { type: "claimonline", label: "Claim Online Diajukan", icon: "💳", color: "#2E7D32" }, // nonaktif sementara — belum dibutuhkan
  { type: "sql",         label: "SQL Queries Generated", icon: "🗄️", color: "#EF6C00" },
  { type: "dbanalyst",   label: "Database Dianalisa",   icon: "🔬", color: "#3949AB" },
  // { type: "testdata",    label: "Test Data Generated",  icon: "🎲", color: "#00838F" }, // nonaktif sementara — belum dibutuhkan
  { type: "perftest",    label: "Performance Test",     icon: "⚡", color: "#F9A825" },
  { type: "dummydata",   label: "Dummy Data Diinsert",  icon: "🧬", color: "#00897B" },
];

export const SQL_ENGINES = [
  { id: "mysql",  label: "MySQL / MariaDB", port: "3306" },
  { id: "oracle", label: "Oracle",          port: "1521" },
];

export const INPUT_MODES = [
  { id: "manual", label: "Manual",      icon: "✏️" },
  { id: "jira",   label: "Jira",        icon: "🔗" },
  { id: "file",   label: "Upload File", icon: "📄" },
];

export const RUNNER_SOURCE_MODES = [
  { id: "file", label: "Upload Excel",       icon: "📄" },
  { id: "link", label: "Link Google Sheet",  icon: "🔗" },
];

export const MONITOR_REFRESH_MS = 30 * 1000; // polling cepat 30 detik — mendekati real-time tanpa webhook
