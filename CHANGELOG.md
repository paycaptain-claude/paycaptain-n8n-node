# Changelog

## 0.4.3

- Required dropdowns (Gender, Pay Basis, Shift Type, Shift Pay Basis) start on "Choose…" instead of an empty default, so the source passes n8n's attested-source lint. Nothing is sent until a real option is chosen.

## 0.4.2

- Credential test is now declarative (no deprecated `request` helper), so the package passes `@n8n/scan-community-package`. A wrong key is still rejected; a valid key passes.
- First release published from GitHub Actions with npm Trusted Publishing and provenance.

## 0.4.1

- Not published (publish workflow failed).
- MIT LICENSE (PayCaptain Payroll Solutions Limited) and example workflows.

## 0.4.0

- Payslip Get Many: Money Values setting. Totals and line totals rounded to 2 decimal places by default, or returned as text with exactly 2 decimal places ("1000.50").

## 0.3.3

- Icon file renamed so browsers fetch the new icon instead of a cached copy of the old one.

## 0.3.2

- Icon is the PayCaptain mark on a white square, matching PayCaptain_1738.jpg.

## 0.3.0

- Credential holds the API key only. Base URL is fixed to https://api.paycaptain.com.
- Company Code is a required field on every operation (removed from the credential and node options).
- The node sends the X-API-Key header itself. n8n no longer adds "Allowed HTTP Request Domains" to the credential or "Custom API Call" to the node.
- The credential test checks the key against PayCaptain (401/403 = rejected).

## 0.2.0

- One PayCaptain node with Employee, Shift, Pay Element and Payslip resources, replacing the separate nodes.
- Removed the PayCaptain Trigger.

## 0.1.0

- PayCaptain API credential (API key, company code, base URL).
- PayCaptain Employee: Create or Update, Get Many.
- PayCaptain Shift: Create or Update, Archive.
- PayCaptain Pay Element: Create or Update, Archive.
- PayCaptain Payslip: Get Many by pay period, per payslip or per line.
- PayCaptain Trigger: Employee Created or Updated (polling).
- Validation generated from developer.paycaptain.com field spec (API v1.0.1), change detection, rate limiting and retries.
