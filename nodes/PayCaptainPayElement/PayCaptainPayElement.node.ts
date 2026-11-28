import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { executeUpsert, upsertProperties } from '../shared/upsert';

export class PayCaptainPayElement implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain Pay Element',
		name: 'payCaptainPayElement',
		icon: {
			light: 'file:../../icons/paycaptain.svg',
			dark: 'file:../../icons/paycaptain.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle:
			'={{$parameter["operation"] === "archive" ? "Archive a pay element" : "Create or update a pay element"}}',
		description: 'Send pay elements such as bonuses, commission and expenses to PayCaptain payroll',
		defaults: { name: 'PayCaptain Pay Element' },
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
						name: 'Archive',
						value: 'archive',
						description:
							'Remove a pay element from payroll by resending it with archived set to true',
						action: 'Archive a pay element',
					},
					{
						name: 'Create or Update',
						value: 'upsert',
						description:
							'Create a new record, or update the current one if it already exists (upsert)',
						action: 'Create or update a pay element',
					},
				],
				default: 'upsert',
			},
			...upsertProperties('payment', ['upsert', 'archive']),
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const operation = this.getNodeParameter('operation', 0) as string;
		return executeUpsert.call(this, 'payment', operation === 'archive');
	}
}
