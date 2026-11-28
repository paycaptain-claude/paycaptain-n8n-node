import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

export type PayCaptainContext = IExecuteFunctions;

export const CREDENTIAL = 'payCaptainApi';
export const PAGE_SIZE = 50;

// Published limits: 5/second, 100/minute, 2,000/hour, 3 concurrent connections.
// Requests from these nodes run one at a time, and this sliding window keeps
// every n8n process under the per-second, per-minute and per-hour limits.
const WINDOWS: Array<{ ms: number; max: number }> = [
	{ ms: 1_000, max: 5 },
	{ ms: 60_000, max: 100 },
	{ ms: 3_600_000, max: 2_000 },
];
const MAX_ATTEMPTS = 5;
const MAX_BACKOFF_MS = 60_000;
const MAX_QUEUE_WAIT_MS = 60_000;
const sentAt: number[] = [];

/** How long to wait before another request fits inside every rate-limit window. */
export function rateLimitWait(now: number, history: number[] = sentAt): number {
	while (history.length && history[0] <= now - WINDOWS[WINDOWS.length - 1].ms) history.shift();
	let wait = 0;
	for (const { ms, max } of WINDOWS) {
		const inWindow = history.filter((t) => t > now - ms);
		if (inWindow.length >= max) wait = Math.max(wait, inWindow[inWindow.length - max] + ms - now);
	}
	return wait;
}

async function takeSlot(ctx: PayCaptainContext, itemIndex?: number): Promise<void> {
	for (;;) {
		const wait = rateLimitWait(Date.now());
		if (wait <= 0) break;
		if (wait > MAX_QUEUE_WAIT_MS) {
			throw new NodeOperationError(
				ctx.getNode(),
				'PayCaptain hourly limit of 2,000 requests reached by this n8n instance',
				{ description: `Resume in about ${Math.ceil(wait / 60_000)} minutes.`, itemIndex },
			);
		}
		await sleep(wait);
	}
	sentAt.push(Date.now());
}

export const BASE_URL = 'https://api.paycaptain.com';

export async function getApiKey(ctx: PayCaptainContext): Promise<string> {
	const c = await ctx.getCredentials(CREDENTIAL);
	return String(c.apiKey ?? '');
}

/** The company code for item i: a required parameter on every operation. */
export function getCompanyCode(ctx: IExecuteFunctions, i: number): string {
	const company = String(ctx.getNodeParameter('companyCode', i, '') ?? '').trim();
	if (!company) {
		throw new NodeOperationError(ctx.getNode(), 'Company Code is required', {
			description: 'Enter the company code issued by the PayCaptain team.',
			itemIndex: i,
		});
	}
	return company;
}

export interface PayCaptainResponse {
	statusCode: number;
	body: unknown;
}

/**
 * One call to the PayCaptain API with the documented retry policy:
 * on 429, 5xx or a network failure, back off from 1s doubling to 60s, at most
 * 5 attempts; never retry a 400. Returns the status and body for 2xx and 4xx.
 */
export async function payCaptainRequest(
	ctx: PayCaptainContext,
	method: IHttpRequestMethods,
	path: string,
	options: { qs?: IDataObject; body?: IDataObject; itemIndex?: number } = {},
): Promise<PayCaptainResponse> {
	const apiKey = await getApiKey(ctx);
	const request: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${path}`,
		qs: options.qs,
		body: options.body,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		headers: { Accept: 'application/json', 'X-API-Key': apiKey },
	};

	let delay = 1000;
	let lastError: unknown;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		await takeSlot(ctx, options.itemIndex);

		let statusCode = 0;
		let body: unknown;
		try {
			const response = (await ctx.helpers.httpRequest(request)) as {
				statusCode: number;
				body: unknown;
			};
			statusCode = response.statusCode;
			body = response.body;
		} catch (error) {
			lastError = error; // network failure: retry below
		}

		if (statusCode >= 200 && statusCode < 300) return { statusCode, body };
		if (statusCode >= 400 && statusCode < 500 && statusCode !== 429) return { statusCode, body };

		if (statusCode) {
			lastError = { statusCode, body };
		}
		if (attempt < MAX_ATTEMPTS) {
			await sleep(delay);
			delay = Math.min(delay * 2, MAX_BACKOFF_MS);
		}
	}

	const detail = lastError as { statusCode?: number; body?: unknown; message?: string };
	throw new NodeApiError(
		ctx.getNode(),
		{ message: detail?.message ?? JSON.stringify(detail?.body ?? '') } as JsonObject,
		{
			message: `PayCaptain did not respond successfully after ${MAX_ATTEMPTS} attempts. Halt and alert someone.`,
			description: detail?.statusCode
				? `Last response: HTTP ${detail.statusCode}. Rate limits are 5/second, 100/minute and 2,000/hour.`
				: 'The request could not reach PayCaptain.',
			httpCode: detail?.statusCode ? String(detail.statusCode) : undefined,
			itemIndex: options.itemIndex,
		},
	);
}

function asRecords(body: unknown): IDataObject[] {
	if (Array.isArray(body)) return body as IDataObject[];
	if (body && typeof body === 'object') {
		for (const v of Object.values(body as IDataObject)) {
			if (Array.isArray(v)) return v as IDataObject[];
		}
	}
	return [];
}

/** Reads pages from 1 until a 204, an empty page or the limit. */
export async function getAllPages(
	ctx: PayCaptainContext,
	path: string,
	qs: IDataObject,
	limit = Infinity,
	itemIndex?: number,
): Promise<IDataObject[]> {
	const records: IDataObject[] = [];
	for (let page = 1; records.length < limit; page++) {
		const { statusCode, body } = await payCaptainRequest(ctx, 'GET', path, {
			qs: { ...qs, page },
			itemIndex,
		});
		if (statusCode === 204) break;
		if (statusCode >= 400) throw apiError(ctx, statusCode, body, itemIndex);
		const pageRecords = asRecords(body);
		records.push(...pageRecords);
		if (pageRecords.length < PAGE_SIZE) break;
	}
	return Number.isFinite(limit) ? records.slice(0, limit) : records;
}

export function apiError(
	ctx: PayCaptainContext,
	statusCode: number,
	body: unknown,
	itemIndex?: number,
): NodeApiError {
	const b = (
		body && typeof body === 'object' ? body : { message: String(body ?? '') }
	) as IDataObject;
	const messageId = b.messageId
		? ` Quote messageId ${String(b.messageId)} to developer@paycaptain.com.`
		: '';
	return new NodeApiError(ctx.getNode(), b as JsonObject, {
		message: `PayCaptain rejected the request (HTTP ${statusCode})`,
		description: `${b.message ? String(b.message) : 'No details returned.'}${messageId} Fix the record before sending it again; do not resend it unchanged.`,
		httpCode: String(statusCode),
		itemIndex,
	});
}
