// Client-side validation for PayCaptain records. Ported from the developer
// site's playground validator (developer-docs/src/assets/validate.js), so a
// record that passes here passes the published field and business rules.

import type { Entity, FieldSpec } from './spec';
import { SPEC } from './spec';

export interface Issue {
	field: string;
	message: string;
}

export interface ValidationResult {
	errors: Issue[];
	warnings: Issue[];
}

export type PayCaptainRecord = Record<string, string | number | boolean | null>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/;

export function isIsoDate(s: unknown): s is string {
	if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const describe = (v: unknown) =>
	v === null
		? 'null'
		: Array.isArray(v)
			? 'an array'
			: typeof v === 'object'
				? 'an object'
				: `a ${typeof v}`;

function distance(a: string, b: string): number {
	a = a.toLowerCase();
	b = b.toLowerCase();
	const row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = row[0];
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = row[j];
			row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return row[b.length];
}

function closest(name: string, names: string[]): string | null {
	let best: string | null = null;
	let score = 3;
	for (const n of names) {
		const d = distance(name, n);
		if (d < score) [best, score] = [n, d];
	}
	return best;
}

export function specFor(entity: Entity): Map<string, FieldSpec> {
	return new Map(SPEC[entity].map((f) => [f.name, f]));
}

/** Turns a date-ish value (n8n dateTime string, Luxon DateTime, JS Date) into YYYY-MM-DD. */
function toIsoDate(v: unknown): unknown {
	if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
	if (
		v &&
		typeof v === 'object' &&
		typeof (v as { toISODate?: unknown }).toISODate === 'function'
	) {
		return (v as { toISODate: () => string }).toISODate();
	}
	if (typeof v === 'string') {
		const m = ISO_DATE_PREFIX.exec(v.trim());
		if (m) return m[1];
		return v.trim();
	}
	return v;
}

export interface NormaliseOptions {
	company: string;
	weeklyHoursInHundredths?: boolean;
}

/**
 * Cleans an input record into the payload PayCaptain expects:
 * trims strings, writes dates as YYYY-MM-DD, coerces unambiguous number and
 * boolean strings, drops empty optional values, removes fields PayCaptain does
 * not recognise (data minimisation) and sets company / mailingCountry.
 */
export function normalise(
	entity: Entity,
	input: Record<string, unknown>,
	opts: NormaliseOptions,
): { record: PayCaptainRecord; warnings: Issue[] } {
	const fields = specFor(entity);
	const warnings: Issue[] = [];
	const record: PayCaptainRecord = {};

	for (const [name, raw] of Object.entries(input)) {
		const f = fields.get(name);
		if (!f) {
			const near = closest(name, [...fields.keys()]);
			warnings.push({
				field: name,
				message: near
					? `Not a field PayCaptain recognises, so it was not sent. Did you mean ${near}?`
					: 'Not a field PayCaptain recognises, so it was not sent.',
			});
			continue;
		}
		let v: unknown = raw;
		if (v === undefined) continue;
		if (f.format === 'date') v = toIsoDate(v);
		if (typeof v === 'string') v = v.trim();
		if (v === '') continue; // empty means not provided; a required field is then reported as missing
		if (v === null && !f.nullable && !f.required) continue;

		if (
			(f.type === 'number' || f.type === 'integer') &&
			typeof v === 'string' &&
			/^-?\d+(\.\d+)?$/.test(v)
		) {
			v = Number(v);
		} else if (f.type === 'boolean' && typeof v === 'string' && /^(true|false)$/i.test(v)) {
			v = v.toLowerCase() === 'true';
		} else if (f.type === 'string' && typeof v === 'number' && Number.isFinite(v)) {
			v = String(v);
		}
		if (typeof v === 'object' && v !== null) {
			record[name] = v as unknown as string; // left for the validator to reject with a clear message
			continue;
		}
		record[name] = v as string | number | boolean | null;
	}

	if (fields.has('company')) record.company = opts.company;
	if (fields.has('mailingCountry') && record.mailingCountry === undefined)
		record.mailingCountry = 'United Kingdom';
	if (opts.weeklyHoursInHundredths && typeof record.normalWeeklyHours === 'number') {
		record.normalWeeklyHours = Math.round(record.normalWeeklyHours) / 100;
	}
	return { record, warnings };
}

function typeMatches(f: FieldSpec, v: unknown): boolean {
	if (v === null) return !!f.nullable;
	if (f.type === 'integer') return Number.isInteger(v);
	if (f.type === 'number') return typeof v === 'number' && Number.isFinite(v);
	return typeof v === f.type;
}

/** Field-level rules: required, requiredIf, type, enum, format, pattern, range. */
export function validateFields(entity: Entity, data: PayCaptainRecord): ValidationResult {
	const errors: Issue[] = [];
	const warnings: Issue[] = [];
	const fields = SPEC[entity];

	for (const f of fields) {
		if (data[f.name] !== undefined) continue;
		if (f.required) errors.push({ field: f.name, message: 'Required.' });
		else if (f.requiredIf) {
			const conds = Object.entries(f.requiredIf);
			if (conds.every(([k, val]) => data[k] === val)) {
				errors.push({
					field: f.name,
					message: `Required when ${conds.map(([k, val]) => `${k} is "${val}"`).join(' and ')}.`,
				});
			}
		}
	}

	const byName = specFor(entity);
	for (const [name, v] of Object.entries(data)) {
		const f = byName.get(name);
		if (!f) continue;
		if (!typeMatches(f, v)) {
			const want = f.type === 'integer' ? 'a whole number' : `a ${f.type}`;
			errors.push({ field: name, message: `Must be ${want}, not ${describe(v)}.` });
			continue;
		}
		if (v === null) continue;
		if (f.enum && !f.enum.includes(v as string)) {
			errors.push({
				field: name,
				message: `Must be exactly one of ${f.enum.map((x) => JSON.stringify(x)).join(', ')}.`,
			});
			continue;
		}
		if (typeof v === 'string') {
			if (f.minLength && v.length < f.minLength)
				errors.push({ field: name, message: 'Must not be empty.' });
			else if (f.format === 'date' && !isIsoDate(v))
				errors.push({ field: name, message: 'Must be a real date written as YYYY-MM-DD.' });
			else if (f.format === 'email' && !EMAIL.test(v))
				errors.push({ field: name, message: 'Must be a valid email address.' });
			else if (f.format === 'uri' && !/^https?:\/\/\S+$/.test(v))
				errors.push({ field: name, message: 'Must be a full URL starting https://.' });
			else if (f.pattern && f.format !== 'date' && !new RegExp(f.pattern).test(v))
				errors.push({
					field: name,
					message: f.rule ? `Does not meet the rule: ${f.rule}` : 'Is not in the required format.',
				});
		}
		if (typeof v === 'number') {
			if (f.minimum !== undefined && v < f.minimum)
				errors.push({ field: name, message: `Must be ${f.minimum} or more.` });
			if (f.maximum !== undefined && v > f.maximum)
				errors.push({ field: name, message: `Must be ${f.maximum} or less.` });
		}
	}
	return { errors, warnings };
}

/** Cross-field business rules from developer.paycaptain.com/rules that can be checked on one record. */
export function businessChecks(
	entity: Entity,
	d: PayCaptainRecord,
	today = new Date().toISOString().slice(0, 10),
): ValidationResult {
	const errors: Issue[] = [];
	const warnings: Issue[] = [];
	const s = (k: string) => d[k] as string;
	const dates = (...k: string[]) => k.every((x) => isIsoDate(d[x]));
	if (entity === 'employee') {
		if (dates('dateOfBirth') && s('dateOfBirth') >= today)
			errors.push({ field: 'dateOfBirth', message: 'Must be a date in the past.' });
		if (dates('startDate', 'leaveDate') && s('leaveDate') < s('startDate'))
			errors.push({ field: 'leaveDate', message: 'Must be on or after startDate.' });
		if (dates('startDate', 'payEffectiveDate') && s('payEffectiveDate') < s('startDate'))
			errors.push({ field: 'payEffectiveDate', message: 'Must be on or after startDate.' });
		if (dates('leaveDate', 'payEffectiveDate') && s('payEffectiveDate') > s('leaveDate'))
			errors.push({ field: 'payEffectiveDate', message: 'Must be on or before leaveDate.' });
		if (dates('startDate', 'payEffectiveDate') && s('payEffectiveDate') !== s('startDate'))
			warnings.push({
				field: 'payEffectiveDate',
				message: 'If this is a new employee, it must equal startDate.',
			});
		if (typeof d.normalWeeklyHours === 'number' && d.normalWeeklyHours > 168)
			errors.push({
				field: 'normalWeeklyHours',
				message:
					'More than 168 hours a week. If your system stores hundredths, turn on the Weekly Hours in Hundredths option.',
			});
		if (d.payBasis === 'Hourly' && d.salary !== undefined)
			warnings.push({ field: 'salary', message: 'Ignored for Hourly employees. Send rateOfPay.' });
		if (d.payBasis === 'Salaried' && d.rateOfPay !== undefined)
			warnings.push({
				field: 'rateOfPay',
				message: 'Ignored for Salaried employees. Send salary.',
			});
	}
	if (entity === 'shift') {
		if (d.payBasis === 'Hourly' && typeof d.units === 'number' && d.units > 24)
			warnings.push({ field: 'units', message: 'More than 24 hours in one shift.' });
		if (d.sicknessDayType !== undefined && d.type !== 'Sickness')
			warnings.push({ field: 'sicknessDayType', message: 'Only used when type is "Sickness".' });
	}
	return { errors, warnings };
}

export function validate(entity: Entity, record: PayCaptainRecord): ValidationResult {
	const a = validateFields(entity, record);
	const b = businessChecks(entity, record);
	return { errors: [...a.errors, ...b.errors], warnings: [...a.warnings, ...b.warnings] };
}

export function formatIssues(issues: Issue[]): string {
	return issues.map((i) => (i.field ? `${i.field}: ${i.message}` : i.message)).join('\n');
}
