import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class PayCaptainApi implements ICredentialType {
	name = 'payCaptainApi';

	displayName = 'PayCaptain API';

	icon: Icon = { light: 'file:../icons/paycaptain.svg', dark: 'file:../icons/paycaptain.dark.svg' };

	documentationUrl = 'https://developer.paycaptain.com/api-key';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Your PayCaptain API key, sent as the X-API-Key header. Request one at developer.paycaptain.com/api-key.',
		},
		{
			displayName: 'Company Code',
			name: 'companyCode',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. ABC',
			description:
				'Company code issued by the PayCaptain team. Used on every request unless a node overrides it.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.paycaptain.com',
			description: 'Leave as the default unless PayCaptain has given you a different environment',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/employees',
			method: 'GET',
			qs: {
				company: '={{$credentials.companyCode}}',
				page: 1,
			},
		},
	};
}
