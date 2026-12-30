import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type {
  ApprovalOutcome,
  ApprovalPrompt,
  BridgeQuestion,
  ChannelAdapter,
  ChannelKind,
  ChannelReplyStream,
  ChannelStatus,
  InboundTextMessage,
} from './channel.js'
import { rememberUnique } from './channel.js'
import { ChannelInteractions } from './channel-interactions.js'
import { SidecarClient, type SidecarFrame } from './sidecar-client.js'
import { unsetCredentialBestEffort } from './credentials.js'
import { splitMessageText } from './editable-stream.js'

/** How long to wait for `binding.qr_displayed` before failing the RPC. */
const QR_BINDING_TIMEOUT_MS = 30_000
/** How long to fall back to plain messages after a native-stream failure. */
const NATIVE_STREAM_COOLDOWN_MS = 5 * 60_000

export interface PersistedChannelBinding {
  readonly accountId: string
  readonly ownerUserId: string
  readonly appId?: string
  readonly baseUrl?: string
  readonly cursor?: number
}

export interface ChannelPersistence {
  load(): PersistedChannelBinding | undefined
  save(binding: PersistedChannelBinding): Promise<void>
  clear(): Promise<void>
}

export interface CredentialAccess {
  resolve(ref: string): Promise<{ value: string } | undefined>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

export interface SidecarChannelOptions {
  readonly kind: ChannelKind
  readonly profileId: string
  readonly stateDir: string
  readonly secretRef: string
  readonly credentials: CredentialAccess
  readonly persistence: ChannelPersistence
  readonly interactionTimeoutMs?: number
  readonly logger: {
    info(message: string, ...rest: unknown[]): void
    warn(message: string, ...rest: unknown[]): void
    error(message: string, ...rest: unknown[]): void
  }
}

/** QQ Gateway / Weixin iLink adapter backed by the audited LiaoData sidecars. */
export class SidecarChannelAdapter implements ChannelAdapter {
  readonly kind: ChannelKind

  private readonly client: SidecarClient
  private readonly listeners = new Set<(message: InboundTextMessage) => void>()
  private readonly seen = new Set<string>()
  private readonly interactions: ChannelInteractions
  private status: ChannelStatus = { state: 'idle', connected: false }
  private bindingTaskId: string | undefined
  private qrWaiter: { resolve(value: { qrDataUrl: string }): void; reject(error: Error): void } | undefined
  private started = false
  private starting: Promise<void> | undefined
  private generation = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private reconnectAttempts = 0
  private intentionalStop = false
  private nativeStreamDisabledUntil = 0

  constructor(private readonly options: SidecarChannelOptions) {
    this.kind = options.kind
    this.interactions = new ChannelInteractions(async (text) => {
      const owner = this.options.persistence.load()?.ownerUserId
      if (!owner) throw new Error('channel owner mismatch')
      await this.sendText(owner, text)
    }, options.interactionTimeoutMs)
    const script = fileURLToPath(new URL(`../sidecar/${options.kind === 'qq' ? 'qq' : 'weixin'}/main.mjs`, import.meta.url))
    this.client = new SidecarClient({
      script,
      profileId: options.profileId,
      logger: options.logger,
      requestTimeoutMs: 30_000,
      onExit: (error) => this.handleSidecarExit(error),
    })
    this.client.onEvent((frame) => this.handleEvent(frame))
  }

  /**
   * The sidecar died on its own.  Previously this was only logged, so the
   * settings panel kept showing 已连接 while nothing could be received or sent —
   * the README's "已连接但不响应".  Fail the state, release anything waiting on a
   * QR, and let the normal backoff path respawn the process.
   */
  private handleSidecarExit(error: Error): void {
    this.started = false
    this.cancelBindingState(new Error('通道进程已退出，请重试'))
    this.interactions.cancel()
    if (this.intentionalStop) return
    this.status = { ...this.status, connected: false, error: `通道进程已退出：${error.message}` }
    this.scheduleReconnect()
  }

  async start(): Promise<void> {
    if (this.starting) return this.starting
    const run = this.doStart()
    this.starting = run
    try {
      return await run
    } finally {
      if (this.starting === run) this.starting = undefined
    }
  }

  private async doStart(): Promise<void> {
    const generation = this.generation
    this.intentionalStop = false
    if (!this.started) {
      await mkdir(this.options.stateDir, { recursive: true })
      await this.client.start()
      if (generation !== this.generation || this.intentionalStop) return
      this.started = true
    }
    const binding = this.options.persistence.load()
    if (binding === undefined) {
      this.status = { state: 'idle', connected: false }
      return
    }
    const secret = await this.options.credentials.resolve(this.options.secretRef)
    if (secret === undefined) {
      this.status = { state: 'idle', connected: false, error: '凭据已丢失，请重新绑定' }
      return
    }
    try {
      if (generation !== this.generation || this.intentionalStop) return
      await this.startTransport(binding, secret.value)
      if (generation !== this.generation || this.intentionalStop) {
        await this.client.send(this.kind === 'qq' ? 'gateway.stop' : 'monitor.stop', {
          account_id: binding.accountId,
        }).catch(() => undefined)
        return
      }
      this.status = { state: 'bound', connected: false, boundUserId: binding.ownerUserId }
    } finally {
      secret.value = ''
    }
  }

