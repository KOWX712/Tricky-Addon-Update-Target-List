import type { MdOutlinedTextField } from '@material/web/all'
import { file } from '../../file'
import { isDev } from '../../utils/dev'
import { Config, PolicySchema } from '../config'
import type { ConfigData, Policy } from '../config'

function parseTarget(raw: string): string[] {
  const targets: string[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    targets.push(trimmed)
  }
  return targets
}

function stripDay(value: string): string {
  return /^\d{8}$/.test(value) ? value.slice(0, 6) : value
}

// Per-app [package.name] sections come after the global lines, the policy only covers the latter
function splitSecurityPatch(raw: string): { global: string, sections: string } {
  const idx = raw.search(/^[ \t]*\[/m)
  if (idx === -1) return { global: raw, sections: '' }
  return { global: raw.slice(0, idx), sections: raw.slice(idx).trimEnd() }
}

function parseSecurityPatch(raw: string): Policy | null {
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

function serializeSecurityPatch(policy: Policy): string {
  const lines: string[] = []
  if (policy.os_patch !== undefined) lines.push(`system=${policy.os_patch}`)
  if (policy.boot_patch !== undefined) lines.push(`boot=${policy.boot_patch}`)
  if (policy.vendor_patch !== undefined) lines.push(`vendor=${policy.vendor_patch}`)
  return lines.join('\n')
}

const LEGACY_POLICY_SCHEMA: PolicySchema = new PolicySchema({
  app_mode: {
    type: 'select',
    label: 'mode_dialog_title',
    options: ['mode_auto', 'mode_certificate_generating', 'mode_leaf_hack'],
    defaultValue: 'mode_auto',
    globalPolicy: false,
  },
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

  #appliedDefaultPolicy: Policy | undefined
  #securityPatchSections = ''

  override readonly policySchema: PolicySchema = LEGACY_POLICY_SCHEMA

  override async read(): Promise<void> {
    const data: ConfigData = {}
    this.#securityPatchSections = ''

    if (isDev()) {
      data.default_policy = { os_patch: 'no', vendor_patch: 'no', boot_patch: 'no' }
      data.target = [
        'io.github.vvb2060.keyattestation',
        'io.github.vvb2060.mahoshojo?',
        'com.google.android.gms!',
      ]
    } else {
      try {
        const targetRaw = await file.read(this.CONFIG_FILE)
        data.target = parseTarget(targetRaw)
      } catch {
        data.target = []
      }

      try {
        const spRaw = await file.read(this.SECURITY_PATCH_FILE)
        const { global, sections } = splitSecurityPatch(spRaw)
        this.#securityPatchSections = sections
        const policy = parseSecurityPatch(global)
        if (policy) data.default_policy = policy
      } catch {
        // security_patch.txt missing — leave default_policy unset
      }

      if (!data.default_policy) {
        data.default_policy = { os_patch: 'no', vendor_patch: 'no', boot_patch: 'no' }
      }
    }

    for (const entry of data.target ?? []) {
      const appMode = entry.endsWith('!') ? 'mode_certificate_generating'
        : entry.endsWith('?') ? 'mode_leaf_hack'
        : undefined
      if (appMode) data[entry.replace(/[!?]$/, '')] = { app_mode: appMode }
    }

    this.#appliedDefaultPolicy = data.default_policy
    this.set(data)
  }

  override async write(): Promise<void> {
    const data = this.get()

    for (const [pkg, value] of Object.entries(data)) {
      if (pkg === 'target' || pkg === 'default_policy' || Array.isArray(value)) continue
      const appMode = (value as Policy).app_mode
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

    // PIF modules manage security_patch.txt too, only touch it when the default policy dialog set a new policy
    const policy = data.default_policy
    if (policy !== this.#appliedDefaultPolicy) {
      const global = policy && !isNoOpPolicy(policy) ? serializeSecurityPatch(policy) : ''
      const content = [global, this.#securityPatchSections].filter(Boolean).join('\n\n')
      writeTasks.push(content
        ? file.write(this.SECURITY_PATCH_FILE, content)
        : file.delete(this.SECURITY_PATCH_FILE))
    }

    await Promise.all(writeTasks)
    this.#appliedDefaultPolicy = policy
  }
}
