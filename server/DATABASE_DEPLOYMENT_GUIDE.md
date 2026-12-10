# Panduan Database MySQL (Laragon), Migrasi, Backup, & Persiapan Deployment EQuest

Dokumen ini menjelaskan langkah teknis penyiapan basis data utama **MySQL / MariaDB (`equest_db`)**, cara menjalankan migrasi & backup, serta konfigurasi environment variable untuk development maupun deployment produksi proyek akhir IPPL **EQuest**.

---

## 1. Menyiapkan MySQL Menggunakan Laragon (Development Lokal)

1. Buka aplikasi **Laragon** di Windows.
2. Klik tombol **Start All** (atau klik kanan -> **MySQL** -> **Start**) hingga status MySQL berjalan pada port `3306`.
3. Secara bawaan, Laragon menggunakan kredensial lokal:
   - `DB_HOST=localhost`
   - `DB_PORT=3306`
   - `DB_USER=root`
   - `DB_PASSWORD=` *(kosong)*
   - `DB_NAME=equest_db`

---

## 2. Membuat Database `equest_db`

Terdapat **dua cara** (otomatis atau manual):

### Cara A — Otomatis (Disarankan)
Saat menjalankan perintah migrasi (`npm run migrate`) atau menyalakan server (`npm start`), backend EQuest otomatis menjalankan DDL pada `server/database/schema.sql` (`CREATE DATABASE IF NOT EXISTS equest_db` beserta seluruh 8 tabel relasional) tanpa menghapus data yang sudah ada.

### Cara B — Manual melalui Terminal / HeidiSQL Laragon
- **Melalui HeidiSQL / phpMyAdmin Laragon:** Buka file `server/database/schema.sql`, lalu jalankan (*Execute SQL*).
- **Melalui Terminal Laragon:**
  ```powershell
  C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin\mysql.exe -u root < server/database/schema.sql
  ```

---

## 3. Menjalankan Migrasi Data JSON ke MySQL

Skrip migrasi otomatis membuat backup file JSON sumber terlebih dahulu ke `server/data/backups/`, kemudian memindahkan seluruh akun, password hash bcrypt, XP, streak, tiket, koleksi figure 3D, tema, tugas, riwayat belajar, dan transaksi Midtrans secara **idempoten** (aman dijalankan berulang tanpa menggandakan data):

```powershell
cd server
npm run migrate
```

---

## 4. Menjalankan Backend dan Frontend

### Terminal 1 — Menjalankan Backend Express + MySQL (Port 3000)
```powershell
cd server
npm install
npm run dev
```
Verifikasi status koneksi MySQL di `http://localhost:3000/api/health` (`"primaryStorage": "mysql"`, `"connected": true`, `"tablesCount": 8`).

### Terminal 2 — Menjalankan Frontend Vue / Vite (Port 5173)
```powershell
npm install
npm run dev
```
Untuk membangun berkas produksi frontend (`dist/`):
```powershell
npm run build
```

---

## 5. Melakukan Backup Database & Rotasi `JWT_SECRET`

### A. Backup Snapshot Tabel MySQL & Arsip JSON (via Script NPM)
```powershell
cd server
npm run backup:db
```
Seluruh isi 8 tabel MySQL akan diekspor ke folder ber-timestamp `server/data/backups/manual_mysql_backup_YYYYMMDD_HHMMSS/` lengkap dengan `manifest.json`.

### B. Backup SQL Standar Menggunakan `mysqldump` Laragon
```powershell
C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin\mysqldump.exe -u root --databases equest_db > server/data/backups/equest_db_dump.sql
```

### C. Mengganti / Memutar `JWT_SECRET` Baru Secara Aman
```powershell
cd server
npm run rotate-jwt-secret
```
Perintah ini menghasilkan secret acak kriptografis 64-byte (128 karakter hex) baru ke `server/.env` tanpa menampilkan nilainya di terminal. Setelah server direstart, seluruh token sesi lama otomatis dicabut dan pengguna cukup login kembali.

---

## 6. Menyiapkan Environment Variables Ketika Deployment

> **Penting:** Jangan pernah mengunggah file `.env` atau `server/.env` ke GitHub. Atur nilai berikut langsung pada menu *Environment Variables / Secrets* di layanan hosting.

### A. Frontend (`.env` / Hosting Frontend seperti Vercel, Netlify, Cloudflare Pages)
```dotenv
VITE_API_BASE_URL=https://api-equest-anda.example.com
VITE_GOOGLE_CLIENT_ID=your_google_oauth_web_client_id.apps.googleusercontent.com
```
*(Jangan pernah menaruh `JWT_SECRET`, `GEMINI_API_KEY`, `MIDTRANS_SERVER_KEY`, atau `DB_PASSWORD` di environment frontend!)*

### B. Backend (`server/.env` / Hosting Backend seperti VPS, Railway, Render)
```dotenv
PORT=3000
NODE_ENV=production
FRONTEND_ORIGIN=https://equest-anda.example.com

DB_HOST=your_mysql_production_host
DB_PORT=3306
DB_USER=your_mysql_production_user
DB_PASSWORD=your_strong_mysql_password
DB_NAME=equest_db

JWT_SECRET=generate_64_byte_random_hex_secret_for_production
JWT_EXPIRES_IN=1d

GOOGLE_CLIENT_ID=your_google_oauth_web_client_id.apps.googleusercontent.com
GEMINI_API_KEY=your_gemini_api_key

# Tetap gunakan Midtrans Sandbox sesuai arahan proyek perkuliahan
MIDTRANS_SERVER_KEY=SB-Mid-server-your_sandbox_server_key
MIDTRANS_CLIENT_KEY=SB-Mid-client-your_sandbox_client_key
MIDTRANS_IS_PRODUCTION=false

ENABLE_DEMO_ACCOUNT=false
ALLOW_DEV_PREMIUM_RESET=false
ALLOW_DEV_PAYMENT_SIMULATOR=false
```