  async stop(): Promise<void> {
    this.generation++
    this.starting = undefined
    this.intentionalStop = true
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    const binding = this.options.persistence.load()
    if (binding !== undefined && this.started) {
      await this.client.send(this.kind === 'qq' ? 'gateway.stop' : 'monitor.stop', {
        account_id: binding.accountId,
      }).catch(() => undefined)
    }
    this.status = { ...this.status, connected: false }
  }

  async dispose(): Promise<void> {
    await this.stop()
    this.cancelBindingState(new Error('通道已关闭'))
    this.interactions.cancel()
    await this.client.stop()
    this.started = false
    this.listeners.clear()
    this.seen.clear()
  }

  async sendText(userId: string, text: string, replyToId?: string): Promise<void> {
    const binding = this.requireOwner(userId)
    for (const textChunk of splitMessageText(text, this.kind === 'qq' ? 5000 : 4000)) {
    const frame = await this.client.request('message.send', {
      account_id: binding.accountId,
      target_id: userId,
      reply_to_id: replyToId ?? '',
      text: textChunk,
      proactive: replyToId === undefined,
    }, ['message.sent', 'message.send_failed'])
    if (frame.type === 'message.send_failed') throw new Error(`${this.kind} message send failed`)
    }
  }

  async openReplyStream(userId: string, replyToId: string): Promise<ChannelReplyStream | undefined> {
    if (this.kind !== 'qq' || Date.now() < this.nativeStreamDisabledUntil) return undefined
    const binding = this.requireOwner(userId)
    const streamId = randomUUID()
    const request = async (type: string, extra: Record<string, unknown> = {}): Promise<void> => {
      const frame = await this.client.request(type, { account_id: binding.accountId, stream_id: streamId, ...extra }, ['stream.ok', 'stream.failed'])
      if (frame.type === 'stream.failed') throw new Error('QQ native stream failed')
    }
    const disableNativeStream = (error: unknown): void => {
      // A cooldown, not a process-wide kill switch: the previous flag disabled
      // native streaming for the rest of the process after one transient failure.
      this.nativeStreamDisabledUntil = Date.now() + NATIVE_STREAM_COOLDOWN_MS
      this.options.logger.warn(`[qq] native stream paused for ${Math.round(NATIVE_STREAM_COOLDOWN_MS / 60_000)} min: ${String(error)}`)
    }
    try {
      await request('stream.start', { target_id: userId, reply_to_id: replyToId })
    } catch (error) {
      disableNativeStream(error)
      throw error
    }
    let closed = false
    let failed = false
    let pending: Promise<void> = Promise.resolve()
    const sendFallback = (text: string) => this.sendText(userId, text, replyToId)
    const sendRemainder = (text: string) => this.sendText(userId, text)
    return {
      update(text) {
        if (closed || failed || !text.trim()) return pending
        pending = pending.then(async () => {
          if (failed) return
          try {
            await request('stream.update', { text })
          } catch (error) {
            failed = true
            disableNativeStream(error)
            void request('stream.cancel').catch(() => undefined)
          }
        })
        return pending
      },
      async finish(text) {
        if (closed) return
        closed = true
        await pending
        if (failed) {
          await sendFallback(text)
          return
        }
        const chunks = splitMessageText(text, 5000)
        try {
          await request('stream.finish', { text: chunks[0] ?? '处理完成。' })
        } catch (error) {
          disableNativeStream(error)
          await sendFallback(text)
          return
        }
        for (const chunk of chunks.slice(1)) await sendRemainder(chunk)
      },
      async cancel() {
        if (closed) return
        closed = true
        await pending
        await request('stream.cancel').catch(() => undefined)
      },
    }
  }

  askApproval(userId: string, prompt: ApprovalPrompt, signal?: AbortSignal): Promise<ApprovalOutcome> {
    this.requireOwner(userId)
    return this.interactions.askApproval(prompt, signal)
  }

  askQuestion(userId: string, questions: ReadonlyArray<BridgeQuestion>, signal?: AbortSignal): Promise<string[]> {
    this.requireOwner(userId)
    return this.interactions.askQuestion(questions, signal)
  }

