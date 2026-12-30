import assert from 'node:assert/strict'
import test from 'node:test'

import { rememberUnique } from '../src/channel.js'
import { FeishuChannelAdapter } from '../src/feishu-channel.js'
import type { ChannelPersistence, CredentialAccess, PersistedChannelBinding } from '../src/sidecar-channel.js'
import { TelegramChannelAdapter } from '../src/telegram-channel.js'
import { WecomChannelAdapter } from '../src/wecom-channel.js'

const binding: PersistedChannelBinding = { accountId: '42', ownerUserId: '7' }

function makeAdapter(gate: () => Promise<void>) {
  let getMeCalls = 0
  const credentials: CredentialAccess = {
    resolve: async () => ({ value: '123456:abcdefghijklmnopqrstuvwxyz_1234' }),
    set: async () => undefined,
    unset: async () => undefined,
  }
  const persistence: ChannelPersistence = {
    load: () => binding,
    save: async () => undefined,
    clear: async () => undefined,
  }
  const adapter = new TelegramChannelAdapter({
    tokenRef: 'telegram-token',
    credentials,
    persistence,
    logger: { info() {}, warn() {}, error() {} },
    createApi: () => ({
      getMe: async () => { getMeCalls += 1; await gate(); return { id: 42, is_bot: true } },
      getWebhookInfo: async () => ({}),
      getUpdates: async () => [],
      sendMessage: async () => ({}),
      editMessageText: async () => ({}),
      sendChatAction: async () => ({}),
    }) as never,
  })
  return { adapter, getMeCalls: () => getMeCalls }
}

/** Let pending microtasks and one macrotask turn settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('断开 during the handshake still permits a real reconnect', async () => {
  // Regression guard: start() memoizes its in-flight attempt, so if stop() does
  // not drop that memo a 断开 → 连接 pair reuses the abandoned attempt.  The old
  // attempt then aborts on its own generation check and start() resolves with a
  // dead channel (getMe called once, connected false), requiring a third click.
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const { adapter, getMeCalls } = makeAdapter(() => gate)

  const first = adapter.start()
  await settle()
  assert.equal(getMeCalls(), 1, 'the first attempt must have reached the handshake')

  await adapter.stop()
  release()
  await first.catch(() => undefined)

  await adapter.start()
  assert.equal(getMeCalls(), 2, '连接 must start a fresh attempt instead of reusing the abandoned one')
  assert.equal(adapter.getStatus().connected, true)
  assert.equal(adapter.getStatus().state, 'bound')
  await adapter.dispose()
})

test('a start superseded by stop() does not clobber the newer attempt', async () => {
  // The abandoned attempt must leave the newer attempt's controller/client alone:
  // its cleanup is identity-checked, and its generation check fails first.
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const { adapter } = makeAdapter(() => gate)

  const first = adapter.start()
  await settle()
  await adapter.stop()
  const second = adapter.start()
  release()
  await first.catch(() => undefined)
  await second

  assert.equal(adapter.getStatus().connected, true)
  await adapter.dispose()
  assert.equal(adapter.getStatus().connected, false)
})

test('concurrent start() calls share one in-flight handshake instead of spawning duplicate poll loops', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const { adapter, getMeCalls } = makeAdapter(() => gate)

  const first = adapter.start()
  const second = adapter.start()
  await settle()
  assert.equal(getMeCalls(), 1, 'second concurrent start() must reuse the in-flight handshake')
  release()
  await Promise.all([first, second])
  assert.equal(adapter.getStatus().connected, true)
  await adapter.dispose()
})

test('WecomChannelAdapter.cancelBinding aborts QR polling and clears qrDataUrl', async () => {
  let pollAborted = false
  const adapter = new WecomChannelAdapter({
    botIdRef: 'wecom-id',
    secretRef: 'wecom-secret',
    credentials: { async resolve() { return undefined }, async set() {}, async unset() {} },
    persistence: { load: () => undefined, async save() {}, async clear() {} },
    logger: { info() {}, warn() {}, error() {} },
    fetchImpl: (async (_url, init) => {
      init?.signal?.addEventListener('abort', () => { pollAborted = true }, { once: true })
      return new Response(JSON.stringify({
        data: { scode: 'scan-1', auth_url: 'https://work.weixin.qq.com/ai/auth?scode=scan-1' },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch,
  })

  const qr = await adapter.startBinding()
  assert.equal(qr.qrDataUrl, 'https://work.weixin.qq.com/ai/auth?scode=scan-1')
  assert.equal(adapter.getStatus().state, 'awaiting-code')
  await adapter.cancelBinding()
  assert.equal(pollAborted, true, 'cancelBinding must abort active QR polling')
  assert.deepEqual(adapter.getStatus(), { state: 'idle', connected: false })
  await adapter.dispose()
})

test('rememberUnique and WebSocket adapters deduplicate redelivered message ids', async () => {
  const seen = new Set<string>()
  assert.equal(rememberUnique(seen, 'm1', 2), true)
  assert.equal(rememberUnique(seen, 'm1', 2), false)
  assert.equal(rememberUnique(seen, 'm2', 2), true)
  assert.equal(rememberUnique(seen, 'm3', 2), true)
  assert.equal(seen.size, 2)
  assert.equal(seen.has('m1'), false)

  const feishu = new FeishuChannelAdapter({
    appIdRef: 'f-id',
    appSecretRef: 'f-secret',
    credentials: { async resolve() { return undefined }, async set() {}, async unset() {} },
    persistence: { load: () => ({ accountId: 'cli_1', ownerUserId: 'ou_owner' }), async save() {}, async clear() {} },
    logger: { info() {}, warn() {}, error() {} },
  })
  const feishuReceived: string[] = []
  feishu.onInbound((msg) => feishuReceived.push(msg.text))
  const feishuEvent = {
    sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
    message: { message_type: 'text', chat_type: 'p2p', chat_id: 'oc_1', message_id: 'om_dup_1', content: JSON.stringify({ text: 'hello' }) },
  }
  await (feishu as any).acceptEvent(feishuEvent)
  await (feishu as any).acceptEvent(feishuEvent)
  assert.deepEqual(feishuReceived, ['hello'])
  await feishu.dispose()

  const wecom = new WecomChannelAdapter({
    botIdRef: 'w-id',
    secretRef: 'w-secret',
    credentials: { async resolve() { return undefined }, async set() {}, async unset() {} },
    persistence: { load: () => ({ accountId: 'bot_1', ownerUserId: 'u_owner' }), async save() {}, async clear() {} },
    logger: { info() {}, warn() {}, error() {} },
  })
  const wecomReceived: string[] = []
  wecom.onInbound((msg) => wecomReceived.push(msg.text))
  const wecomFrame = {
    body: { msgtype: 'text', msgid: 'wc_dup_1', from: { userid: 'u_owner' }, text: { content: 'ping' }, create_time: 1_700_000_000 },
  }
  await (wecom as any).acceptFrame(wecomFrame)
  await (wecom as any).acceptFrame(wecomFrame)
  assert.deepEqual(wecomReceived, ['ping'])
  await wecom.dispose()
})
