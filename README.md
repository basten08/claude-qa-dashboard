# ⚡ AI QA Dashboard

AI-powered QA Automation Dashboard menggunakan AI Agent.

---

## 📁 Struktur Project

```
claude-qa-dashboard/
├── src/
│   ├── App.jsx                  ← Shell dashboard + fitur-fitur generator
│   ├── main.jsx                 ← Entry point React
│   ├── theme.js                 ← Palet warna (C)
│   ├── constants.js             ← Menu, prompt fitur, konfigurasi aktivitas
│   ├── utils.js                 ← Helper (activity log, parseJsonResponse, dst)
│   ├── components/              ← Komponen kecil yang dipakai ulang (MiniBarChart)
│   └── features/                ← Fitur mandiri (state + UI sendiri)
│       ├── DummyDataGenerator.jsx
│       └── JiraMonitor.jsx
├── backend/
│   ├── server.js                ← Entry point (listen)
│   ├── app.js                   ← Konfigurasi Express + mount router + error handler
│   ├── lib/                     ← asyncRouter, common, db, dummyGenerator, dbAnalyzer
│   ├── routes/                  ← claude, jira, upload, testRunner, reportGen, perf, dummyData, sqlGen, dbAnalyst
│   ├── test/                    ← Tes otomatis (node:test)
│   ├── package.json             ← Dependencies backend
│   └── .env.example             ← Template environment variable
├── index.html
├── package.json                 ← Dependencies frontend
├── vite.config.js               ← Konfigurasi Vite + proxy
└── README.md
```

### Tes & lint

```bash
# Backend (node:test) — jalankan dari folder backend
cd backend && npm test

# Frontend (Vitest + Testing Library) — jalankan dari root
npm test

# Lint frontend + backend (ESLint) — dari root
npm run lint
```

Tes backend tidak menyentuh DB, SSH, Jira, maupun API Anthropic (kredensial dikosongkan saat tes berjalan). Tes frontend memakai `fetch` palsu.

---

## 🚀 Setup & Menjalankan

### Prasyarat
- Node.js v18+ → download di https://nodejs.org
- API Key Anthropic → daftar di https://console.anthropic.com

---

### Step 1 — Setup Backend

```bash
# Masuk ke folder backend
cd backend

# Install dependencies
npm install

# Buat file .env dari template
copy .env.example .env        # Windows
# atau
cp .env.example .env          # Mac/Linux

# Edit file .env, isi API key kamu:
# ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxx

# Jalankan backend
npm run dev
```

Backend akan berjalan di: http://localhost:3001

Cek apakah backend aktif: http://localhost:3001/health

---

### Step 2 — Setup Frontend

Buka terminal BARU (jangan tutup terminal backend):

```bash
# Kembali ke root folder
cd ..

# Install dependencies frontend
npm install

# Jalankan frontend
npm run dev
```

Frontend akan berjalan di: http://localhost:5173

---

### Step 3 — Buka di Browser

Buka: **http://localhost:5173**

Dashboard siap digunakan! ✅

---

## 🔑 Cara Mendapatkan API Key

1. Buka https://console.anthropic.com
2. Login / daftar akun
3. Klik "API Keys" di menu kiri
4. Klik "Create Key"
5. Copy key dan paste ke file `backend/.env`

---

## ⚡ Fitur yang Tersedia

| Fitur | Deskripsi |
|-------|-----------|
| Test Case Generator | Generate test case dari requirement/user story |
| API Test Generator | Generate Rest Assured test dari endpoint spec |
| RCA Analyzer | Analisis failure log dan buat laporan RCA |
| BDD Generator | Generate Gherkin scenarios |
| SQL Query Generator | Generate query untuk database validation |
| DB Analyst | Analisa database (MySQL/Oracle) sebagai System/Database Analyst: struktur & arsitektur, topologi relasi, alur data (trigger/procedure/job), sumber nilai tiap kolom (lineage), temuan desain, narasi AI, export laporan .md/.json. Hanya membaca metadata, kredensial tidak disimpan |
| Test Data Generator | Generate data uji valid/invalid |

---

## 🛠️ Troubleshooting

**Port sudah dipakai:**
```bash
# Ganti port backend di backend/.env
PORT=3002

# Ganti juga di vite.config.js target:
target: "http://localhost:3002"
```

**API Key tidak valid:**
- Pastikan key diawali dengan `sk-ant-`
- Cek apakah ada spasi di awal/akhir key di file .env

**CORS error:**
- Pastikan backend sudah berjalan sebelum frontend
- Cek terminal backend untuk error message
