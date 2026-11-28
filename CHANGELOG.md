# Changelog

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
