# n8n-nodes-paycaptain

n8n community nodes for [PayCaptain](https://paycaptain.com), HMRC-recognised UK payroll with built-in banking.

Every record is checked against the published PayCaptain field and business rules **before** it is sent, so a workflow never pushes a record PayCaptain would reject. The rules are generated from the same source as [developer.paycaptain.com](https://developer.paycaptain.com), so the nodes and the docs cannot drift apart.

## Installing

**From n8n:** Settings → Community Nodes → Install, and enter `n8n-nodes-paycaptain` (once it is published to npm).

**Manually from a `.tgz` file** (self-hosted n8n), in n8n's `nodes` folder (`~/.n8n/nodes`, or `%USERPROFILE%\.n8n\nodes` on Windows):

```bash
npm install --legacy-peer-deps /path/to/n8n-nodes-paycaptain-x.y.z.tgz
```

Then restart n8n. Always use `--legacy-peer-deps`. Without it, npm installs an extra copy of `n8n-workflow` beside the node, which `npm audit` flags. n8n already provides `n8n-workflow`, and n8n's own installer skips that copy in the same way.

## The PayCaptain node

One node. Pick a **Resource**, then an **Operation**:

| Resource        | API                                | Operations                                                                      |
| --------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| **Employee**    | `POST /employee`, `GET /employees` | Create or Update (upsert on HR Employee ID + Payroll Code), Get Many            |
| **Shift**       | `POST /shift`                      | Create or Update, Archive                                                       |
| **Pay Element** | `POST /payment`                    | Create or Update, Archive                                                       |
| **Payslip**     | `GET /payslips`                    | Get Many for a pay period, as one item per payslip or one item per payslip line |

The node can also be used as a tool by an n8n AI Agent.

## Credentials

Create a **PayCaptain API** credential with your **API Key**. Request one at [developer.paycaptain.com/api-key](https://developer.paycaptain.com/api-key). The node sends it as the `X-API-Key` header and it never appears in node output.

The credential test sends the key to PayCaptain. A wrong key is rejected; a working key passes.

The credential deliberately has no HTTP Request node support, so n8n doesn't add _Allowed HTTP Request Domains_ to it or _Custom API Call_ to the node. The key can only be used by the PayCaptain node.

## Company Code

Every operation has a required **Company Code** field: the company code issued by the PayCaptain team. It can be an expression, so one workflow can send to several companies.

## What the nodes enforce

- **Field rules**: required fields, `requiredIf` (salary when Salaried, rate of pay when Hourly), allowed values, YYYY-MM-DD dates, email, UK postcode, National Insurance number, 8-digit account number, 6-digit sort code, ranges.
- **Business rules**: date of birth in the past; leave date on or after start date; pay effective date between start and leave dates (a warning if it differs from the start date, because a new employee's must match).
- **History rules** (against what the node has already sent successfully): a payroll code belongs to one person and is never reused; one person's employments never overlap.
- **Change detection**: a record identical to the last one sent successfully is skipped (option _Skip Unchanged Records_, on by default).
- **Data minimisation**: in JSON mode, fields PayCaptain does not recognise are removed and listed as warnings, with a "did you mean" suggestion (for example `thursday` → `thrursday`). Write results return identifiers and the PayCaptain `messageId`, not personal data.
- **Limits and retries**: requests are queued under 5 per second, 100 per minute and 2,000 per hour per n8n instance; `429` and `5xx` are retried with backoff from 1s doubling to 60s, 5 attempts at most; a `400` is never retried and its `messageId` is shown so you can quote it to developer@paycaptain.com.
- **Pagination**: Get Many reads 50 per page until PayCaptain returns `204`.

A record that fails any check is not sent. The node error lists every problem by field. Turn on **Settings → On Error → Continue** to route failures to their own branch with a `validationErrors` array instead of stopping the workflow.

### Input modes

- **Map Each Field**: required fields on the node, optional ones under _Additional Fields_. Dates can come from the date picker or an expression.
- **Use JSON**: send an object with PayCaptain API field names. Defaults to the incoming item (`{{ $json }}`). Any `company` in the JSON is replaced by the Company Code field. Numeric strings are converted to numbers and `"true"`/`"false"` to booleans; numbers are written as strings where the API expects strings.

### Payslip money values

**Payslip → Get Many** has a **Money Values** setting for payslip totals (totals, year to date, previous and this employment) and each line's `total`:

- **Number, Rounded to 2 Decimal Places** (default): `1000.5`, for nodes that do maths with the values. A JSON number cannot keep a trailing zero.
- **Text With 2 Decimal Places**: `"1000.50"`, for spreadsheets, CSV files and journals.
- **As Returned by PayCaptain**: unchanged.

A line's per-unit `amount` is never changed, because rates can need more than 2 decimal places.

### Options

- **Skip Unchanged Records**: on by default.
- **Validate Only**: check records without sending them. Useful for a dry run against a whole HR export.
- **Weekly Hours in Hundredths** (Employee): divide Normal Weekly Hours by 100 when your source system stores `4000` for 40 hours.

## Your responsibilities

The node cannot see everything, so these stay with your workflow:

- Send **PAYE employees only**: not contractors, freelancers, the self-employed or agency workers paid by an agency.
- Send **approved shifts only**: put an approval step before the PayCaptain node (Shift resource).
- A **new** employee's Pay Effective Date must equal their Start Date. Whenever salary, rate of pay or pay basis changes, move Pay Effective Date to the date of the change.
- Payroll codes are never changed once assigned; a returning employee gets a new one.

## Example workflows

Import these from the [`examples`](examples) folder (**Workflows → Import from File**), then select your PayCaptain API credential and set your Company Code.

- **[Payslip lines for a pay period](examples/payslip-lines-for-a-pay-period.json)**: one item per payslip line, with totals as text to 2 decimal places, ready for a spreadsheet or journal.
- **[Check employees without sending](examples/validate-employees-dry-run.json)**: runs employee records from your HR system through every PayCaptain rule with **Validate Only** on. Records that fail come out with a `validationErrors` list, and nothing is sent.

## Notes

- Change detection and the history rules use the workflow's static data, which n8n saves only for **active** (production) executions. Manual test runs always send.
- The rate-limit queue is per n8n process. In queue mode with several workers, keep PayCaptain workflows on one worker or lower their concurrency.
- Field names follow API v1.0.1 exactly, including `thrursday` and, in payslip output, `hrEmployee_Id`, `MailingCountry`, `employeePensoin` and `employerPensoin`.

## Development

```bash
npm install
npm run generate   # regenerate fields from ../developer-docs/data/fields.json
npm run lint
npm test           # builds, then runs the node tests against mocked PayCaptain responses
npm run dev        # runs n8n locally with these nodes
```

`nodes/shared/spec.ts` and `nodes/shared/fieldProperties.ts` are generated. To change a field, change `data/fields.json` in the developer docs repo and run `npm run generate`.

## Licence

MIT. See [LICENSE](LICENSE).

## Compatibility

Built with `@n8n/node-cli` 0.58 against `n8n-workflow` 2.49 (n8n community node API version 1). Not yet run inside a live n8n instance.

## Resources

- [PayCaptain developer documentation](https://developer.paycaptain.com)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- Support: developer@paycaptain.com
