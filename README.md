# Aleg Printer Agent

A small Node.js service that runs on the cash-register PC in a café and bridges a
cloud POS to the thermal printers physically sitting in the kitchen and at the bar.

Browsers cannot open a raw TCP socket to a network printer. So when an order is placed
in the web panel, something on the local network has to pick it up and speak ESC/POS to
the hardware. That is this agent.

```
Web panel ──▶ Supabase (print_jobs) ──realtime──▶ Agent ──TCP :9100──▶ Thermal printer
```

## How it works

1. Subscribes to the `print_jobs` table over Supabase Realtime and also polls as a
   fallback, so a dropped socket never means a lost ticket.
2. Claims each `pending` job for its own `BUSINESS_ID`, skipping Bluetooth jobs — those
   belong to the browser — and handling only network printers itself.
3. Builds the receipt as raw ESC/POS bytes and writes them to the printer over TCP port
   9100, then marks the job `done` or `failed` with the error attached.
4. Sends a heartbeat every 30 seconds so the panel can show the agent as online.

## What is interesting in here

- **`escpos.js`** — hand-built ESC/POS command buffers: alignment, bold, double-height
  and double-width text, partial cut. Text is transcoded to **code page 857** so Turkish
  characters (`ğ ş ı İ ö ü ç`) print correctly instead of turning into noise.
- **`logo-raster.js`** — converts a business logo to a 1-bit raster bitmap with `sharp`
  and emits it as a GS v 0 image command.
- **Ticket builders** — separate layouts for kitchen tickets, cashier receipts and a
  printer test page.
- **`setup.js` + the `.bat` / `.vbs` scripts** — a guided first-run setup and Windows
  autostart registration, so a café owner can install it without touching a terminal.

## Requirements

- Node.js 18+
- A network thermal printer reachable on TCP port 9100
- A Supabase project with the `print_jobs` and `printers` tables

## Setup

```bash
npm install
cp .env.example .env    # then fill it in
npm run setup           # interactive: registers the agent, discovers printers
npm start
```

On Windows, `kur.bat` runs the install and setup steps together, and
`otomatik-baslat-ekle.bat` registers the agent to start automatically with the machine.

### Configuration

| Variable | Description |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Service role key — this process is trusted and runs on-premises |
| `BUSINESS_ID` | Tenant this agent belongs to |
| `AGENT_ID` | Assigned during `npm run setup` |
| `AGENT_NAME` | Display name shown in the panel, e.g. `Front Counter PC` |
| `PANEL_URL` | Panel base URL |

`.env` holds a service-role key and must never be committed.

## Notes

Part of the Aleg restaurant platform. The panel and ordering system live in a separate
repository; this component is published on its own because the interesting part — the
ESC/POS layer and the realtime job loop — is useful independently of the rest.
