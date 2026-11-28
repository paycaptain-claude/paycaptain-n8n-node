import type { IDataObject } from 'n8n-workflow';

export type MoneyFormat = 'rounded' | 'text' | 'raw';

// Money on a payslip: every value in these objects, plus each line's `total`.
// A line's `amount` is a per-unit rate and can need more than 2 decimal places,
// so it is left as PayCaptain returns it.
const MONEY_OBJECTS = ['totals', 'ytd', 'previousEmployment', 'thisEmployment'];

/** Rounds half away from zero to 2 decimal places, avoiding float drift (1.005 -> 1.01). */
export function roundMoney(value: number): number {
	const sign = value < 0 ? -1 : 1;
	return (sign * Math.round(Math.abs(value) * 100 + 1e-7)) / 100;
}

export function formatMoney(value: unknown, format: MoneyFormat): unknown {
	if (format === 'raw') return value;
	const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
	if (typeof n !== 'number' || !Number.isFinite(n)) return value;
	const rounded = roundMoney(n);
	return format === 'text' ? rounded.toFixed(2) : rounded;
}

function formatObject(obj: unknown, format: MoneyFormat): unknown {
	if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
	const out: IDataObject = {};
	for (const [k, v] of Object.entries(obj as IDataObject))
		out[k] = formatMoney(v, format) as IDataObject[string];
	return out;
}

export function formatLine(line: IDataObject, format: MoneyFormat): IDataObject {
	if (format === 'raw' || line.total === undefined) return line;
	return { ...line, total: formatMoney(line.total, format) as IDataObject[string] };
}

/** Returns a copy of the payslip with money values formatted. */
export function formatPayslip(payslip: IDataObject, format: MoneyFormat): IDataObject {
	if (format === 'raw') return payslip;
	const out: IDataObject = { ...payslip };
	for (const key of MONEY_OBJECTS) {
		if (out[key] !== undefined) out[key] = formatObject(out[key], format) as IDataObject;
	}
	if (Array.isArray(out.payslipLines)) {
		out.payslipLines = (out.payslipLines as IDataObject[]).map((l) => formatLine(l, format));
	}
	return out;
}
