// Automatic mode: the state lives in ~/.specialist-agent/controller.json. Off is the default, and a file that cannot
// be read counts as off: when in doubt, the controller only suggests and never changes anything by itself.
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUTO_COOLDOWN_MIN } from '../../controller/hook.ts'
import { readJson, writeJson } from './files.ts'
import { remove } from './remove.ts'
import { type AutoState, autoStateFromDisk, autoStateToDisk } from './store-format.ts'
import { apart } from './transaction.ts'

export type { AutoState }

/** The state file and the lock file, inside the controller's home folder. Names shared with the manager. */
export const AUTO_FILE = 'controller.json'
export const LOCK_FILE = 'controller.lock'

/** Read only. Absent, unreadable or with a field out of format: off. Only `true` turns it on. */
export function readAutoState(root: string): AutoState {
  return autoStateFromDisk(readJson<unknown>(join(root, AUTO_FILE), null))
}

/** Writes safely (temporary file and rename). Turning it off drops the cooldown: turning it on again starts from zero. A switch that is undone does not take it back: the person's choice stays. */
export function writeAutoState(root: string, state: AutoState): void {
  apart(() => writeJson(join(root, AUTO_FILE), autoStateToDisk(state)))
}

const isDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** Still cooling down? Counts from the last switch or the last failure, the latest. A date far in the future (clock changed) does not lock. */
export function inCooldown(state: AutoState, now: Date): boolean {
  const marks = [state.lastSwitch, state.lastFailure].filter(isDate).map((d) => Date.parse(d))
  if (!marks.length) return false
  const window = AUTO_COOLDOWN_MIN * 60_000
  const passed = now.getTime() - Math.max(...marks)
  return passed > -window && passed < window
}

/** A forgotten lock (a process that died in the middle) goes away after this. The whole switch takes much less. */
const STALE_LOCK_MS = 2 * 60_000

/**
 * Lock between processes for the automatic switch (two hooks, or the hook and the MCP connector, at the same time):
 * creates ~/.specialist-agent/controller.lock only if it does not exist. Returns null if another process is switching
 * now (the caller does not switch: the 10-minute cooldown holds for both). It does not wait: the hook must not hang.
 */
export function withLock<T>(root: string, fn: () => T): { done: T } | null {
  const file = join(root, LOCK_FILE)
  mkdirSync(root, { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' })
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      let stale = false
      try {
        stale = Date.now() - statSync(file).mtimeMs > STALE_LOCK_MS
      } catch {
        // gone between the error and the check: try again
        stale = true
      }
      if (!stale || attempt === 1) return null
      try {
        remove(file)
      } catch {
        return null
      }
    }
  }
  try {
    return { done: fn() }
  } finally {
    try {
      remove(file)
    } catch {
      // a stale lock goes away by itself after STALE_LOCK_MS
    }
  }
}
