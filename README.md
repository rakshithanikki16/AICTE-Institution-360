# AICTE Institution 360°

[![CI](https://github.com/rakshithanikki16/AICTE-Institution-360/actions/workflows/ci.yml/badge.svg)](https://github.com/rakshithanikki16/AICTE-Institution-360/actions)
![Node.js](https://img.shields.io/badge/Node.js-24-green)
![Database](https://img.shields.io/badge/Database-SQLite-blue)
![Tests](https://img.shields.io/badge/Tests-47-brightgreen)
![Status](https://img.shields.io/badge/Status-Student_Prototype-orange)

**Cross-bureau complaint monitoring and coordination platform | Student hackathon prototype**

AICTE Institution 360° explores how educational institutions and oversight teams could manage grievances that affect more than one department. It brings intake, transparent complaint routing, cross-bureau collaboration, and institution-level monitoring into one browser-based application.

This is an educational prototype, **not an official AICTE website or an AICTE-endorsed service**. All included institutions, departments and demo identities are fictional placeholders. Use synthetic information only.

## Highlights

- **Analytics dashboard** — date-filtered complaint totals, closure rates, monthly trends, category and status charts.
- **Institutional risk indicators** — experimental rule-based triage scores with factor breakdowns; not validated predictions.
- **Complaint text assistance** — keyword-based category and urgency suggestions for human review.
- **Priority queue** — advisory scoring based on reported urgency, age and safety signals.
- **Executive reporting** — downloadable aggregate text reports for the selected period.
- **Synthetic dataset** — optional 250 fictional complaints for dashboard demonstrations.

- **Complaint intake and tracking** — structured complaint form, evidence uploads and tracking with reference number and email.
- **Transparent routing** — category rules and keyword scoring assign relevant departments, with reasons and indicative confidence.
- **Cross-bureau coordination** — officers can request additional department participation and collaborate in case rooms with messaging, attachments and action items.
- **Institution 360** — institution-level grievance overview, related-issue suggestions based on text similarity, and rule-based alerts for high priority and recurring patterns.
- **Role-based access** — bureau officer, executive and administrator dashboards, server-enforced department visibility, audit records and aggregate reports.
- **External ingestion interface** — optional authorized PGRC/RB API integration, displayed as unconfigured when no credentials are supplied.

## Technology

| Layer | Tools |
|---|---|
| Frontend | HTML, CSS, JavaScript, Tailwind CSS (CDN) |
| Backend | Node.js, Express |
| Database | SQLite with better-sqlite3 |
| Authentication | bcrypt password hashes, JWT cookies |
| Real-time updates | WebSocket |
| Validation and middleware | Zod, Multer, Helmet, express-rate-limit |
| Testing | Node.js test runner |

## Run locally

Install a supported Node.js release (the project requires **Node.js 20+**, preferably current LTS) and npm. Extract the ZIP and open the folder containing `package.json` in VS Code. In the terminal:

```sh
npm ci
npm run seed
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

- The seed initializes the SQLite database, fictional master data and local demo accounts. It creates **no complaints, cases or alerts**.
- The seed prints the generated demo credentials in your terminal. Save them privately. Re-running the seed updates demo passwords.
- For officers, choose the matching bureau and department before signing in. For administrators or executives, use the **Executive login** tab.
- Open the public complaint form, submit a fictional grievance, copy its reference and then sign in as the routed officer to explore the workflow.
- Tailwind and Google Fonts load from CDNs; the application backend and persistence are local.

If you encounter a native module installation error, `better-sqlite3` may require Python 3 and a C++ build toolchain (for Windows, the Visual Studio C++ build tools).

### Optional environment configuration

In PowerShell, copy the placeholder configuration:

```powershell
Copy-Item .env.example .env
```

Use the blank values in `.env.example` as a guide. The default development configuration generates a temporary JWT secret. For longer-lived local sessions, set a private random `JWT_SECRET` (preferably 64 random bytes encoded as hex). Do not commit `.env`.

Use `npm run seed:reset` **only for disposable demo data**: it deletes the database's existing users, complaints, alerts, cases and institutions before seeding placeholders. `npm run dev` starts Node in watch mode.

## Main screens

| Screen | URL |
|---|---|
| Landing page | `/` |
| Public complaint intake | `/complaint-module.html` |
| Public tracking | `/track.html` |
| Officer / executive sign-in | `/login.html` |
| Dashboard | `/dashboard.html` (authentication required) |

## Project layout

```text
public/          Static pages and browser scripts
server/
  config/        Placeholder bureaus and routing rules
  db.js          SQLite schema
  index.js       Express application entry point
  middleware/    Authentication, uploads, validation, rate limits
  routes/        HTTP API endpoints
  services/      Complaint routing, alerts, cases, privacy and sync
  seed.js         Local synthetic demo initialization
  ws.js           WebSocket updates
tests/            Routing, alert, access isolation and chat tests
data/             Local generated database (ignored by Git)
uploads/          Local evidence storage (ignored by Git)
```

## Optional analytics demo data

After initializing a fresh local demo database, run `node server/seed-demo.js` to populate fictional complaints. Do not use real personal information.

## Tests

```sh
npm test
```

The repository includes tests for routing decisions, alert rules, department-level complaint visibility, access to case-room chat and public tracking. Test data is temporary and synthetic. The suite also covers complaint text suggestions. Latest local verification: 47 tests passed and `npm audit` reported zero known vulnerabilities after updating Zod to 4.6.7. These results are not an independent security audit; newer UI features have not all been manually regression-tested.

## Scope and limitations

- Risk and priority scores are advisory heuristics, not validated risk predictions or automatic escalation decisions.

- Routing uses configured categories and deterministic keyword matching, not an AI or machine-learning model. Related-issue scoring uses text similarity (TF-IDF/cosine); it is indicative, not an AI duplicate detector.
- PGRC/RB source data is not connected by default. No official endpoints or credentials are included. With configured credentials, the connector expects a complaints-array JSON response; no live integration is claimed or required.
- Email notifications are not implemented. SMTP configuration fields are placeholders.
- This is a functional student prototype, not production-ready grievance software. It has not been independently security audited. A real deployment would require authorization, official bureau data, independently reviewed role permissions, privacy controls, production secret management and secure infrastructure.

## Publishing safely

The source review copy excludes original complaint records, local databases and uploaded documents, installed dependencies, prior Git history and inactive legacy drafts. Do not upload those from the original project directory. Confirm the rights and permission of any team contributors before making a public repository.



## Live Demo

[Launch AICTE Institution 360](https://aicte-institution-360.onrender.com)

Hosted on Render Free. Initial loading may take 50 seconds or more. Fictional demonstration data only. Demo credentials are available on request.
