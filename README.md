# UniTrack — Smart University Face Attendance

Production-ready university attendance platform for the Departments of **Data Science** and **Artificial Intelligence** (semesters 1–8), engineered for **Netlify Functions + Neon PostgreSQL** with on-device **@vladmandic/face-api** models bundled locally.

## Folder Structure

```text
├── netlify.toml                  # Netlify build, redirects (/api/* -> Functions), headers
├── netlify/functions/api.ts      # Serverless Express wrapper for Netlify Functions
├── schema.sql                    # Complete PostgreSQL schema (Neon compatible)
├── server.ts                     # Express + Vite server entry point (local / preview)
├── server/
│   ├── app.ts                    # Complete REST API with Zod validation & RBAC
│   ├── auth.ts                   # Bcrypt login, httpOnly sessions, CSRF, rate limiting
│   ├── db.ts                     # Neon PostgreSQL pool + env first-admin bootstrap
│   ├── face.ts                   # Server-side 128-d descriptor validation & matching
│   ├── services.ts               # Auto-finalization, low-attendance alerts, logs, CSV
│   └── time.ts                   # Asia/Karachi lecture window & overlap evaluator
├── public/models/                # All bundled @vladmandic/face-api model weights
└── src/
    ├── App.tsx                   # Routes (/, /attendance, /leave, /login, /dashboard)
    ├── index.css                 # Inter font & official palette tokens
    ├── types.ts                  # Shared TypeScript interfaces
    ├── context/AuthContext.tsx   # Cookie-verified session context
    ├── lib/
    │   ├── api.ts                # Fetch client with CSRF header & error handling
    │   ├── faceEngine.ts         # Face detection, EAR blink & yaw head-turn liveness
    │   └── format.ts             # Formatting & semantic status colors
    ├── components/
    │   ├── AlertBanner.tsx
    │   ├── Modal.tsx
    │   ├── PortalLayout.tsx
    │   └── PublicLayout.tsx
    └── pages/
        ├── HomePage.tsx          # Public institutional website
        ├── AttendancePage.tsx    # Single-student & multi-face live attendance
        ├── LeavePage.tsx         # Face-verified student leave submission
        ├── LoginPage.tsx         # Admin/Teacher login & one-time first-admin claim
        ├── DashboardPage.tsx
        └── dashboard/
            ├── OverviewTab.tsx
            ├── StudentsTab.tsx
            ├── AcademicsTab.tsx
            ├── TimetableTab.tsx
            ├── AttendanceRecordsTab.tsx
            ├── LeavesTab.tsx
            ├── ReportsTab.tsx
            ├── NotificationsTab.tsx
            ├── ActivityLogsTab.tsx
            └── SettingsTab.tsx
```

## Setup Steps (Neon PostgreSQL + Netlify)

1. **Create a Neon PostgreSQL database**
   - Create a project in [Neon](https://neon.tech) and copy your SSL connection string (`DATABASE_URL`).
   - Open the Neon **SQL Editor** and run the full contents of `schema.sql`. This creates all tables, constraints, indexes, and the 16 canonical class rows (`DS-S1`..`DS-S8`, `AI-S1`..`AI-S8`).

2. **Configure environment variables**
   Copy `.env.example` to `.env` locally, or configure the same keys in **Netlify → Site settings → Environment variables**:
   - `DATABASE_URL` — Neon PostgreSQL connection string
   - `ADMIN_NAME` — Initial admin full name
   - `ADMIN_EMAIL` — Initial admin login email
   - `ADMIN_PASSWORD` — Initial admin password (minimum 10 characters; hashed with bcrypt automatically on first request)
   - `CONTACT_EMAIL` — Email shown on the public Contact section
   - `TZ=Asia/Karachi`

3. **Run locally**
   ```bash
   npm install
   npm run dev
   ```
   Open `http://localhost:3000`.

4. **Deploy to Netlify**
   - Push this repository to GitHub/GitLab and import it in Netlify.
   - Netlify automatically detects `netlify.toml` (`npm run build`, publish `dist`, functions `netlify/functions`).
   - Add your environment variables and deploy.
   - Verify `/api/health` returns `{"status":"ready","databaseConnected":true}`.
