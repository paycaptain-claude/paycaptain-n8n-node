import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { executeUpsert, upsertProperties } from '../shared/upsert';

export class PayCaptainShift implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PayCaptain Shift',
		name: 'payCaptainShift',
		icon: {
			light: 'file:../../icons/paycaptain.svg',
			dark: 'file:../../icons/paycaptain.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle:
			'={{$parameter["operation"] === "archive" ? "Archive a shift" : "Create or update a shift"}}',
		description:
			'Send approved shifts and attendance (working, holiday, sickness, unpaid leave) to PayCaptain payroll',
		defaults: { name: 'PayCaptain Shift' },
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
						description: 'Remove a shift from payroll by resending it with archived set to true',
						action: 'Archive a shift',
					},
					{
						name: 'Create or Update',
						value: 'upsert',
						description:
							'Create a new record, or update the current one if it already exists (upsert)',
						action: 'Create or update a shift',
					},
				],
				default: 'upsert',
			},
			...upsertProperties('shift', ['upsert', 'archive']),
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const operation = this.getNodeParameter('operation', 0) as string;
		return executeUpsert.call(this, 'shift', operation === 'archive');
	}
}
