import type { MdOutlinedTextField } from '@material/web/all'
import { file } from '../../file'
import { isDev } from '../../utils/dev'
import { Config, PolicySchema } from '../config'
import type { ConfigData, Policy, SelectFieldMeta } from '../config'

export function stripComment(line: string): string {
  const hashIdx = line.indexOf('#')
  return (hashIdx >= 0 ? line.slice(0, hashIdx) : line).trim()
}

function parseTarget(raw: string): string[] {
  const targets: string[] = []
  for (const line of raw.split('\n')) {
    const trimmed = stripComment(line)
    if (trimmed === '') continue
    targets.push(trimmed)
  }
  return targets
}

const LEGACY_DATE_PATTERN = /^(?:\d{6}|\d{8}|\d{4}-\d{2}(?:-\d{2})?)$/

function stripDay(value: string): string {
  return /^\d{8}$/.test(value) ? value.slice(0, 6) : value
}

function getAllDate(policy: Policy): string | null {
  const { os_patch: os, vendor_patch: vendor, boot_patch: boot } = policy
  if (typeof os !== 'string' || typeof vendor !== 'string' || typeof boot !== 'string') return null
  if (vendor !== boot || !LEGACY_DATE_PATTERN.test(vendor)) return null
  return os === vendor || os === stripDay(vendor) ? vendor : null
}

function parseLegacySecurityPatch(raw: string): Policy | null {
  const policy: Policy = {}
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue

    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === 0) continue

    const key = eqIdx > 0 ? trimmed.slice(0, eqIdx).trim() : 'all'
    const value = eqIdx > 0 ? trimmed.slice(eqIdx + 1).trim() : trimmed

    switch (key) {
      case 'system':
        policy.os_patch = value
        break
      case 'boot':
        policy.boot_patch = value
        break
      case 'vendor':
        policy.vendor_patch = value
        break
      case 'all': {
        policy.os_patch = stripDay(value)
        policy.boot_patch = value
        policy.vendor_patch = value
        break
      }
    }
  }
  return Object.keys(policy).length > 0 ? policy : null
}

function serializeTarget(target: string[]): string {
  return target.join('\n')
}

function isNoOpPolicy(policy: Policy | undefined | null): boolean {
  if (!policy) return true
  return [policy.os_patch, policy.vendor_patch, policy.boot_patch]
    .every(v => v === undefined || v === 'no')
}

function serializeLegacySecurityPatch(policy: Policy): string {
  const all = getAllDate(policy)
  if (all) return `all=${all}`

  const lines: string[] = []
  if (policy.os_patch !== undefined) lines.push(`system=${policy.os_patch}`)
  if (policy.boot_patch !== undefined) lines.push(`boot=${policy.boot_patch}`)
  if (policy.vendor_patch !== undefined) lines.push(`vendor=${policy.vendor_patch}`)
  return lines.join('\n')
}

export const APP_MODE_FIELD: SelectFieldMeta = {
  type: 'select',
  label: 'mode_dialog_title',
  options: ['mode_auto', 'mode_certificate_generating', 'mode_leaf_hack'],
  defaultValue: 'mode_auto',
  globalPolicy: false,
}

const LEGACY_POLICY_SCHEMA: PolicySchema = new PolicySchema({
  app_mode: APP_MODE_FIELD,
  os_patch: {
    defaultValue: 'no',
    options: ['prop', 'no'],
    maxlength: 6,
    placeholder: 'YYYYMM',
    perAppPolicy: false,
    validate: (v) => !v || v === 'prop' || v === 'no' || /^\d{6}$/.test(v) || 'YYYYMM | prop | no',
  },
  vendor_patch: {
    defaultValue: 'no',
    options: ['prop', 'no'],
    maxlength: 8,
    placeholder: 'YYYYMMDD',
    perAppPolicy: false,
    validate: (v) => !v || v === 'prop' || v === 'no' || /^\d{8}$/.test(v) || 'YYYYMMDD | prop | no',
  },
  boot_patch: {
    defaultValue: 'no',
    options: ['prop', 'no'],
    maxlength: 8,
    placeholder: 'YYYYMMDD',
    perAppPolicy: false,
    validate: (v) => !v || v === 'prop' || v === 'no' || /^\d{8}$/.test(v) || 'YYYYMMDD | prop | no',
  },
  _today: {
    type: 'button',
    label: 'functional_button_today',
    perAppPolicy: false,
    onClick: (editor) => {
      const now8 = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const setDate = (key: string) => {
        const el = editor.getField(key) as MdOutlinedTextField | undefined
        if (!el) return
        const maxlength = parseInt(el.getAttribute('maxlength') ?? '', 10)
        if (maxlength === 6) {
          el.value = now8.slice(0, 6)
        } else if (maxlength >= 8) {
          el.value = now8
        }
      }
      setDate('os_patch')
      setDate('vendor_patch')
      setDate('boot_patch')
    },
  },
})

