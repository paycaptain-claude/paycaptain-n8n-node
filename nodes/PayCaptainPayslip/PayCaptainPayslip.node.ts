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

export class PayCaptainPayslip implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain Payslip',
		name: 'payCaptainPayslip',
		icon: {
			light: 'file:../../icons/paycaptain.svg',
			dark: 'file:../../icons/paycaptain.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{"Pay period " + $parameter["payPeriod"]}}',
		description: 'Read payslips, totals and payslip lines for a PayCaptain pay period',
		defaults: { name: 'PayCaptain Payslip' },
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
						name: 'Get Many',
						value: 'getAll',
						description: 'Get the payslips for one pay period',
						action: 'Get many payslips',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Pay Period',
				name: 'payPeriod',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 2026-11',
				description: 'Pay Period reference, as shown in the PayCaptain app',
				displayOptions: { show: { operation: ['getAll'] } },
			},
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
				displayOptions: { show: { operation: ['getAll'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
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
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const credentials = await getCredentials(this);

		for (let i = 0; i < items.length; i++) {
			try {
				const payPeriod = String(this.getNodeParameter('payPeriod', i)).trim();
				if (!payPeriod) {
					throw new NodeOperationError(this.getNode(), 'Pay Period is required', { itemIndex: i });
				}
				const returnAll = this.getNodeParameter('returnAll', i) as boolean;
				const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
				const output = this.getNodeParameter('output', i) as 'payslips' | 'lines';
				const options = this.getNodeParameter('options', i, {}) as { companyCode?: string };
				const company = (options.companyCode || credentials.companyCode).trim();

				const payslips = await getAllPages(this, '/payslips', { company, payPeriod }, limit, i);

				for (const payslip of payslips) {
					if (output === 'payslips') {
						returnData.push({ json: payslip, pairedItem: { item: i } });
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
								...line,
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
