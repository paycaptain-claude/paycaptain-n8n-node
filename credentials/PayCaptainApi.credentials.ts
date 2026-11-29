import type { Icon, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

// No `authenticate` block on purpose: n8n treats a credential with one as usable
// by the generic HTTP Request node, and then adds "Allowed HTTP Request Domains"
// to this credential and a "Custom API Call" option to the node. The PayCaptain
// node adds the X-API-Key header itself.
export class PayCaptainApi implements ICredentialType {
	name = 'payCaptainApi';

	displayName = 'PayCaptain API';

	icon: Icon = {
		light: 'file:../icons/paycaptain-logo.svg',
		dark: 'file:../icons/paycaptain-logo.dark.svg',
	};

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
	];

	// The credential holds no company code, so PayCaptain answers a valid key with
	// 400 (company missing). HTTP errors are therefore not failures here; instead
	// AWS API Gateway's own replies to a missing or wrong key are matched.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.paycaptain.com',
			url: '/employees',
			method: 'GET',
			qs: { page: 1 },
			headers: { 'X-API-Key': '={{$credentials.apiKey}}', Accept: 'application/json' },
			ignoreHttpStatusErrors: true,
		},
		rules: [
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'message',
					value: 'Forbidden',
					message: 'PayCaptain rejected this API key. Check it and try again.',
				},
			},
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'message',
					value: 'Unauthorized',
					message: 'PayCaptain rejected this API key. Check it and try again.',
				},
			},
		],
	};
}
