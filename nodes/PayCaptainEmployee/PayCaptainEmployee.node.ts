import type {
	IDataObject,
	JsonObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { getAllPages, getCredentials } from '../shared/transport';
import { executeUpsert, upsertProperties } from '../shared/upsert';

export class PayCaptainEmployee implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain Employee',
		name: 'payCaptainEmployee',
		icon: {
			light: 'file:../../icons/paycaptain.svg',
			dark: 'file:../../icons/paycaptain.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle:
			'={{$parameter["operation"] === "getAll" ? "Get many employees" : "Create or update an employee"}}',
		description: 'Create, update and read PAYE employees in PayCaptain payroll',
		defaults: { name: 'PayCaptain Employee' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'payCaptainApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Create or Update',
						value: 'upsert',
						description:
							'Create a new record, or update the current one if it already exists (upsert)',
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
				displayName:
					'Only send PAYE employees. Do not send contractors, freelancers, the self-employed or agency workers paid by an agency.',
				name: 'payeNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { operation: ['upsert'] } },
			},
			...upsertProperties('employee', ['upsert']),
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show: { operation: ['getAll'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { operation: ['getAll'], returnAll: [false] } },
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { operation: ['getAll'] } },
				options: [
					{
						displayName: 'Company Code',
						name: 'companyCode',
						type: 'string',
						default: '',
						placeholder: 'e.g. ABC',
						description: 'Read this company code instead of the one in the credential',
					},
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

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const operation = this.getNodeParameter('operation', 0) as string;
		if (operation === 'upsert') return executeUpsert.call(this, 'employee', false);

		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const credentials = await getCredentials(this);
		for (let i = 0; i < items.length; i++) {
			try {
				const returnAll = this.getNodeParameter('returnAll', i) as boolean;
				const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
				const filters = this.getNodeParameter('filters', i, {}) as {
					companyCode?: string;
					includeFormer?: boolean;
					lastModifiedDate?: string;
				};
				const qs: IDataObject = {
					company: (filters.companyCode || credentials.companyCode).trim(),
				};
				if (filters.includeFormer) qs.includeFormer = true;
				if (filters.lastModifiedDate)
					qs.lastModifiedDate = String(filters.lastModifiedDate).slice(0, 10);
				const employees = await getAllPages(this, '/employees', qs, limit, i);
				for (const employee of employees)
					returnData.push({ json: employee, pairedItem: { item: i } });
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
