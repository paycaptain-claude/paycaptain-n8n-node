import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

// No `authenticate` block on purpose: n8n treats a credential with one as usable
// by the generic HTTP Request node, and then adds "Allowed HTTP Request Domains"
// to this credential and a "Custom API Call" option to the node. The PayCaptain
// node adds the X-API-Key header itself, and tests the key via `testedBy`.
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
}