export class ConfigLegacy extends Config {
  override readonly identity: string = 'TS-L'

  protected readonly CONFIG_FILE = this.CONFIG_PATH + '/target.txt'
  protected readonly SECURITY_PATCH_FILE = this.CONFIG_PATH + '/security_patch.txt'

  protected override readonly perAppConfig: boolean = true

  override readonly policySchema: PolicySchema = LEGACY_POLICY_SCHEMA

  protected getDevData(): ConfigData {
    return {
      default_policy: { os_patch: 'no', vendor_patch: 'no', boot_patch: 'no' },
      target: [
        'io.github.vvb2060.keyattestation',
        'io.github.vvb2060.mahoshojo?',
        'com.google.android.gms!',
      ],
    }
  }

  protected readSecurityPatch(raw: string | null, data: ConfigData): void {
    if (raw !== null) {
      const policy = parseLegacySecurityPatch(raw)
      if (policy) data.default_policy = policy
    }
    if (!data.default_policy) {
      data.default_policy = { os_patch: 'no', vendor_patch: 'no', boot_patch: 'no' }
    }
  }

  protected serializeSecurityPatch(data: ConfigData): string | null {
    if (!data.default_policy || isNoOpPolicy(data.default_policy)) return null
    return serializeLegacySecurityPatch(data.default_policy)
  }

  override async read(): Promise<void> {
    let data: ConfigData = {}

    if (isDev()) {
      data = this.getDevData()
    } else {
      try {
        const targetRaw = await file.read(this.CONFIG_FILE)
        data.target = parseTarget(targetRaw)
      } catch {
        data.target = []
      }

      const spRaw = await file.read(this.SECURITY_PATCH_FILE).catch(() => null)
      this.readSecurityPatch(spRaw, data)
    }

    for (const entry of data.target ?? []) {
      const appMode = entry.endsWith('!') ? 'mode_certificate_generating'
        : entry.endsWith('?') ? 'mode_leaf_hack'
        : undefined
      if (appMode) {
        const pkg = entry.replace(/[!?]$/, '')
        const existing = data[pkg]
        data[pkg] = existing && !Array.isArray(existing)
          ? { ...existing, app_mode: appMode }
          : { app_mode: appMode }
      }
    }

    this.set(data)
  }

  override async write(): Promise<void> {
    const data = this.get()

    for (const [pkg, value] of Object.entries(data)) {
      if (pkg === 'target' || pkg === 'default_policy' || !value || Array.isArray(value)) continue
      const appMode = value.app_mode
      if (typeof appMode !== 'string') continue
      const newValue = appMode === 'mode_certificate_generating' ? `${pkg}!`
        : appMode === 'mode_leaf_hack' ? `${pkg}?`
        : pkg
      this.replaceMatch('target', entry => entry.replace(/[!?]$/, '') === pkg, newValue)
    }

    const writeTasks: Promise<void>[] = []

    if (data.target) {
      writeTasks.push(file.write(this.CONFIG_FILE, serializeTarget(data.target)))
    }

    const securityPatch = this.serializeSecurityPatch(data)
    if (securityPatch) {
      writeTasks.push(file.write(this.SECURITY_PATCH_FILE, securityPatch))
    } else {
      writeTasks.push(file.delete(this.SECURITY_PATCH_FILE))
    }

    await Promise.all(writeTasks)
  }
}
