import type { MdOutlinedTextField } from '@material/web/all'
import { PolicySchema } from '../config'
import type { ConfigData, Policy } from '../config'
import { APP_MODE_FIELD, ConfigLegacy, stripComment } from './config_legacy'

const SECTION_REGEX = /^\[([A-Za-z0-9_.-]+)\]$/
const OSS_DATE_PATTERN = /^(?:(?:\d{4}|YYYY)-(?:0[1-9]|1[0-2]|MM)(?:-(?:0[1-9]|[12]\d|3[01]|DD))?|(?:\d{4}|YYYY)(?:0[1-9]|1[0-2]|MM)(?:0[1-9]|[12]\d|3[01]|DD)?)$/i
const OSS_KEYWORD_PATTERN = /^(?:device_default|prop|no)$/i
const isValidOssPatch = (v: string): boolean => OSS_KEYWORD_PATTERN.test(v) || OSS_DATE_PATTERN.test(v)

function stripOssDay(value: string): string {
  if (/^(?:\d{4}|YYYY)-(?:0[1-9]|1[0-2]|MM)-(?:0[1-9]|[12]\d|3[01]|DD)$/i.test(value)) {
    return value.slice(0, 7)
  }
  if (/^(?:\d{4}|YYYY)(?:0[1-9]|1[0-2]|MM)(?:0[1-9]|[12]\d|3[01]|DD)$/i.test(value)) {
    return value.slice(0, 6)
  }
  return value
}

function getOssAllDate(policy: Policy | undefined): string | null {
  if (!policy) return null
  const { os_patch: os, vendor_patch: vendor, boot_patch: boot } = policy
  if (typeof os !== 'string' || typeof vendor !== 'string' || typeof boot !== 'string') return null
  if (vendor !== boot || !OSS_DATE_PATTERN.test(vendor)) return null
  return os === vendor || os === stripOssDay(vendor) ? vendor : null
}

function parsePatchContext(lines: string[]): Policy | null {
  if (lines.length === 0) return null
  if (lines.length === 1 && !lines[0].includes('=')) {
    const value = lines[0]
    return { os_patch: value, vendor_patch: value, boot_patch: value }
  }

  const map = new Map<string, string>()
  for (const line of lines) {
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim().toLowerCase()
    const value = line.slice(eqIdx + 1).trim()
    if (value) map.set(key, value)
  }

  const all = map.get('all')
  const system = map.get('system') ?? all
  const vendor = map.get('vendor') ?? all
  const boot = map.get('boot') ?? all

  const policy: Policy = {}
  if (system) policy.os_patch = system
  if (vendor) policy.vendor_patch = vendor
  if (boot) policy.boot_patch = boot
  return Object.keys(policy).length > 0 ? policy : null
}

function parseOssSecurityPatch(raw: string): { global: Policy | null; perApp: Record<string, Policy> } {
  const contexts = new Map<string, string[]>()
  let current = ''

  for (const line of raw.split('\n')) {
    const trimmed = stripComment(line)
    if (!trimmed) continue

    const sectionMatch = trimmed.match(SECTION_REGEX)
    if (sectionMatch) {
      current = sectionMatch[1]
      continue
    }

    let lines = contexts.get(current)
    if (!lines) {
      lines = []
      contexts.set(current, lines)
    }
    lines.push(trimmed)
  }

  let global: Policy | null = null
  const perApp: Record<string, Policy> = {}

  for (const [ctx, lines] of contexts) {
    const policy = parsePatchContext(lines)
    if (!policy) continue
    if (ctx === '') {
      global = policy
    } else if (ctx !== 'target' && ctx !== 'default_policy') {
      perApp[ctx] = policy
    }
  }

  return { global, perApp }
}

function serializePatchFields(policy: Policy | undefined): string[] {
  if (!policy) return []
  const lines: string[] = []
  if (typeof policy.os_patch === 'string' && policy.os_patch) lines.push(`system=${policy.os_patch}`)
  if (typeof policy.vendor_patch === 'string' && policy.vendor_patch) lines.push(`vendor=${policy.vendor_patch}`)
  if (typeof policy.boot_patch === 'string' && policy.boot_patch) lines.push(`boot=${policy.boot_patch}`)
  return lines
}

function serializeOssSecurityPatch(data: ConfigData): string {
  const blocks: string[] = []

  const globalAll = getOssAllDate(data.default_policy)
  if (globalAll) {
    blocks.push(`all=${globalAll}`)
  } else {
    const globalLines = serializePatchFields(data.default_policy)
    if (globalLines.length > 0) {
      blocks.push(globalLines.join('\n'))
    }
  }

  for (const [pkg, value] of Object.entries(data)) {
    if (pkg === 'target' || pkg === 'default_policy' || !value || Array.isArray(value)) continue
    const pkgLines = serializePatchFields(value)
    if (pkgLines.length > 0) {
      blocks.push(`[${pkg}]\n${pkgLines.join('\n')}`)
    }
  }

  return blocks.join('\n\n')
}

const OSS_POLICY_SCHEMA: PolicySchema = new PolicySchema({
  app_mode: APP_MODE_FIELD,
  os_patch: {
    type: 'text',
    defaultValue: 'device_default',
    options: ['device_default', 'prop', 'no'],
    placeholder: 'YYYY-MM-DD',
    validate: (v) => !v || isValidOssPatch(v) || 'YYYY-MM-DD | device_default | prop | no',
  },
  vendor_patch: {
    type: 'text',
    defaultValue: 'device_default',
    options: ['device_default', 'prop', 'no'],
    placeholder: 'YYYY-MM-DD',
    validate: (v) => !v || isValidOssPatch(v) || 'YYYY-MM-DD | device_default | prop | no',
  },
  boot_patch: {
    type: 'text',
    defaultValue: 'device_default',
    options: ['device_default', 'prop', 'no'],
    placeholder: 'YYYY-MM-DD',
    validate: (v) => !v || isValidOssPatch(v) || 'YYYY-MM-DD | device_default | prop | no',
  },
  _today: {
    type: 'button',
    label: 'functional_button_today',
    onClick: (editor) => {
      const today = new Date().toISOString().slice(0, 10)
      for (const key of ['os_patch', 'vendor_patch', 'boot_patch']) {
        const el = editor.getField(key) as MdOutlinedTextField | undefined
        if (!el) continue
        el.value = today
        el.error = false
      }
    },
  },
})

export class ConfigOss extends ConfigLegacy {
  override readonly identity: string = 'TS-OSS'

  override readonly policySchema: PolicySchema = OSS_POLICY_SCHEMA

  protected override getDevData(): ConfigData {
    return {
      ...super.getDevData(),
      default_policy: { os_patch: 'YYYY-MM-05', vendor_patch: 'device_default', boot_patch: 'no' },
      'com.google.android.gms': { os_patch: '2024-10-01' },
    }
  }

  protected override readSecurityPatch(raw: string | null, data: ConfigData): void {
    if (raw === null) return
    const { global, perApp } = parseOssSecurityPatch(raw)
    if (global) data.default_policy = global
    Object.assign(data, perApp)
  }

  protected override serializeSecurityPatch(data: ConfigData): string | null {
    return serializeOssSecurityPatch(data) || null
  }

  static support(author?: string): boolean {
    return author?.toLowerCase().includes('beakthoven') ?? false
  }
}
