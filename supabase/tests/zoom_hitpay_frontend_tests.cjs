const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.resolve(__dirname, '../../script.js'),
    'utf8'
);

const start = source.indexOf('function zoomReady(s)');
const end = source.indexOf('function stopCountdown()', start);

assert.ok(start >= 0 && end > start);

const functions = source.slice(start, end);

const SESSION = '20000000-0000-0000-0000-000000000003';
const MEMBER = '10000000-0000-0000-0000-000000000002';
const SAFE_URL = 'https://zoom.us/j/90000000003?tk=test-only';

const GENERIC =
    'Zoom access could not be confirmed. Please try again or contact the admin.';

let passed = 0;
let failed = 0;

function setup(options = {}) {
    const now = Date.now();

    const state = {
        calls: [],
        toasts: [],
        opened: 0,
        closed: 0,
        modalClosed: 0,
        navigated: '',
        legacyCalls: 0
    };

    const session = {
        session_id: SESSION,
        is_registered: true,
        payment_status: 'PAID',
        zoom_ready: true,
        zoom_verified: true,
        fee: 500,
        start: new Date(now + 5 * 60000).toISOString(),
        end: new Date(now + 65 * 60000).toISOString(),
        ...options.session
    };

    const tab = {
        opener: {},
        document: { write() {} },
        location: {
            set href(value) {
                state.navigated = value;
            }
        },
        close() {
            state.closed++;
        }
    };

    const context = vm.createContext({
        URL,
        currentRole: 'member',
        loggedInUser: { uid: MEMBER },

        md: () => ({ upcoming: [session] }),

        isProtectedHitPaySession: () =>
            options.protectedSession !== false,

        showToast: (message, type) =>
            state.toasts.push({ message, type }),

        closeMo: () => state.modalClosed++,

        window: {
            open() {
                state.opened++;
                return tab;
            },
            location: {
                set href(value) {
                    state.navigated = value;
                }
            }
        },

        sb: {
            functions: {
                async invoke(name, request) {
                    state.calls.push({ name, request });

                    if (options.switchAccount) {
                        context.loggedInUser = {
                            uid: 'different-account'
                        };
                    }

                    if (options.response) {
                        return options.response;
                    }

                    return {
                        data: {
                            status: 'ready',
                            join_url: SAFE_URL
                        },
                        error: null
                    };
                }
            }
        },

        async rpc() {
            state.legacyCalls++;
            return { url: SAFE_URL };
        }
    });

    vm.runInContext(functions, context);

    return { context, state, session, tab };
}

function errorResponse(status, body) {
    return {
        data: null,
        error: {
            context: {
                status,
                async json() {
                    return body;
                }
            }
        }
    };
}

async function test(id, description, callback) {
    try {
        await callback();
        passed++;
        console.log(`[PASS] ${id} - ${description}`);
    } catch (error) {
        failed++;
        console.error(`[FAIL] ${id} - ${description}`);
        console.error(error.stack || error.message);
    }
}

async function expectMessage(response, expected) {
    const { context } = setup({ response });

    await assert.rejects(
        context.memberZoomRequest('join', SESSION),
        error => error.message === expected
    );
}

