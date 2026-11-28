import { createHash } from 'crypto';
import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { getAllPages, getCredentials } from '../shared/transport';

// lastModifiedDate is a date, not a time, and PayCaptain returns records
// modified *after* it. Looking back two days and remembering what we have
// already emitted means no change is missed and none is emitted twice.
const LOOKBACK_DAYS = 2;

function daysAgo(n: number, from = new Date()): string {
	const d = new Date(from.getTime() - n * 86_400_000);
	return d.toISOString().slice(0, 10);
}

function employeeKey(e: IDataObject): string {
	return `${String(e.hrEmployeeId ?? e.hrEmployee_Id ?? e.id ?? '')}|${String(e.payrollCode ?? '')}`;
}

function hash(e: IDataObject): string {
	const sorted = Object.keys(e)
		.sort()
		.map((k) => [k, e[k]]);
	return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

export class PayCaptainTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain Trigger',
		name: 'payCaptainTrigger',
		icon: {
			light: 'file:../../icons/paycaptain.svg',
			dark: 'file:../../icons/paycaptain.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: 'Employee created or updated',
		description: 'Starts the workflow when an employee is created or updated in PayCaptain',
		defaults: { name: 'PayCaptain Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'payCaptainApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Employee Created or Updated',
						value: 'employeeChanged',
						description: 'One item for each employee whose record changed since the last check',
					},
				],
				default: 'employeeChanged',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Company Code',
						name: 'companyCode',
						type: 'string',
						default: '',
						placeholder: 'e.g. ABC',
						description: 'Watch this company code instead of the one in the credential',
					},
					{
						displayName: 'Include Former Employees',
						name: 'includeFormer',
						type: 'boolean',
						default: false,
						description: 'Whether to include changes to employees who have left',
					},
				],
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const options = this.getNodeParameter('options', {}) as {
			companyCode?: string;
			includeFormer?: boolean;
		};
		const credentials = await getCredentials(this);
		const qs: IDataObject = {
			company: (options.companyCode || credentials.companyCode).trim(),
			lastModifiedDate: daysAgo(LOOKBACK_DAYS),
		};
		if (options.includeFormer) qs.includeFormer = true;

		if (this.getMode() === 'manual') {
			qs.lastModifiedDate = daysAgo(30);
			const sample = await getAllPages(this, '/employees', qs, 5);
			return sample.length ? [this.helpers.returnJsonArray(sample)] : null;
		}

		const state = this.getWorkflowStaticData('node') as { seen?: Record<string, string> };
		const firstRun = state.seen === undefined;
		const previous = state.seen ?? {};
		const seen: Record<string, string> = {};
		const changed: IDataObject[] = [];

		const employees = await getAllPages(this, '/employees', qs);
		for (const employee of employees) {
			const key = employeeKey(employee);
			const h = hash(employee);
			seen[key] = h;
			if (!firstRun && previous[key] !== h) changed.push(employee);
		}
		state.seen = seen;

		return changed.length ? [this.helpers.returnJsonArray(changed)] : null;
	}
}
