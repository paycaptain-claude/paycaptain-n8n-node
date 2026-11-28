// Minimal stand-ins for n8n's execution and polling contexts, so the built
// nodes in dist/ can be run without an n8n instance.
'use strict';

const NO_FALLBACK = Symbol('none');

function makeContext({
	params = {},
	items = [{ json: {} }],
	responses = [],
	continueOnFail = false,
	staticData = {},
	mode = 'trigger',
	credentials = { apiKey: 'test-key', companyCode: 'ABC', baseUrl: 'https://api.paycaptain.com/' },
	poll = false,
} = {}) {
	const calls = [];
	const read = (name, i) => {
		const v = params[name];
		return typeof v === 'function' ? v(i) : v;
	};
	const ctx = {
		params,
		calls,
		staticData,
		getInputData: () => items,
		getNode: () => ({
			id: '1',
			name: 'PayCaptain',
			type: 'test',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		getNodeParameter: poll
			? (name, fallback = NO_FALLBACK) => {
					const v = read(name, 0);
					if (v !== undefined) return v;
					if (fallback !== NO_FALLBACK) return fallback;
					throw new Error(`Missing parameter ${name}`);
				}
			: (name, i, fallback = NO_FALLBACK) => {
					const v = read(name, i);
					if (v !== undefined) return v;
					if (fallback !== NO_FALLBACK) return fallback;
					throw new Error(`Missing parameter ${name}`);
				},
		getCredentials: async (name) => {
			if (name !== 'payCaptainApi') throw new Error(`Unexpected credential ${name}`);
			return credentials;
		},
		continueOnFail: () => continueOnFail,
		getWorkflowStaticData: () => staticData,
		getMode: () => mode,
		helpers: {
			returnJsonArray: (arr) => arr.map((json) => ({ json })),
			async httpRequestWithAuthentication(credentialName, options) {
				calls.push({ credentialName, ...options });
				const next = responses.shift();
				if (!next) throw new Error(`No mock response for ${options.method} ${options.url}`);
				if (next instanceof Error) throw next;
				return typeof next === 'function' ? next(options) : next;
			},
		},
	};
	return ctx;
}

const ok = (
	body = {
		success: true,
		message: 'Payload received.',
		messageId: '63052d35-0845-4d49-b8ae-588640867757',
	},
) => ({
	statusCode: 200,
	body,
});

// The documented minimal employee (developer.paycaptain.com/fields/employee).
const employee = () => ({
	hrEmployeeId: '9876543210',
	payrollCode: '123',
	firstName: 'Jason',
	lastName: 'Smith',
	dateOfBirth: '2000-01-01',
	gender: 'Male',
	email: 'jason@example.com',
	mailingStreet: '1 Main Street',
	mailingCity: 'Green City',
	mailingStateProvince: 'Happy County',
	mailingPostalCode: 'SW1A 1AA',
	startDate: '2023-12-01',
	payBasis: 'Salaried',
	salary: 12000,
	payEffectiveDate: '2023-12-01',
	payGroup: 'Monthly',
});

module.exports = { makeContext, ok, employee };