async function main() {

    await test('FE-INT-01', 'Successful verified response', async () => {
        const { context, state } = setup();

        const result =
            await context.memberZoomRequest('join', SESSION);

        assert.equal(result.status, 'ready');
        assert.equal(result.join_url, SAFE_URL);
        assert.equal(state.calls.length, 1);
        assert.equal(state.calls[0].name, 'member-zoom');
        assert.equal(state.calls[0].request.body.action, 'join');
        assert.equal(state.calls[0].request.body.session_id, SESSION);
    });

    await test('FE-INT-02', 'Early joining message', async () => {
        await expectMessage(
            errorResponse(403, {
                error: 'Backend message',
                code: 'join_too_early'
            }),
            'Joining opens 15 minutes before the scheduled start.'
        );
    });

    await test('FE-INT-03', 'Access denied message', async () => {
        await expectMessage(
            errorResponse(403, {
                error: 'Backend message',
                code: 'access_denied'
            }),
            'Zoom access is not available for your account or session. Refresh your dashboard and contact the admin if needed.'
        );
    });

    await test('FE-INT-04', 'Registration unavailable message', async () => {
        await expectMessage(
            errorResponse(409, {
                error: 'Backend message',
                code: 'registration_unavailable'
            }),
            'Zoom registration is already being processed or is unavailable. Please try again later.'
        );
    });

    await test('FE-INT-05', 'Registration review message', async () => {
        await expectMessage(
            errorResponse(409, {
                error: 'Backend message',
                code: 'review_required'
            }),
            'Zoom registration requires administrator review. Please contact the admin.'
        );
    });

    await test('FE-INT-06', 'HTTP 401 authentication failure', async () => {
        await expectMessage(
            errorResponse(401, {
                error: 'Invalid authentication.'
            }),
            'Please sign in again.'
        );
    });

    await test('FE-INT-07', 'Unknown error uses generic message', async () => {
        await expectMessage(
            errorResponse(500, {
                error: 'Internal database information',
                code: 'unknown_error'
            }),
            GENERIC
        );
    });

    await test('FE-INT-08', 'Malformed JSON uses generic message', async () => {
        await expectMessage({
            data: null,
            error: {
                context: {
                    status: 500,
                    async json() {
                        throw new Error('Invalid JSON');
                    }
                }
            }
        }, GENERIC);
    });

    await test('FE-INT-09', 'Unpaid member cannot initiate joining', async () => {
        const { context, state } = setup({
            session: { payment_status: 'UNPAID' }
        });

        await context.handleJoinSession(
            SESSION,
            { disabled: false }
        );

        assert.equal(state.calls.length, 0);
        assert.equal(state.legacyCalls, 0);
        assert.equal(state.opened, 0);
        assert.equal(state.navigated, '');
        assert.equal(
            state.toasts[0].message,
            'Verified HitPay payment is required.'
        );
    });

    await test('FE-INT-10', 'Paid member uses individual Zoom access', async () => {
        const { context, state, tab } = setup();
        const button = { disabled: false };

        await context.handleJoinSession(SESSION, button);

        assert.equal(state.calls.length, 1);
        assert.equal(state.legacyCalls, 0);
        assert.equal(state.navigated, SAFE_URL);
        assert.equal(state.modalClosed, 1);
        assert.equal(tab.opener, null);
        assert.equal(button.disabled, false);
    });

    await test('FE-INT-11', 'Legacy free joining remains functional', async () => {
        const { context, state } = setup({
            protectedSession: false,
            session: {
                fee: 0,
                payment_status: 'FREE',
                zoom_verified: false
            }
        });

        await context.handleJoinSession(
            SESSION,
            { disabled: false }
        );

        assert.equal(state.calls.length, 0);
        assert.equal(state.legacyCalls, 1);
        assert.equal(state.navigated, SAFE_URL);
    });

    await test('FE-INT-12', 'Account switching blocks redirect', async () => {
        const { context, state } = setup({
            switchAccount: true
        });

        await context.handleJoinSession(
            SESSION,
            { disabled: false }
        );

        assert.equal(state.navigated, '');
        assert.equal(state.closed, 1);
        assert.match(state.toasts[0].message, /sign-in session changed/);
    });

    await test('FE-INT-13', 'Invalid verified Zoom URLs rejected', async () => {
        const invalidUrls = [
            'http://zoom.us/j/123',
            'https://zoom.us.example.invalid/j/123',
            'https://example.invalid/j/123',
            'https://user:password@zoom.us/j/123',
            'https://zoom.us:8443/j/123',
            'javascript:alert(1)'
        ];

        for (const url of invalidUrls) {
            const { context, state } = setup({
                response: {
                    data: {
                        status: 'ready',
                        join_url: url
                    },
                    error: null
                }
            });

            await context.handleJoinSession(
                SESSION,
                { disabled: false }
            );

            assert.equal(state.navigated, '', url);
            assert.equal(state.closed, 1, url);
        }
    });

    await test('FE-INT-14', 'Failed request closes popup', async () => {
        const { context, state } = setup({
            response: errorResponse(409, {
                code: 'review_required'
            })
        });

        const button = { disabled: false };

        await context.handleJoinSession(SESSION, button);

        assert.equal(state.opened, 1);
        assert.equal(state.closed, 1);
        assert.equal(state.navigated, '');
        assert.equal(button.disabled, false);
        assert.equal(state.toasts[0].type, 'error');
    });

    await test('FE-INT-15', 'Early frontend joining is blocked', async () => {
        const { context, state } = setup({
            session: {
                start: new Date(Date.now() + 3600000).toISOString(),
                end: new Date(Date.now() + 7200000).toISOString()
            }
        });

        await context.handleJoinSession(
            SESSION,
            { disabled: false }
        );

        assert.equal(state.calls.length, 0);
        assert.equal(state.opened, 0);
        assert.match(state.toasts[0].message, /15 minutes/);
    });

    await test('FE-INT-16', 'Missing verified metadata blocks joining', async () => {
        const { context, state } = setup({
            session: { zoom_verified: undefined }
        });

        await context.handleJoinSession(
            SESSION,
            { disabled: false }
        );

        assert.equal(state.calls.length, 0);
        assert.equal(state.opened, 0);
        assert.match(state.toasts[0].message, /information is unavailable/);
    });

    await test('FE-INT-17', 'Missing error context uses generic fallback', async () => {
        await expectMessage({
            data: null,
            error: new Error('Network failure')
        }, GENERIC);
    });

    await test('FE-INT-18', 'Unexpected inherited property error code', async () => {
        await expectMessage(
            errorResponse(500, { code: 'toString' }),
            GENERIC
        );
    });

    console.log('\n========================================');
    console.log('ZOOM + HITPAY FRONTEND INTEGRATION');
    console.log('========================================');
    console.log(`Executed: ${passed + failed}`);
    console.log(`Passed:   ${passed}`);
    console.log(`Failed:   ${failed}`);
    console.log('API responses: SIMULATED');
    console.log('Real network requests: NONE');
    console.log('Database changes: NONE');
    console.log('Deployment: NOT PERFORMED');
    console.log('========================================');

    process.exitCode = failed ? 1 : 0;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});