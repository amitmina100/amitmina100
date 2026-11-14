# Invoice Reconciliation Harness — prototype

A clickable, single-file prototype of a multi-agent accounts-payable harness. Open `index.html` in a browser; no build or server needed.

## What it simulates

Three agents share one orchestration harness that tracks every invoice, exception and approval:

| Agent | Does |
|---|---|
| **Intake** | Receives invoices (supplier portal, AP mailbox PDF, EDI, Peppol), extracts fields, matches vendor + PO, blocks duplicates, retrieves POs, goods receipts, contracts, timesheets and service confirmations. |
| **Reconciliation** | Runs 2-way / 3-way matching line by line (price ±2% and ≤ €50, quantity vs receipt, hours vs timesheet, rate vs contract, VAT treatment) and separates acceptable variation from genuine discrepancies. |
| **Exception & Review** | Routes each discrepancy to the right person (procurement, operations, business owner, finance) with the precise question, evidence and recommended fix; sends reminders; applies the correction and returns the invoice for revalidation. |

The **Orchestrator** then routes approvals (net > €25,000 needs the budget owner), posts to the ERP and schedules the payment run.

## Dummy scenarios

| Invoice | Vendor | Scenario |
|---|---|---|
| NW-20931 | Northwind | Clean 3-way match, touchless |
| BL-40417 | Brightline | €12.40 freight variance accepted within tolerance |
| HP-7781 | Halvorsen | Unit price 8.8% above PO → Procurement |
| CB-55102 | Cobalt | Billed 200, received 180 → Operations |
| KC-2026-118 | Kestrel | 168 h billed, 152 h approved → Business owner, then approval |
| MCS-IE-00871 | Meridian | Irish VAT charged on reverse-charge service → Finance (tax) |
| AFM-1102 | Atlas | 5% uplift vs CPI-capped 3.1% in contract → Business owner |
| NW20931 | Northwind | Duplicate of NW-20931 via email, blocked at intake |
| PC-88210 | Pinecrest | Low-value 2-way match |
| CB-55140 | Cobalt | Goods delivered but no receipt posted → Operations |
| HP-7790 | Halvorsen | Clean match, €41.6k needs budget-owner approval |

## Controls

- **Run / Pause / Step** advance the simulated clock (1 step = 12 minutes).
- **Simulate stakeholder replies** lets simulated people answer after a delay; turn it off to answer every question yourself from the dossier's *Exceptions* tab or the *Waiting on people* queue.
- **Receive new invoice** injects another invoice from the scenario pool.

All companies, people and documents are fictional.
