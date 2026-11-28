import { createHash } from 'crypto';
import type {
	IDataObject,
	JsonObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import {
	employeeFieldProperties,
	paymentFieldProperties,
	shiftFieldProperties,
} from './fieldProperties';
import type { Entity } from './spec';
import { SPEC } from './spec';
import { apiError, getCredentials, payCaptainRequest } from './transport';
import type { Issue, PayCaptainRecord } from './validate';
import { formatIssues, normalise, validate } from './validate';

type Show = NonNullable<NonNullable<INodeProperties['displayOptions']>['show']>;

const ENDPOINT: Record<Entity, string> = {
	employee: '/employee',
	shift: '/shift',
	payment: '/payment',
};
const ID_FIELDS: Record<Entity, string[]> = {
	employee: ['hrEmployeeId', 'payrollCode'],
	shift: ['shiftId', 'hrEmployeeId', 'payrollCode'],
	payment: ['paymentId', 'hrEmployeeId', 'payrollCode'],
};
const KEY_FIELDS: Record<Entity, string[]> = {
	employee: ['hrEmployeeId', 'payrollCode'],
	shift: ['shiftId'],
	payment: ['paymentId'],
};
const NOUN: Record<Entity, string> = {
	employee: 'employee',
	shift: 'shift',
	payment: 'pay element',
};
const AUTO = new Set(['company', 'mailingCountry', 'archived']);

const FIELD_PROPERTIES: Record<Entity, (show: Show) => INodeProperties[]> = {
	employee: employeeFieldProperties,
	shift: shiftFieldProperties,
	payment: paymentFieldProperties,
};

/** Input mode, field mapping, JSON body and options for a Create or Update / Archive operation. */
export function upsertProperties(
	entity: Entity,
	resource: string,
	operations: string[],
): INodeProperties[] {
	const noun = NOUN[entity];
	const show: Show = { resource: [resource], operation: operations };
	const options: INodeProperties[] = [
		{
			displayName: 'Company Code',
			name: 'companyCode',
			type: 'string',
			default: '',
			placeholder: 'e.g. ABC',
			description: 'Send to this company code instead of the one in the credential',
		},
		{
			displayName: 'Skip Unchanged Records',
			name: 'skipUnchanged',
			type: 'boolean',
			default: true,
			description: `Whether to skip a ${noun} identical to the last one this node sent successfully. PayCaptain requires change detection. State is kept for active (production) workflows only.`,
		},
		{
			displayName: 'Validate Only',
			name: 'validateOnly',
			type: 'boolean',
			default: false,
			description: 'Whether to check the record against the PayCaptain rules without sending it',
		},
	];
	if (entity === 'employee') {
		options.push({
			displayName: 'Weekly Hours in Hundredths',
			name: 'weeklyHoursInHundredths',
			type: 'boolean',
			default: false,
			description:
				'Whether Normal Weekly Hours arrives in hundredths (4000 for 40 hours) and should be divided by 100',
		});
	}

	const props: INodeProperties[] = [];
	if (entity === 'shift') {
		props.push({
			displayName:
				'Only send approved shifts. Your workflow must include an approval step before this node.',
			name: 'shiftApprovalNotice',
			type: 'notice',
			default: '',
			displayOptions: { show },
		});
	}
	props.push(
		{
			displayName: 'Input Mode',
			name: 'inputMode',
			type: 'options',
			noDataExpression: true,
			options: [
				{
					name: 'Map Each Field',
					value: 'fields',
					description: `Set each ${noun} field in the node`,
				},
				{
					name: 'Use JSON',
					value: 'json',
					description:
						'Send a JSON object using PayCaptain API field names, such as the incoming item',
				},
			],
			default: 'fields',
			displayOptions: { show },
		},
		{
			displayName: 'JSON',
			name: 'jsonBody',
			type: 'json',
			default: '={{ $json }}',
			required: true,
			description: `The ${noun} as one object using PayCaptain API field names. Fields PayCaptain does not recognise are removed before sending. Company comes from the credential.`,
			displayOptions: { show: { ...show, inputMode: ['json'] } },
		},
		...FIELD_PROPERTIES[entity]({ ...show, inputMode: ['fields'] }),
		{
			displayName: 'Options',
			name: 'options',
			type: 'collection',
			placeholder: 'Add Option',
			default: {},
			displayOptions: { show },
			options,
		},
	);
	return props;
}

interface Employment {
	hrEmployeeId: string;
	startDate: string;
	leaveDate: string | null;
}

/** Rules that need history: checked against employments this node has already sent. */
export function employmentChecks(
	employments: Record<string, Employment>,
	company: string,
	record: PayCaptainRecord,
): Issue[] {
	const issues: Issue[] = [];
	const code = String(record.payrollCode ?? '');
	const person = String(record.hrEmployeeId ?? '');
	const start = String(record.startDate ?? '');
	const leave = record.leaveDate ? String(record.leaveDate) : null;
	const existing = employments[`${company}|${code}`];
	if (existing && existing.hrEmployeeId !== person) {
		issues.push({
			field: 'payrollCode',
			message: `Already used for HR Employee ID ${existing.hrEmployeeId}. Each employment needs its own payroll code, and codes are never reused.`,
		});
	}
	for (const [k, e] of Object.entries(employments)) {
		const [c, otherCode] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
		if (c !== company || otherCode === code || e.hrEmployeeId !== person) continue;
		const overlaps =
			start <= (e.leaveDate ?? '9999-12-31') && e.startDate <= (leave ?? '9999-12-31');
		if (overlaps) {
			issues.push({
				field: 'startDate',
				message: `Overlaps this person's employment under payroll code ${otherCode} (${e.startDate} to ${e.leaveDate ?? 'present'}). Employments for one person must not overlap.`,
			});
		}
	}
	return issues;
}

function stableHash(record: PayCaptainRecord): string {
	const sorted = Object.keys(record)
		.sort()
		.map((k) => [k, record[k]]);
	return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

function collectMappedFields(
	ctx: IExecuteFunctions,
	entity: Entity,
	i: number,
): Record<string, unknown> {
	const data: Record<string, unknown> = {};
	const top = SPEC[entity].filter((f) => (f.required || f.requiredIf) && !AUTO.has(f.name));
	for (const f of top.filter((x) => !x.requiredIf)) {
		data[f.name] = ctx.getNodeParameter(f.name, i, null);
	}
	for (const f of top.filter((x) => x.requiredIf)) {
		const applies = Object.entries(f.requiredIf ?? {}).every(([k, v]) => data[k] === v);
		if (applies) data[f.name] = ctx.getNodeParameter(f.name, i, null);
	}
	const extra = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;
	Object.assign(data, extra);
	for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
	return data;
}

function parseJsonInput(ctx: IExecuteFunctions, i: number): Record<string, unknown> {
	const raw = ctx.getNodeParameter('jsonBody', i) as unknown;
	let value = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw);
		} catch {
			throw new NodeOperationError(ctx.getNode(), 'The JSON field is not valid JSON', {
				itemIndex: i,
			});
		}
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new NodeOperationError(
			ctx.getNode(),
			'The JSON field must be one object, not a list or a value',
			{
				itemIndex: i,
			},
		);
	}
	return { ...(value as Record<string, unknown>) };
}

