'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeContext, ok, employee } = require('./helpers');

const { PayCaptain } = require('../dist/nodes/PayCaptain/PayCaptain.node.js');
const { PayCaptainApi } = require('../dist/credentials/PayCaptainApi.credentials.js');
const { validate, normalise } = require('../dist/nodes/shared/validate.js');
const { rateLimitWait } = require('../dist/nodes/shared/transport.js');

// One node: each call names the resource the old per-capability node handled.
const RESOURCE = {
	employee: 'employee',
	shift: 'shift',
	payElement: 'payElement',
	payslip: 'payslip',
};
const run = (resource, ctx) => {
	const params = ctx.params;
	if (params.resource === undefined) params.resource = RESOURCE[resource];
	if (params.companyCode === undefined) params.companyCode = 'ABC';
	return new PayCaptain().execute.call(ctx);
};

// ---------- Employee: Create or Update ----------

function mappedEmployeeParams(overrides = {}) {
	const e = employee();
	const { salary, ...rest } = e;
	return {
		operation: 'upsert',
		inputMode: 'fields',
		...rest,
		dateOfBirth: '2000-01-01T00:00:00', // as n8n's date picker sends it
		salary,
		additionalFields: { thrursday: true, niNumber: 'AB123456C' },
		options: {},
		...overrides,
	};
}

test('E: mapped employee is validated, normalised and posted with the credential', async () => {
	const ctx = makeContext({ params: mappedEmployeeParams(), responses: [ok()] });
	const [out] = await run('employee', ctx);
	assert.equal(ctx.calls.length, 1);
	const call = ctx.calls[0];
	assert.equal(call.headers['X-API-Key'], 'test-key'); // I-01: X-API-Key on every request
	assert.equal(call.method, 'POST');
	assert.equal(call.url, 'https://api.paycaptain.com/employee');
	assert.equal(call.body.company, 'ABC');
	assert.equal(call.body.mailingCountry, 'United Kingdom');
	assert.equal(call.body.dateOfBirth, '2000-01-01');
	assert.equal(call.body.thrursday, true);
	assert.equal(out[0].json.success, true);
	assert.equal(out[0].json.sent, true);
	assert.equal(out[0].json.messageId, '63052d35-0845-4d49-b8ae-588640867757');
	assert.equal(out[0].json.firstName, undefined, 'output carries identifiers, not personal data');
});

test('E-17/E-18: unchanged employee is skipped, a changed one is sent', async () => {
	const staticData = {};
	await run(
		'employee',
		makeContext({ params: mappedEmployeeParams(), responses: [ok()], staticData }),
	);
	const again = makeContext({ params: mappedEmployeeParams(), staticData });
	const [out] = await run('employee', again);
	assert.equal(again.calls.length, 0);
	assert.equal(out[0].json.sent, false);
	assert.match(out[0].json.skipped, /Unchanged/);
	const changed = makeContext({
		params: mappedEmployeeParams({ lastName: 'Smyth' }),
		responses: [ok()],
		staticData,
	});
	await run('employee', changed);
	assert.equal(changed.calls.length, 1);
});

