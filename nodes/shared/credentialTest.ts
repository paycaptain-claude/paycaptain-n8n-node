import type {
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	INodeCredentialTestResult,
} from 'n8n-workflow';

import { BASE_URL } from './transport';

/**
 * Checks the API key against AWS API Gateway, which answers 401 or 403 for a
 * missing or wrong key before PayCaptain sees the request. The credential holds
 * no company code, so any other answer (200, 204, or 400 for the missing
 * company) means the key was accepted.
 */
export async function credentialTest(
	this: ICredentialTestFunctions,
	credential: ICredentialsDecrypted,
): Promise<INodeCredentialTestResult> {
	const apiKey = String(credential.data?.apiKey ?? '').trim();
	if (!apiKey) return { status: 'Error', message: 'Enter your PayCaptain API key.' };

	let statusCode: number;
	try {
		// n8n gives credential test functions only the legacy `request` helper
		// (ICredentialTestFunctions has no httpRequest), so there is no alternative here.
		// eslint-disable-next-line @n8n/community-nodes/no-deprecated-workflow-functions
		const response = (await this.helpers.request({
			method: 'GET',
			uri: `${BASE_URL}/employees`,
			qs: { page: 1 },
			headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
			json: true,
			resolveWithFullResponse: true,
			simple: false,
		})) as { statusCode: number };
		statusCode = response.statusCode;
	} catch (error) {
		return {
			status: 'Error',
			message: `Could not reach PayCaptain: ${(error as Error).message}`,
		};
	}

	if (statusCode === 401 || statusCode === 403) {
		return {
			status: 'Error',
			message: 'PayCaptain rejected this API key. Check it and try again.',
		};
	}
	if (statusCode >= 500) {
		return {
			status: 'Error',
			message: `PayCaptain is not responding normally (HTTP ${statusCode}). Try again shortly.`,
		};
	}
	return { status: 'OK', message: 'PayCaptain accepted the API key.' };
}