function pick(record: PayCaptainRecord, names: string[]): IDataObject {
	const out: IDataObject = {};
	for (const n of names) if (record[n] !== undefined) out[n] = record[n];
	return out;
}

export async function executeUpsert(
	this: IExecuteFunctions,
	entity: Entity,
	archive: boolean,
): Promise<INodeExecutionData[][]> {
	const items = this.getInputData();
	const returnData: INodeExecutionData[] = [];
	const credentials = await getCredentials(this);
	const staticData = this.getWorkflowStaticData('node');
	const lastSent = ((staticData.lastSent as IDataObject | undefined) ?? {}) as Record<
		string,
		string
	>;
	staticData.lastSent = lastSent;
	// Employments this node has sent successfully, for the cross-record rules
	// (a payroll code belongs to one person; one person's employments never overlap).
	const employments = ((staticData.employments as IDataObject | undefined) ??
		{}) as unknown as Record<string, Employment>;
	staticData.employments = employments as unknown as IDataObject;

	for (let i = 0; i < items.length; i++) {
		let record: PayCaptainRecord = {};
		try {
			const options = this.getNodeParameter('options', i, {}) as {
				companyCode?: string;
				skipUnchanged?: boolean;
				validateOnly?: boolean;
				weeklyHoursInHundredths?: boolean;
			};
			const company = (options.companyCode || credentials.companyCode).trim();
			const mode = this.getNodeParameter('inputMode', i) as 'fields' | 'json';
			const input =
				mode === 'json' ? parseJsonInput(this, i) : collectMappedFields(this, entity, i);

			if (entity !== 'employee') {
				if (archive) input.archived = true;
				else if (mode === 'fields') input.archived = false;
			}

			const normalised = normalise(entity, input, {
				company,
				weeklyHoursInHundredths: options.weeklyHoursInHundredths,
			});
			record = normalised.record;
			const result = validate(entity, record);
			const warnings: Issue[] = [...normalised.warnings, ...result.warnings];

			if (entity === 'employee') {
				result.errors.push(...employmentChecks(employments, company, record));
			}
			if (!company)
				result.errors.unshift({
					field: 'company',
					message: 'Set a Company Code in the credential or the node options.',
				});

			if (result.errors.length) {
				const error = new NodeOperationError(
					this.getNode(),
					`This ${NOUN[entity]} does not meet PayCaptain's rules, so it was not sent`,
					{
						itemIndex: i,
						description: `${formatIssues(result.errors)}\n\nSee developer.paycaptain.com/fields/${entity}`,
					},
				);
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							...pick(record, ID_FIELDS[entity]),
							success: false,
							sent: false,
							error: error.message,
							validationErrors: result.errors as unknown as IDataObject[],
							...(warnings.length ? { warnings: warnings as unknown as IDataObject[] } : {}),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}

			const ids = pick(record, ID_FIELDS[entity]);
			const extras: IDataObject = warnings.length
				? { warnings: warnings as unknown as IDataObject[] }
				: {};

			if (options.validateOnly) {
				returnData.push({
					json: { ...ids, valid: true, sent: false, record: record as IDataObject, ...extras },
					pairedItem: { item: i },
				});
				continue;
			}

			const key = [entity, company, ...KEY_FIELDS[entity].map((k) => String(record[k]))].join('|');
			const hash = stableHash(record);
			if (options.skipUnchanged !== false && lastSent[key] === hash) {
				returnData.push({
					json: {
						...ids,
						success: true,
						sent: false,
						skipped: 'Unchanged since the last successful submission',
						...extras,
					},
					pairedItem: { item: i },
				});
				continue;
			}

			const { statusCode, body } = await payCaptainRequest(this, 'POST', ENDPOINT[entity], {
				body: record as IDataObject,
				itemIndex: i,
			});
			const response = (body && typeof body === 'object' ? body : {}) as IDataObject;
			if (statusCode >= 400 || response.success === false) {
				throw apiError(this, statusCode, body, i);
			}
			lastSent[key] = hash;
			if (entity === 'employee') {
				employments[`${company}|${String(record.payrollCode)}`] = {
					hrEmployeeId: String(record.hrEmployeeId),
					startDate: String(record.startDate),
					leaveDate: record.leaveDate ? String(record.leaveDate) : null,
				};
			}
			returnData.push({
				json: {
					...ids,
					success: response.success ?? true,
					sent: true,
					archived: record.archived ?? undefined,
					message: response.message,
					messageId: response.messageId,
					...extras,
				},
				pairedItem: { item: i },
			});
		} catch (error) {
			if (this.continueOnFail()) {
				const err = error as NodeApiError;
				returnData.push({
					json: {
						...pick(record, ID_FIELDS[entity]),
						success: false,
						sent: false,
						error: err.message,
						description: err.description ?? undefined,
					},
					pairedItem: { item: i },
				});
				continue;
			}
			if (error instanceof NodeApiError)
				throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
			throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
		}
	}
	return [returnData];
}