test('E-01/E-03/E-04: invalid employee is not sent and every problem is listed', async () => {
	const params = mappedEmployeeParams({ gender: '', mailingPostalCode: 'PC1 234' });
	await assert.rejects(run('employee', makeContext({ params })), (err) => {
		assert.match(err.message, /does not meet PayCaptain's rules/);
		assert.match(err.description, /gender: Required/);
		assert.match(err.description, /mailingPostalCode/);
		return true;
	});
	const ctx = makeContext({ params, continueOnFail: true });
	const [out] = await run('employee', ctx);
	assert.equal(ctx.calls.length, 0);
	assert.equal(out[0].json.success, false);
	assert.equal(out[0].json.validationErrors.length, 2);
});

test('E-02: Salaried without salary is rejected; Hourly needs rateOfPay', () => {
	const e = employee();
	delete e.salary;
	const { record } = normalise('employee', e, { company: 'ABC' });
	assert.ok(validate('employee', record).errors.some((x) => x.field === 'salary'));
	const hourly = normalise('employee', { ...e, payBasis: 'Hourly' }, { company: 'ABC' }).record;
	assert.ok(validate('employee', hourly).errors.some((x) => x.field === 'rateOfPay'));
	const fixed = normalise(
		'employee',
		{ ...e, payBasis: 'Hourly', rateOfPay: 15.25 },
		{ company: 'ABC' },
	).record;
	assert.deepEqual(validate('employee', fixed).errors, []);
});

test('validator rejects and accepts the same values as the developer site', () => {
	const bad = [
		['gender', 'male'],
		['gender', 'Other'],
		['mailingPostalCode', 'PC1 234'],
		['mailingPostalCode', 'SW1A1AA'],
		['mailingPostalCode', 'XSW1A 1AAX'],
		['mailingCountry', 'UK'],
		['dateOfBirth', '01/01/2000'],
		['startDate', '2023-13-01'],
		['payBasis', 'Daily'],
		['niNumber', 'QQ123456C'],
		['niNumber', 'AB 12 34 56 C'],
		['starterDeclaration', 'D'],
		['bankAccountNumber', '1234567'],
		['bankAccountSortCode', '12-34-56'],
		['email', 'not-an-email'],
		['leaveDate', '2023-01-01'],
		['dateOfBirth', '2999-01-01'],
		['payEffectiveDate', '2023-11-30'],
	];
	for (const [k, v] of bad) {
		const { record } = normalise('employee', { ...employee(), [k]: v }, { company: 'ABC' });
		assert.ok(validate('employee', record).errors.length > 0, `${k}=${v} should be rejected`);
	}
	const good = [
		['mailingPostalCode', 'M1 1AE'],
		['mailingPostalCode', 'ec1a 1bb'],
		['mailingPostalCode', 'GIR 0AA'],
		['niNumber', 'AB123456C'],
		['leaveDate', '2024-01-01'],
		['bankAccountNumber', '01234567'],
	];
	for (const [k, v] of good) {
		const { record } = normalise('employee', { ...employee(), [k]: v }, { company: 'ABC' });
		assert.deepEqual(validate('employee', record).errors, [], `${k}=${v} should be accepted`);
	}
});

test('JSON mode strips unknown fields, coerces numbers and suggests misspellings', async () => {
	const json = { ...employee(), salary: '12000', thursday: true, internalNotes: 'x' };
	const ctx = makeContext({
		params: {
			operation: 'upsert',
			inputMode: 'json',
			jsonBody: json,
			companyCode: 'XYZ',
			options: {},
		},
		responses: [ok()],
	});
	const [out] = await run('employee', ctx);
	const body = ctx.calls[0].body;
	assert.equal(body.salary, 12000);
	assert.equal(body.company, 'XYZ');
	assert.equal(body.thursday, undefined);
	assert.equal(body.internalNotes, undefined);
	assert.ok(
		out[0].json.warnings.some((w) => w.field === 'thursday' && /thrursday/.test(w.message)),
	);
});

test('Weekly Hours in Hundredths divides by 100; 4000 hours is otherwise rejected', async () => {
	const json = { ...employee(), normalWeeklyHours: 4000 };
	await assert.rejects(
		run(
			'employee',
			makeContext({
				params: { operation: 'upsert', inputMode: 'json', jsonBody: json, options: {} },
			}),
		),
		/does not meet/,
	);
	const ctx = makeContext({
		params: {
			operation: 'upsert',
			inputMode: 'json',
			jsonBody: json,
			options: { weeklyHoursInHundredths: true },
		},
		responses: [ok()],
	});
	await run('employee', ctx);
	assert.equal(ctx.calls[0].body.normalWeeklyHours, 40);
});

test('Validate Only checks without sending', async () => {
	const ctx = makeContext({ params: mappedEmployeeParams({ options: { validateOnly: true } }) });
	const [out] = await run('employee', ctx);
	assert.equal(ctx.calls.length, 0);
	assert.equal(out[0].json.valid, true);
});

test('E-12/E-15: payroll code reuse and overlapping employments are rejected', async () => {
	const staticData = {};
	await run(
		'employee',
		makeContext({ params: mappedEmployeeParams(), responses: [ok()], staticData }),
	);
	// someone else with the same payroll code
	await assert.rejects(
		run(
			'employee',
			makeContext({ params: mappedEmployeeParams({ hrEmployeeId: '555' }), staticData }),
		),
		(err) => /Already used for HR Employee ID 9876543210/.test(err.description),
	);
	// same person, new code, overlapping the open employment
	await assert.rejects(
		run(
			'employee',
			makeContext({
				params: mappedEmployeeParams({
					payrollCode: '124',
					startDate: '2024-06-01',
					payEffectiveDate: '2024-06-01',
				}),
				staticData,
			}),
		),
		(err) => /Overlaps/.test(err.description),
	);
	// E-16: after a leave date, a later non-overlapping employment is accepted
	await run(
		'employee',
		makeContext({
			params: mappedEmployeeParams({ additionalFields: { leaveDate: '2024-03-31' } }),
			responses: [ok()],
			staticData,
		}),
	);
	const rehire = makeContext({
		params: mappedEmployeeParams({
			payrollCode: '124',
			startDate: '2024-06-01',
			payEffectiveDate: '2024-06-01',
		}),
		responses: [ok()],
		staticData,
	});
	await run('employee', rehire);
	assert.equal(rehire.calls.length, 1);
});

// ---------- Transport ----------

test('I-07: a 400 is not retried and surfaces the messageId', async () => {
	const ctx = makeContext({
		params: mappedEmployeeParams(),
		responses: [
			{
				statusCode: 400,
				body: { success: false, message: 'There was an issue.', messageId: '76eadc6a' },
			},
		],
	});
	await assert.rejects(run('employee', ctx), (err) => {
		assert.match(err.description, /76eadc6a/);
		return true;
	});
	assert.equal(ctx.calls.length, 1);
});

test('I-02/I-03: 429 and 5xx are retried with backoff', async () => {
	const ctx = makeContext({
		params: mappedEmployeeParams(),
		responses: [{ statusCode: 429, body: {} }, { statusCode: 503, body: {} }, ok()],
	});
	const started = Date.now();
	const [out] = await run('employee', ctx);
	assert.equal(ctx.calls.length, 3);
	assert.ok(Date.now() - started >= 3000, 'waited 1s then 2s');
	assert.equal(out[0].json.sent, true);
});

test('I-05/I-06: rate-limit windows hold requests back', () => {
	const now = 10_000_000;
	assert.equal(rateLimitWait(now, []), 0);
	const fiveThisSecond = [now - 900, now - 700, now - 500, now - 300, now - 100];
	assert.ok(rateLimitWait(now, [...fiveThisSecond]) > 0);
	const hundredThisMinute = Array.from({ length: 100 }, (_, k) => now - 59_000 + k * 500);
	const wait = rateLimitWait(now, [...hundredThisMinute]);
	assert.ok(wait > 0 && wait <= 60_000);
});

// ---------- Shift and Pay Element ----------

const shiftParams = (op) => ({
	operation: op,
	inputMode: 'fields',
	shiftId: 'SH-000481',
	hrEmployeeId: '9876543210',
	payrollCode: '123',
	date: '2026-11-02T00:00:00',
	type: 'Working',
	payBasis: 'Hourly',
	units: 7.5,
	rate: 15.25,
	additionalFields: {},
	options: {},
});

test('A: shift Create or Update sends archived false; Archive sends archived true (A-07)', async () => {
	const staticData = {};
	const up = makeContext({ params: shiftParams('upsert'), responses: [ok()], staticData });
	await run('shift', up);
	assert.equal(up.calls[0].url, 'https://api.paycaptain.com/shift');
	assert.equal(up.calls[0].body.archived, false);
	assert.equal(up.calls[0].body.date, '2026-11-02');
	const ar = makeContext({ params: shiftParams('archive'), responses: [ok()], staticData });
	const [out] = await run('shift', ar);
	assert.equal(ar.calls.length, 1, 'archiving counts as a change and is resubmitted');
	assert.equal(ar.calls[0].body.archived, true);
	assert.equal(out[0].json.archived, true);
});

test('A-03/A-05/A-09: invalid shift type, empty shiftId and Salaried basis are rejected', async () => {
	const ctx = makeContext({
		params: { ...shiftParams('upsert'), shiftId: '', type: 'Overtime', payBasis: 'Salaried' },
		continueOnFail: true,
	});
	const [out] = await run('shift', ctx);
	const fields = out[0].json.validationErrors.map((e) => e.field).sort();
	assert.deepEqual(fields, ['payBasis', 'shiftId', 'type']);
});

test('P: pay element is posted to /payment; P-06 rejects a bad date', async () => {
	const params = {
		operation: 'upsert',
		inputMode: 'fields',
		paymentId: 'PM-000912',
		hrEmployeeId: '9876543210',
		payrollCode: '123',
		payCode: 'Bonus',
		date: '2026-11-28',
		units: 1,
		rate: 250,
		additionalFields: { description: 'Quarterly bonus' },
		options: {},
	};
	const ctx = makeContext({ params, responses: [ok()] });
	await run('payElement', ctx);
	assert.equal(ctx.calls[0].url, 'https://api.paycaptain.com/payment');
	assert.equal(ctx.calls[0].body.description, 'Quarterly bonus');
	await assert.rejects(
		run('payElement', makeContext({ params: { ...params, date: '28/11/2026' } })),
		(err) => /date: Must be a real date/.test(err.description),
	);
});

// ---------- Reads ----------

const page = (n, start = 0) =>
	Array.from({ length: n }, (_, k) => ({
		hrEmployeeId: String(start + k),
		payrollCode: 'P' + (start + k),
	}));

test('I-08: Get Many employees follows pages until a 204', async () => {
	const ctx = makeContext({
		params: {
			operation: 'getAll',
			returnAll: true,
			filters: { includeFormer: true, lastModifiedDate: '2026-11-01T00:00:00' },
		},
		responses: [
			{ statusCode: 200, body: page(50) },
			{ statusCode: 200, body: page(50, 50) },
			{ statusCode: 204, body: '' },
		],
	});
	const [out] = await run('employee', ctx);
	assert.equal(out.length, 100);
	assert.deepEqual(
		ctx.calls.map((c) => c.qs.page),
		[1, 2, 3],
	);
	assert.equal(ctx.calls[0].qs.company, 'ABC');
	assert.equal(ctx.calls[0].qs.lastModifiedDate, '2026-11-01');
	assert.equal(ctx.calls[0].qs.includeFormer, true);
});

test('Get Many respects the limit', async () => {
	const ctx = makeContext({
		params: { operation: 'getAll', returnAll: false, limit: 60, filters: {} },
		responses: [
			{ statusCode: 200, body: page(50) },
			{ statusCode: 200, body: page(50, 50) },
		],
	});
	const [out] = await run('employee', ctx);
	assert.equal(out.length, 60);
	assert.equal(ctx.calls.length, 2);
});

const payslip = {
	payslip: { id: 'ps1', payPeriod: '2026-11', date: '2026-11-28', payGroup: 'Monthly' },
	employee: {
		hrEmployee_Id: '9876543210',
		payrollCode: '123',
		firstName: 'Jason',
		lastName: 'Smith',
	},
	totals: { gross: 1000, net: 800 },
	payslipLines: [
		{ payslipLineId: 'l1', payslipId: 'ps1', code: 'Salary', total: 1000 },
		{ payslipLineId: 'l2', payslipId: 'ps1', code: 'Tax', total: -200, isDeduction: true },
	],
};

test('I-09: payslips by pay period, one item per payslip or per line', async () => {
	const ctx = makeContext({
		params: {
			operation: 'getAll',
			payPeriod: '2026-11',
			returnAll: true,
			output: 'payslips',
			options: {},
		},
		responses: [{ statusCode: 200, body: [payslip] }],
	});
	const [out] = await run('payslip', ctx);
	assert.equal(out.length, 1);
	assert.equal(ctx.calls[0].qs.payPeriod, '2026-11');
	const lines = makeContext({
		params: {
			operation: 'getAll',
			payPeriod: '2026-11',
			returnAll: true,
			output: 'lines',
			options: {},
		},
		responses: [{ statusCode: 200, body: [payslip] }],
	});
	const [rows] = await run('payslip', lines);
	assert.equal(rows.length, 2);
	assert.equal(rows[1].json.hrEmployeeId, '9876543210');
	assert.equal(rows[1].json.code, 'Tax');
	assert.equal(rows[1].json.payPeriod, '2026-11');
});

// ---------- Credential ----------

const { injectDomainRestrictionFields } = require('n8n-workflow');

test('Credential has only the API key, so n8n adds no domain list and no Custom API Call', () => {
	const c = new PayCaptainApi();
	assert.deepEqual(
		c.properties.map((p) => p.name),
		['apiKey'],
	);
	assert.ok(c.properties[0].typeOptions.password);
	// n8n injects both only when a credential has `authenticate` (or extends OAuth)
	assert.equal(c.authenticate, undefined);
	assert.equal(c.extends, undefined);
	assert.deepEqual(
		injectDomainRestrictionFields(c).map((p) => p.name),
		['apiKey'],
	);
	const d = new PayCaptain().description;
	assert.equal(d.credentials[0].testedBy, undefined);
	for (const p of d.properties.filter((x) => x.name === 'resource' || x.name === 'operation')) {
		assert.ok(!p.options.some((o) => /Custom API Call/.test(o.name)));
	}
});

test('Company Code is a required field on every resource and operation', async () => {
	const d = new PayCaptain().description;
	const cc = d.properties.filter((p) => p.name === 'companyCode');
	assert.equal(cc.length, 1);
	assert.equal(cc[0].required, true);
	assert.equal(cc[0].displayOptions, undefined, 'shown for every resource and operation');
	const ctx = makeContext({
		params: { ...mappedEmployeeParams(), resource: 'employee', companyCode: '  ' },
	});
	await assert.rejects(new PayCaptain().execute.call(ctx), /Company Code is required/);
	assert.equal(ctx.calls.length, 0);
});

test('Credential test: sends the key, accepts a 400 (no company), rejects gateway Forbidden/Unauthorized', () => {
	const { request, rules } = new PayCaptainApi().test;
	assert.equal(request.baseURL + request.url, 'https://api.paycaptain.com/employees');
	assert.equal(request.headers['X-API-Key'], '={{$credentials.apiKey}}');
	assert.equal(request.ignoreHttpStatusErrors, true);
	// n8n applies responseSuccessBody rules with lodash.get(body, key) === value
	const failsWith = (body) => rules.find((r) => body?.[r.properties.key] === r.properties.value);
	assert.ok(failsWith({ message: 'Forbidden' }), 'wrong key (403) is rejected');
	assert.ok(failsWith({ message: 'Unauthorized' }), 'missing key (401) is rejected');
	assert.equal(
		failsWith({ success: false, message: 'company is required' }),
		undefined,
		'400 means key accepted',
	);
	assert.equal(failsWith([]), undefined, '200 with data is accepted');
});

// ---------- Payslip money formatting ----------

const { roundMoney, formatMoney } = require('../dist/nodes/shared/money.js');

const messyPayslip = () => ({
	payslip: { id: 'ps1', payPeriod: '2026-11', date: '2026-11-28' },
	employee: { hrEmployee_Id: '9876543210', payrollCode: '123' },
	totals: { gross: 1000.5, net: 812.3449999, tax: 100, employeePensoin: 25.005 },
	ytd: { gross: 8004 },
	payslipLines: [
		{ payslipLineId: 'l1', code: 'Hourly', units: 7, amount: 15.2534, total: 106.7738 },
		{ payslipLineId: 'l2', code: 'Tax', total: -100 },
	],
});

const payslipRun = (moneyFormat, output = 'payslips') =>
	run(
		'payslip',
		makeContext({
			params: { operation: 'getAll', payPeriod: '2026-11', returnAll: true, output, moneyFormat },
			responses: [{ statusCode: 200, body: [messyPayslip()] }],
		}),
	);

test('Money: rounds half away from zero without float drift', () => {
	assert.equal(roundMoney(1.005), 1.01);
	assert.equal(roundMoney(-1.005), -1.01);
	assert.equal(roundMoney(812.3449999), 812.34);
	assert.equal(roundMoney(106.7738), 106.77);
	assert.equal(formatMoney(1000.5, 'text'), '1000.50');
	assert.equal(formatMoney(-100, 'text'), '-100.00');
	assert.equal(formatMoney('12.3', 'rounded'), 12.3);
	assert.equal(formatMoney(null, 'text'), null);
	assert.equal(formatMoney('n/a', 'text'), 'n/a');
});

test('Money: default rounds totals and line totals, leaves per-unit amount', async () => {
	const [[item]] = await payslipRun('rounded');
	assert.deepEqual(item.json.totals, {
		gross: 1000.5,
		net: 812.34,
		tax: 100,
		employeePensoin: 25.01,
	});
	assert.equal(item.json.payslipLines[0].total, 106.77);
	assert.equal(item.json.payslipLines[0].amount, 15.2534);
	assert.equal(item.json.payslip.id, 'ps1');
});

test('Money: text gives exactly 2 decimal places, per payslip and per line', async () => {
	const [[item]] = await payslipRun('text');
	assert.equal(item.json.totals.gross, '1000.50');
	assert.equal(item.json.totals.tax, '100.00');
	assert.equal(item.json.ytd.gross, '8004.00');
	assert.equal(item.json.payslipLines[1].total, '-100.00');
	const [lines] = await payslipRun('text', 'lines');
	assert.deepEqual(
		lines.map((l) => l.json.total),
		['106.77', '-100.00'],
	);
	assert.equal(lines[0].json.amount, 15.2534);
});

test('Money: As Returned leaves values untouched', async () => {
	const [[item]] = await payslipRun('raw');
	assert.equal(item.json.totals.net, 812.3449999);
	assert.equal(item.json.payslipLines[0].total, 106.7738);
});

test('Required dropdowns start on "Choose…", which sends nothing and is reported as required', async () => {
	const d = new PayCaptain().description;
	const required = d.properties.filter((p) => p.type === 'options' && p.required);
	assert.ok(required.length >= 4);
	for (const p of required) {
		assert.equal(p.default, '', `${p.name} has no real default`);
		assert.deepEqual(p.options[0], { name: 'Choose…', value: '' });
		assert.ok(
			p.options.some((o) => o.value === p.default),
			`${p.name} default is one of its options`,
		);
	}
	const ctx = makeContext({
		params: { ...mappedEmployeeParams({ gender: '' }), resource: 'employee', companyCode: 'ABC' },
		continueOnFail: true,
	});
	const [out] = await new PayCaptain().execute.call(ctx);
	assert.equal(ctx.calls.length, 0);
	assert.ok(
		out[0].json.validationErrors.some((e) => e.field === 'gender' && e.message === 'Required.'),
	);
});
