import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { credentialTest } from '../shared/credentialTest';
import type { MoneyFormat } from '../shared/money';
import { formatLine, formatPayslip } from '../shared/money';
import { getAllPages, getCompanyCode } from '../shared/transport';
import { executeUpsert, upsertProperties } from '../shared/upsert';

const UPSERT_DESCRIPTION =
	'Create a new record, or update the current one if it already exists (upsert)';

export class PayCaptain implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain',
		name: 'payCaptain',
		icon: {
			light: 'file:../../icons/paycaptain-logo.svg',
			dark: 'file:../../icons/paycaptain-logo.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Send employees, shifts and pay elements to PayCaptain UK payroll, and read employees and payslips',
		defaults: { name: 'PayCaptain' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'payCaptainApi', required: true, testedBy: 'payCaptainApiTest' }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Employee', value: 'employee' },
					{ name: 'Pay Element', value: 'payElement' },
					{ name: 'Payslip', value: 'payslip' },
					{ name: 'Shift', value: 'shift' },
				],
				default: 'employee',
			},

			// ---------- Operations ----------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['employee'] } },
				options: [
					{
						name: 'Create or Update',
						value: 'upsert',
						description: UPSERT_DESCRIPTION,
						action: 'Create or update an employee',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Get employees, optionally only those changed since a date',
						action: 'Get many employees',
					},
				],
				default: 'upsert',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['shift'] } },
				options: [
					{
						name: 'Archive',
						value: 'archive',
						description: 'Remove a shift from payroll by resending it with archived set to true',
						action: 'Archive a shift',
					},
					{
						name: 'Create or Update',
						value: 'upsert',
						description: UPSERT_DESCRIPTION,
						action: 'Create or update a shift',
					},
				],
				default: 'upsert',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['payElement'] } },
				options: [
					{
						name: 'Archive',
						value: 'archive',
						description:
							'Remove a pay element from payroll by resending it with archived set to true',
						action: 'Archive a pay element',
					},
					{
						name: 'Create or Update',
						value: 'upsert',
						description: UPSERT_DESCRIPTION,
						action: 'Create or update a pay element',
					},
				],
				default: 'upsert',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['payslip'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Get the payslips for one pay period',
						action: 'Get many payslips',
					},
				],
				default: 'getAll',
			},

			// ---------- Every operation ----------
			{
				displayName: 'Company Code',
				name: 'companyCode',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. ABC',
				description: 'Company code issued by the PayCaptain team',
			},

			// ---------- Employee: Create or Update ----------
			{
				displayName:
					'Only send PAYE employees. Do not send contractors, freelancers, the self-employed or agency workers paid by an agency.',
				name: 'payeNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { resource: ['employee'], operation: ['upsert'] } },
			},
			...upsertProperties('employee', 'employee', ['upsert']),

			// ---------- Shift and Pay Element ----------
			...upsertProperties('shift', 'shift', ['upsert', 'archive']),
			...upsertProperties('payment', 'payElement', ['upsert', 'archive']),

			// ---------- Payslip: Get Many ----------
			{
				displayName: 'Pay Period',
				name: 'payPeriod',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 2026-11',
				description: 'Pay Period reference, as shown in the PayCaptain app',
				displayOptions: { show: { resource: ['payslip'], operation: ['getAll'] } },
			},

			// ---------- Get Many (Employee and Payslip) ----------
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show: { resource: ['employee', 'payslip'], operation: ['getAll'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: {
					show: { resource: ['employee', 'payslip'], operation: ['getAll'], returnAll: [false] },
				},
			},
			{
				displayName: 'Output',
				name: 'output',
				type: 'options',
				default: 'payslips',
				options: [
					{
						name: 'One Item per Payslip',
						value: 'payslips',
						description: 'Each payslip with its employee, totals and lines',
					},
					{
						name: 'One Item per Payslip Line',
						value: 'lines',
						description:
							'Each line with its payslip and employee details, ready for a journal or spreadsheet',
					},
				],
				displayOptions: { show: { resource: ['payslip'], operation: ['getAll'] } },
			},
			{
				displayName: 'Money Values',
				name: 'moneyFormat',
				type: 'options',
				default: 'rounded',
				options: [
					{
						name: 'Number, Rounded to 2 Decimal Places',
						value: 'rounded',
						description: 'For example 1000.5. Use when later nodes do maths with the values.',
					},
					{
						name: 'Text With 2 Decimal Places',
						value: 'text',
						description: 'For example "1000.50". Use for spreadsheets, CSV files and journals.',
					},
					{
						name: 'As Returned by PayCaptain',
						value: 'raw',
						description: 'No rounding or formatting',
					},
				],
				description:
					'How to return payslip totals and line totals. Per-unit amounts on lines are not changed.',
				displayOptions: { show: { resource: ['payslip'], operation: ['getAll'] } },
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['employee'], operation: ['getAll'] } },
				options: [
					{
						displayName: 'Include Former Employees',
						name: 'includeFormer',
						type: 'boolean',
						default: false,
						description: 'Whether to include employees who have left',
					},
					{
						displayName: 'Modified After',
						name: 'lastModifiedDate',
						type: 'dateTime',
						default: '',
						description: 'Only return employees modified after this date',
					},
				],
			},
		],
	};

	methods = {
		credentialTest: { payCaptainApiTest: credentialTest },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		if (resource === 'employee' && operation === 'upsert')
			return executeUpsert.call(this, 'employee', false);
		if (resource === 'shift') return executeUpsert.call(this, 'shift', operation === 'archive');
		if (resource === 'payElement')
			return executeUpsert.call(this, 'payment', operation === 'archive');

		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const returnAll = this.getNodeParameter('returnAll', i) as boolean;
				const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);

				if (resource === 'employee') {
					const filters = this.getNodeParameter('filters', i, {}) as {
						includeFormer?: boolean;
						lastModifiedDate?: string;
					};
					const qs: IDataObject = { company: getCompanyCode(this, i) };
					if (filters.includeFormer) qs.includeFormer = true;
					if (filters.lastModifiedDate)
						qs.lastModifiedDate = String(filters.lastModifiedDate).slice(0, 10);
					const employees = await getAllPages(this, '/employees', qs, limit, i);
					for (const employee of employees)
						returnData.push({ json: employee, pairedItem: { item: i } });
					continue;
				}

				// Payslip: Get Many
				const payPeriod = String(this.getNodeParameter('payPeriod', i)).trim();
				if (!payPeriod) {
					throw new NodeOperationError(this.getNode(), 'Pay Period is required', { itemIndex: i });
				}
				const output = this.getNodeParameter('output', i) as 'payslips' | 'lines';
				const moneyFormat = this.getNodeParameter('moneyFormat', i, 'rounded') as MoneyFormat;
				const company = getCompanyCode(this, i);
				const payslips = await getAllPages(this, '/payslips', { company, payPeriod }, limit, i);

				for (const payslip of payslips) {
					if (output === 'payslips') {
						returnData.push({ json: formatPayslip(payslip, moneyFormat), pairedItem: { item: i } });
						continue;
					}
					const header = (payslip.payslip ?? {}) as IDataObject;
					const employee = (payslip.employee ?? {}) as IDataObject;
					const lines = (payslip.payslipLines ?? []) as IDataObject[];
					for (const line of lines) {
						returnData.push({
							json: {
								payslipId: line.payslipId ?? header.id,
								payPeriod: header.payPeriod,
								payDate: header.date,
								payGroup: header.payGroup,
								hrEmployeeId: employee.hrEmployee_Id,
								payrollCode: employee.payrollCode,
								firstName: employee.firstName,
								lastName: employee.lastName,
								...formatLine(line, moneyFormat),
							},
							pairedItem: { item: i },
						});
					}
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof NodeApiError)
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [returnData];
	}
}
