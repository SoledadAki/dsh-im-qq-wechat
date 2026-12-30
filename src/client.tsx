export {}

declare global {
  namespace JSX { interface IntrinsicElements { [elementName: string]: any } }
  interface Window { __ModuleLoader__?: { load(input: { id: string; factory(require: (name: string) => any): { apply?: (ctx: any) => void; inject?: string[] } }): void } }
}

type RpcResult = { ok: true; value: any } | { ok: false; error: { message: string } }
interface Rpc { call(channel: string, endpoint: string, payload?: unknown): Promise<RpcResult> }

// Harness client-modules requires synchronous registration from a classic IIFE.
window.__ModuleLoader__!.load({
  id: 'dsh-im-qq-wechat',
  factory: (require) => {
    const React = require('react')
    const { useState, useEffect, useCallback } = React
    const controllerOf = (rpc: Rpc) => ({
      status: () => rpc.call('/api', 'qqbot/status', {}),
      begin: (channel: string) => rpc.call('/api', 'qqbot/begin', { channel }),
      cancel: (channel: string) => rpc.call('/api', 'qqbot/cancel', { channel }),
      verify: (channel: string, code: string) => rpc.call('/api', 'qqbot/verify', { channel, code }),
      configure: (channel: string, values: Record<string, string>) => rpc.call('/api', 'qqbot/configure', { channel, values }),
      unbind: (channel: string) => rpc.call('/api', 'qqbot/unbind', { channel }),
      disconnect: (channel: string) => rpc.call('/api', 'qqbot/disconnect', { channel }),
      connect: (channel: string) => rpc.call('/api', 'qqbot/connect', { channel }),
    })
    const errorText = (error: unknown) => error instanceof Error ? error.message : '连接失败，请确认 Harness 正在运行后重试'
    type Controller = ReturnType<typeof controllerOf>

    const channelMeta: Record<string, { label: string; mode: string }> = {
      qq: { label: 'QQ', mode: '扫码授权 · 原生流式' },
      wechat: { label: '微信', mode: '扫码授权 · 分段回复' },
      wecom: { label: '企业微信', mode: 'WebSocket · 流式回复' },
      feishu: { label: '飞书 / Lark', mode: '长连接 · 流式卡片' },
      telegram: { label: 'Telegram', mode: 'Bot Token · 编辑流式' },
    }
    const qrChannels = new Set(['qq', 'wechat', 'wecom', 'feishu'])
    const manualChannels = new Set(['telegram'])

    function QrView({ url, channel }: { url: string; channel: string }) {
      const label = channelMeta[channel]?.label ?? channel
      return url.startsWith('data:')
        ? <img src={url} width={200} height={200} alt={`${label}二维码`} style={{ background: '#fff', borderRadius: 8, padding: 6, border: '1px solid var(--dsh-border, #e5e7eb)' }} />
        : <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: '#2f6fed', fontWeight: 500 }}>打开扫码授权页面 →</a>
    }

    function PairingCodeBox({ code }: { code: string }) {
      const [copied, setCopied] = useState(false)
      const copy = async () => {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(code)
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          }
        } catch {
          setCopied(false)
        }
      }
      return <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--dsh-surface-subtle, #f6f8fb)', border: '1px solid var(--dsh-border, #e5e7eb)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13 }}>配对码：<code style={{ fontWeight: 600, wordBreak: 'break-all' }}>{code}</code></span>
          <button type="button" onClick={() => void copy()} style={{ fontSize: 12, padding: '3px 8px', whiteSpace: 'nowrap' }}>{copied ? '已复制 ✓' : '复制'}</button>
        </div>
        <p style={{ fontSize: 12, color: 'var(--dsh-muted, #687386)', margin: '6px 0 0' }}>请用你的账号私聊机器人发送此配对码（10 分钟内有效）。绑定后仅该账号可控制 Harness。</p>
      </div>
    }

    function CredentialForm({ channel, controller, onRefresh }: { channel: string; controller: Controller; onRefresh: () => Promise<void> }) {
      const [token, setToken] = useState('')
      const [appId, setAppId] = useState('')
      const [appSecret, setAppSecret] = useState('')
      const [domain, setDomain] = useState('feishu')
      const [botId, setBotId] = useState('')
      const [secret, setSecret] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const canSubmit = channel === 'telegram'
        ? token.trim() !== ''
        : channel === 'wecom'
          ? botId.trim() !== '' && secret.trim() !== ''
          : appId.trim() !== '' && appSecret.trim() !== ''
      const submit = async (event?: any) => {
        event?.preventDefault?.()
        if (!canSubmit || busy) return
        setBusy(true)
        setError('')
        try {
          const values: Record<string, string> = channel === 'telegram'
            ? { token: token.trim() }
            : channel === 'wecom'
              ? { botId: botId.trim(), secret: secret.trim() }
              : { appId: appId.trim(), appSecret: appSecret.trim(), domain }
          const result = await controller.configure(channel, values)
          if (!result.ok) setError(result.error.message)
          else { setToken(''); setAppSecret(''); setSecret(''); await onRefresh() }
        } catch (error) { setError(errorText(error)) } finally { setBusy(false) }
      }
      return <form onSubmit={(e: any) => void submit(e)} style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {error && <p role="alert" style={{ color: '#b42318', fontSize: 12, margin: 0 }}>{error}</p>}
        {channel === 'telegram' && <input type="password" value={token} placeholder="Bot Token（来自 @BotFather）" onChange={(e: any) => setToken(e.target.value)} />}
        {channel === 'wecom' && <>
          <input value={botId} placeholder="企业微信 Bot ID" onChange={(e: any) => setBotId(e.target.value)} />
          <input type="password" value={secret} placeholder="企业微信 Bot Secret" onChange={(e: any) => setSecret(e.target.value)} />
          <small style={{ color: 'var(--dsh-muted, #687386)' }}>请先在企业微信创建 API 模式智能机器人并启用长连接。</small>
        </>}
        {channel === 'feishu' && <>
          <select value={domain} aria-label="飞书服务区域" onChange={(e: any) => setDomain(e.target.value)}>
            <option value="feishu">飞书（中国版 open.feishu.cn）</option>
            <option value="lark">Lark（国际版 open.larksuite.com）</option>
          </select>
          <input value={appId} placeholder="App ID（cli_...）" onChange={(e: any) => setAppId(e.target.value)} />
          <input type="password" value={appSecret} placeholder="App Secret" onChange={(e: any) => setAppSecret(e.target.value)} />
        </>}
        <button type="submit" disabled={busy || !canSubmit}>{busy ? '正在验证…' : '保存并连接'}</button>
      </form>
    }

    function ChannelCard({ channel, row, controller, onRefresh }: { key?: string; channel: string; row: any; controller: Controller; onRefresh: () => Promise<void> }) {
      const cs = row.status ?? { state: 'idle', connected: false }
      const meta = channelMeta[channel] ?? { label: channel, mode: '' }
      const [showManual, setShowManual] = useState(false)
      const [confirmUnbind, setConfirmUnbind] = useState(false)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [starting, setStarting] = useState(false)
      useEffect(() => { if (cs.state === 'idle') setConfirmUnbind(false) }, [cs.state])
      const act = async (operation: () => Promise<RpcResult | void>) => {
        setBusy(true)
        setError('')
        try {
          const result = await operation()
          if (result && !result.ok) setError(result.error.message)
          await onRefresh()
        } catch (error) { setError(errorText(error)) } finally { setBusy(false) }
      }
      const begin = () => {
        setStarting(true)
        return act(() => controller.begin(channel)).finally(() => setStarting(false))
      }
      const manual = manualChannels.has(channel)
      const hasQr = qrChannels.has(channel)
      const badgeColor = cs.connected ? '#1e7e34' : cs.state === 'awaiting-code' ? '#b54708' : '#687386'
      const badgeText = cs.connected ? '● 已连接' : cs.state === 'awaiting-code' ? '◔ 等待绑定' : '○ 未连接'
      return <section style={{ border: '1px solid var(--dsh-border, #dde1e8)', borderRadius: 12, padding: 16, minWidth: 280, background: 'var(--dsh-surface, #fff)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: 16 }}>{meta.label}</h4>
            {meta.mode && <div style={{ fontSize: 12, color: 'var(--dsh-muted, #687386)', marginTop: 2 }}>{meta.mode}</div>}
          </div>
          <span style={{ color: badgeColor, fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap' }}>{badgeText}</span>
        </div>
        {error && <p role="alert" style={{ color: '#b42318', fontSize: 12, margin: '8px 0 0' }}>{error}</p>}
        {cs.error && <p style={{ color: '#b42318', fontSize: 12, margin: '8px 0 4px' }}>{cs.error}</p>}
        {starting && <p style={{ color: 'var(--dsh-muted, #687386)', fontSize: 12, margin: '8px 0 0' }}>正在生成二维码…</p>}
        {cs.state === 'idle' && hasQr && <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          <button type="button" disabled={busy} style={{ background: '#2f6fed', color: '#fff' }} onClick={() => void begin()}>{starting ? '正在生成二维码…' : '扫码接入机器人'}</button>
          {(channel === 'feishu' || channel === 'wecom') && <>
            <button type="button" disabled={busy} onClick={() => setShowManual((value: boolean) => !value)}>{showManual ? '收起手动接入' : '已有机器人？手动接入'}</button>
            {showManual && <CredentialForm channel={channel} controller={controller} onRefresh={onRefresh} />}
          </>}
        </div>}
        {cs.state === 'idle' && manual && <CredentialForm channel={channel} controller={controller} onRefresh={onRefresh} />}
        {cs.state === 'awaiting-code' && cs.code && <PairingCodeBox code={cs.code} />}
        {cs.state === 'awaiting-code' && !manual && cs.qrDataUrl && <div style={{ marginTop: 12, display: 'grid', gap: 8 }}><QrView url={cs.qrDataUrl} channel={channel} /></div>}
        {cs.state === 'bound' && <p style={{ fontSize: 13, color: 'var(--dsh-text-secondary, #475467)', margin: '10px 0 0' }}>已绑定用户：<code style={{ wordBreak: 'break-all' }}>{cs.boundUserId ?? '平台授权范围'}</code></p>}
        {cs.state === 'awaiting-code' && hasQr && <div style={{ marginTop: 10 }}><button type="button" disabled={busy && !starting} onClick={() => void act(() => controller.cancel(channel))}>取消绑定</button></div>}
        {cs.state !== 'idle' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          {confirmUnbind ? <>
            <button type="button" disabled={busy} style={{ color: '#b42318' }} onClick={() => { setConfirmUnbind(false); void act(() => controller.unbind(channel)) }}>确认解绑</button>
            <button type="button" disabled={busy} onClick={() => setConfirmUnbind(false)}>取消</button>
          </> : <button type="button" disabled={busy} onClick={() => setConfirmUnbind(true)}>解绑</button>}
          {cs.connected
            ? <button type="button" disabled={busy} onClick={() => void act(() => controller.disconnect(channel))}>断开</button>
            : <button type="button" disabled={busy} onClick={() => void act(() => controller.connect(channel))}>重连</button>}
        </div>}
      </section>
    }

    function Panel({ controller }: { controller: Controller }) {
      const [status, setStatus] = useState(null as any)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const refresh = useCallback(async () => {
        try {
          const result = await controller.status()
          if (result.ok) { setStatus(result.value); setError('') } else setError(result.error.message)
        } catch (error) { setError(errorText(error)) } finally { setLoading(false) }
      }, [controller])
      useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 2000); return () => clearInterval(timer) }, [refresh])
      const channels = Object.entries(status?.channels ?? {})
      const connectedCount = channels.filter(([, row]: any) => row?.status?.connected).length
      return <div style={{ padding: 16, maxWidth: 960 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h3 style={{ margin: 0 }}>接入即时通信</h3>
              {channels.length > 0 && <span style={{ fontSize: 12, color: connectedCount > 0 ? '#1e7e34' : 'var(--dsh-muted, #687386)' }}>已连接 {connectedCount} / {channels.length}</span>}
            </div>
            <p style={{ color: 'var(--dsh-muted, #687386)', fontSize: 13, margin: '7px 0 0' }}>选择一个通道，扫码或填写机器人凭据，再按提示完成绑定即可开始。请先在 Harness 中配置可用模型。</p>
          </div>
          <button type="button" disabled={loading} title="刷新状态" aria-label="刷新状态" style={{ width: 34, height: 34, padding: 0, border: '1px solid var(--dsh-border, #d0d5dd)', borderRadius: 8, background: 'var(--dsh-surface, #fff)', color: 'var(--dsh-text-secondary, #475467)', fontSize: 20, lineHeight: 1, cursor: loading ? 'default' : 'pointer' }} onClick={() => void refresh()}>↻</button>
        </div>
        {error && <p style={{ color: '#b42318', fontSize: 12 }}>{error}</p>}
        {loading && channels.length === 0 ? <p style={{ color: 'var(--dsh-muted, #687386)' }}>正在读取渠道状态…</p> : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 16, marginTop: 16 }}>{channels.map(([channel, row]) => <ChannelCard key={channel} channel={channel} row={row} controller={controller} onRefresh={refresh} />)}</div>}
      </div>
    }

    const apply = (ctx: any) => {
      const rpc = ctx.connection?.rpc as Rpc | undefined
      if (!rpc) return
      const controller = controllerOf(rpc)
      ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'qq-weixin', order: 30, label: () => '接入即时通信', inject: () => ({ controller }) }, Panel))
    }
    return { apply, inject: ['slots', 'connection'] }
  },
})