  async startBinding(): Promise<{ qrDataUrl: string }> {
    await this.start()
    await this.cancelBinding()
    const taskId = randomUUID()
    this.bindingTaskId = taskId
    this.status = { state: 'awaiting-code', connected: false }
    const qr = new Promise<{ qrDataUrl: string }>((resolve, reject) => {
      this.qrWaiter = { resolve, reject }
    })
    // The race below attaches later, so without this an early rejection (a failed
    // `binding.start`, or a sidecar exit) would surface as an unhandled rejection,
    // which the Harness turns into a fatal process exit.
    void qr.catch(() => undefined)
    try {
      await this.client.send('binding.start', { task_id: taskId })
    } catch (error) {
      this.cancelBindingState(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
    // Bound the wait.  The QR is resolved only by `binding.qr_displayed`, and
    // neither `binding.qr_expired` nor a sidecar exit used to settle this
    // promise — so `/api/qqbot/begin` never returned, and the settings card
    // disabled both 扫码 and 取消绑定 until the page was reloaded.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        qr,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('生成二维码超时，请重试')), QR_BINDING_TIMEOUT_MS)
          timer.unref?.()
        }),
      ])
    } catch (error) {
      this.cancelBindingState(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async submitCode(_userId: string, code: string): Promise<{ ok: boolean; error?: string }> {
    if (this.kind === 'qq') {
      return this.status.state === 'bound'
        ? { ok: true }
        : { ok: false, error: 'QQ 扫码尚未确认' }
    }
    // WeChat iLink QR binding is completed in the WeChat client and has no
    // separate verification-code step.
    if (this.kind === 'wechat') return { ok: true }
    if (this.bindingTaskId === undefined || this.status.state !== 'awaiting-code') {
      return { ok: false, error: '微信绑定任务已失效' }
    }
    if (!/^\d{4,8}$/.test(code.trim())) return { ok: false, error: '验证码格式错误' }
    await this.client.send('binding.verify', { task_id: this.bindingTaskId, verify_code: code.trim() })
    return { ok: true }
  }

  async cancelBinding(): Promise<void> {
    if (this.bindingTaskId !== undefined && this.started) {
      await this.client.send('binding.cancel', { task_id: this.bindingTaskId }).catch(() => undefined)
    }
    this.cancelBindingState(new Error('绑定已取消'))
    if (this.status.state !== 'bound') this.status = { state: 'idle', connected: false }
  }

  async unbind(): Promise<void> {
    await this.stop()
    // Best effort: `unset` legitimately fails for a launch-environment ref, and
    // throwing here used to abort before the persisted owner was revoked — so
    // 解绑 looked like it failed and `channels[kind]` (with the old owner) stayed
    // on disk.
    if (!await unsetCredentialBestEffort(this.options.credentials, this.options.secretRef)) {
      this.options.logger.warn(`[${this.kind}] credential is environment-managed; binding revoked but the secret stays in the launch environment`)
    }
    await this.options.persistence.clear().catch(() => undefined)
    this.cancelBindingState(new Error('绑定已解除'))
    this.status = { state: 'idle', connected: false }
  }

  getStatus(): ChannelStatus {
    // The sidecar process can remain alive after credentials disappear or a
    // binding fails/cancels. That process liveness must never be exposed as a
    // platform connection in the settings UI.
    if (this.status.state === 'idle') {
      return { ...this.status, connected: false }
    }
    return { ...this.status }
  }

  onInbound(callback: (message: InboundTextMessage) => void): () => void {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }

  private handleEvent(frame: SidecarFrame): void {
    const payload = frame.payload
    if (frame.type === 'binding.qr_displayed' && payload.task_id === this.bindingTaskId) {
      const qrDataUrl = String(payload.qr_url || '')
      if (qrDataUrl === '') return
      this.status = { ...this.status, state: 'awaiting-code', qrDataUrl, error: undefined }
      this.qrWaiter?.resolve({ qrDataUrl })
      this.qrWaiter = undefined
      return
    }
    if (frame.type === 'binding.credentials' && payload.task_id === this.bindingTaskId) {
      void this.acceptCredentials(payload)
      return
    }
    if (frame.type === 'binding.qr_expired') {
      if (this.kind === 'wechat') return
      this.status = { ...this.status, error: '二维码已过期，正在刷新' }
      return
    }
    if (frame.type === 'binding.failed') {
      const message = String(payload.message || '二维码已失效，请重新绑定')
      this.cancelBindingState(new Error(message))
      this.status = { state: 'idle', connected: false, error: message }
      return
    }
    if (frame.type === 'gateway.ready' || frame.type === 'gateway.resumed' || frame.type === 'monitor.ready') {
      if (this.intentionalStop) return
      this.reconnectAttempts = 0
      this.status = { ...this.status, state: 'bound', connected: true, error: undefined }
      return
    }
    if (frame.type === 'gateway.failed' || frame.type === 'monitor.failed' || frame.type === 'monitor.paused') {
      if (this.intentionalStop) return
      this.status = { ...this.status, connected: false, error: String(payload.message || '连接中断') }
      if (frame.type !== 'monitor.paused') this.scheduleReconnect()
      return
    }
    if (frame.type === 'gateway.message' || frame.type === 'monitor.message') this.acceptInbound(payload)
  }

  private async acceptCredentials(payload: Record<string, any>): Promise<void> {
    const taskId = this.bindingTaskId
    try {
      const binding: PersistedChannelBinding = this.kind === 'qq'
        ? {
            accountId: randomUUID(),
            appId: String(payload.app_id || ''),
            ownerUserId: String(payload.user_openid || ''),
          }
        : {
            accountId: String(payload.account_id || ''),
            ownerUserId: String(payload.owner_user_id || ''),
            baseUrl: String(payload.base_url || ''),
          }
      const secret = String(this.kind === 'qq' ? payload.app_secret : payload.bot_token)
      if (!binding.accountId || !binding.ownerUserId || !secret || (this.kind === 'qq' && !binding.appId)) {
        throw new Error('平台没有返回完整凭据')
      }
      await this.options.credentials.set(this.options.secretRef, secret)
      await this.options.persistence.save(binding)
      await this.client.send('binding.credentials_stored', { task_id: taskId ?? '' })
      await this.startTransport(binding, secret)
      this.bindingTaskId = undefined
      this.status = { state: 'bound', connected: false, boundUserId: binding.ownerUserId }
    } catch (error) {
      await this.options.credentials.unset(this.options.secretRef).catch(() => undefined)
      await this.options.persistence.clear().catch(() => undefined)
      this.status = { state: 'idle', connected: false, error: '凭据安全保存失败' }
      this.options.logger.warn(`[${this.kind}] credential handoff failed without logging secret: ${String(error)}`)
    } finally {
      if (this.kind === 'qq') payload.app_secret = ''
      else payload.bot_token = ''
    }
  }

  private async startTransport(binding: PersistedChannelBinding, secret: string): Promise<void> {
    this.intentionalStop = false
    const sessionDir = join(this.options.stateDir, binding.accountId)
    await mkdir(sessionDir, { recursive: true })
    if (this.kind === 'qq') {
      await this.client.send('gateway.start', {
        account_id: binding.accountId,
        app_id: binding.appId,
        app_secret: secret,
        session_dir: sessionDir,
      })
    } else {
      await this.client.send('monitor.start', {
        account_id: binding.accountId,
        base_url: binding.baseUrl,
        bot_token: secret,
        session_dir: sessionDir,
      })
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalStop || this.reconnectTimer !== undefined) return
    const delay = Math.min(60_000, 1000 * 2 ** Math.min(this.reconnectAttempts++, 6))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      const binding = this.options.persistence.load()
      if (binding === undefined || this.intentionalStop) return
      void this.options.credentials.resolve(this.options.secretRef).then(async (resolved) => {
        if (resolved === undefined || this.intentionalStop) return
        try {
          await this.startTransport(binding, resolved.value)
          // The operator may have pressed 断开 while the respawn/handshake was in
          // flight: do not resurrect the transport and report 已连接 afterwards.
          if (this.intentionalStop) {
            await this.client.send(this.kind === 'qq' ? 'gateway.stop' : 'monitor.stop', { account_id: binding.accountId }).catch(() => undefined)
            return
          }
          this.started = true
        } catch (error) {
          this.options.logger.warn(`[${this.kind}] reconnect failed: ${String(error)}`)
          this.scheduleReconnect()
        } finally {
          resolved.value = ''
        }
      })
    }, delay)
    this.reconnectTimer.unref?.()
  }

  private acceptInbound(payload: Record<string, any>): void {
    const binding = this.options.persistence.load()
    const userId = String(payload.sender_id || '')
    const extId = String(payload.message_id || '')
    if (binding === undefined || userId !== binding.ownerUserId || !extId || !rememberUnique(this.seen, extId)) return
    const text = String(payload.text || '').trim()
    if (this.interactions.accept(text)) return
    if (!text) {
      void this.sendText(userId, '当前仅支持文本消息。', extId).catch(() => undefined)
      return
    }
    const message: InboundTextMessage = {
      channel: this.kind,
      userId,
      extId,
      text,
      timestamp: Date.parse(String(payload.timestamp || '')) || Date.now(),
    }
    for (const listener of this.listeners) listener(message)
  }

  private cancelBindingState(error: Error): void {
    this.qrWaiter?.reject(error)
    this.qrWaiter = undefined
    this.bindingTaskId = undefined
  }

  private requireOwner(userId: string): PersistedChannelBinding {
    const binding = this.options.persistence.load()
    if (binding === undefined || binding.ownerUserId !== userId) throw new Error('channel owner mismatch')
    return binding
  }
}
